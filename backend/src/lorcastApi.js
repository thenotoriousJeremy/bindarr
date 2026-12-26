const db = require('./db');
const { parseCardRow, recordPrice, keepStoredPrices } = require('./utils/priceHelpers');
const { runSweep, cardsToPriceSql, priceOneByOne } = require('./utils/priceSweeps');
const { parseSetList } = require('./utils/setQuery');
const cardSearchSql = require('./utils/cardSearchSql');
const { cacheNormalizedCards } = require('./utils/cardCache');
const { createProviderClient } = require('./utils/providerClient');

// Rate limiting: 60ms gap between outgoing Lorcast requests, and a pause for
// every request after a 429 (Retry-After, else 30s). The queue, the pause and
// the retries are utils/providerClient's.
const LORCAST_MIN_GAP_MS = 60;
// A price sweep whose first this-many requests all fail gives up and reports it.
const SWEEP_ABORT_AFTER = 5;

const lorcast = createProviderClient({
  name: 'lorcast',
  label: 'Lorcast',
  baseURL: 'https://api.lorcast.com/v0',
  timeout: 10000,
  minGapMs: LORCAST_MIN_GAP_MS,
  defaultCooldownMs: 30000,
  attempts: 3,
});
const { client } = lorcast;

// Up to three tries of a request that hit Lorcast's rate limit.
const lorcastGetRetried = (url, config, retries = 3) => lorcast.getRetried(url, config, { tries: retries });

function formatRarity(r) {
  if (!r) return 'Common';
  return String(r)
    .replace(/_/g, ' ')
    .split(' ')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

const { translateLorcanaName } = require('./utils/lorcanaHelper');
const languages = require('./utils/languages');

function normalizeCard(raw, lang = 'English') {
  const name = raw.name ? (raw.version ? `${raw.name} - ${raw.version}` : raw.name) : '';
  const supertype = (Array.isArray(raw.type) && raw.type.length) ? raw.type[0] : 'Character';
  const subtypes = [
    ...(Array.isArray(raw.type) ? raw.type.slice(1) : []),
    ...(Array.isArray(raw.classifications) ? raw.classifications : []),
  ];
  const inks = Array.isArray(raw.inks) && raw.inks.length ? raw.inks : (raw.ink ? [raw.ink] : []);
  const img = raw.image_uris?.digital?.normal || raw.image_uris?.digital?.large || raw.image_uris?.digital?.small || '';
  const prices = raw.prices || {};
  const usd = prices.usd != null ? parseFloat(prices.usd) : null;
  const usdFoil = prices.usd_foil != null ? parseFloat(prices.usd_foil) : null;
  const cost = raw.cost != null ? parseFloat(raw.cost) : null;
  const setCode = raw.set?.code ? String(raw.set.code).toLowerCase() : '';
  const setId = setCode ? `lorcana-${setCode}` : (raw.set?.id || '');
  const langName = languages.toName(lang);
  const printedName = !languages.isEnglish(lang) ? translateLorcanaName(name, lang) : null;

  return {
    id: `lorcana-${raw.id}`,
    name,
    supertype,
    subtypes,
    types: inks,
    rarity: formatRarity(raw.rarity),
    set_id: setId,
    set_name: raw.set?.name || '',
    number: raw.collector_number != null ? String(raw.collector_number) : '',
    image_url: img,
    price_trend: usd != null ? usd : (usdFoil != null ? usdFoil : 0),
    price_normal: usd,
    price_holofoil: usdFoil,
    price_reverse_holofoil: null,
    price_avg1: null,
    price_avg7: null,
    price_avg30: null,
    price_currency: 'USD',
    price_source: 'lorcast',
    cmc: cost,
    color_identity: inks,
    game: 'lorcana',
    language: langName,
    printed_name: printedName,
    tcgplayer_url: raw.purchase_uris?.tcgplayer || (raw.tcgplayer_id ? `https://www.tcgplayer.com/product/${raw.tcgplayer_id}` : null),
    tcgplayer_product_id: raw.tcgplayer_id ? Number(raw.tcgplayer_id) : null,
  };
}

// The cards are given the prices that stay (keepStoredPrices), so that a caller that
// answers with them shows what is stored.
const cacheCards = async (cards) => {
  const kept = await keepStoredPrices(cards);
  kept.forEach((card, i) => Object.assign(cards[i], card));
  await cacheNormalizedCards(cards, 'lorcana');
  const withProduct = (cards || []).filter(c => c && c.id && c.tcgplayer_product_id);
  if (withProduct.length) {
    for (const c of withProduct) {
      await db.run(
        `INSERT OR REPLACE INTO tcgplayer_product (card_id, product_id, category_id, confidence, matched_at)
         VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)`,
        [c.id, c.tcgplayer_product_id, 71]
      ).catch(() => {});
    }
  }
};

async function searchCards({
  name = '', number = '', set = '', scope = 'database', userId = null,
  page = 1, limit = 60,
} = {}) {
  const meta = { total: null };
  const cards = await runSearch(meta, name, number, set, scope, userId, page, limit);
  return { cards, total: meta.total };
}

async function runSearch(meta, nameQuery = '', numberQuery = '', setQuery = '', scope = 'database', userId = null, page = 1, limit = 60) {
  const offset = (page - 1) * limit;
  const cleanName = (nameQuery || '').trim();
  const cleanNumber = (numberQuery || '').trim();
  const setList = parseSetList(setQuery);

  // 1. Collection scope
  if (scope === 'collection') {
    if (!userId) return [];
    const { sql, params } = cardSearchSql.collectionQuery('lorcana', {
      userId, name: cleanName, number: cleanNumber, setList, limit, offset,
    });
    return (await db.all(sql, params)).map(parseCardRow);
  }

  // 2. Local cache first
  const queryLocal = async () => {
    const { sql, params } = cardSearchSql.localCacheQuery('lorcana', {
      language: 'English', name: cleanName, number: cleanNumber, setList, limit, offset,
    });
    return db.all(sql, params);
  };

  let localResults = [];
  if (scope !== 'internet') {
    localResults = await queryLocal();
    if (localResults.length > 0) {
      return localResults.map(parseCardRow);
    }
  }

  // 3. Upstream Lorcast query
  try {
    const queryTokens = [];
    if (cleanName) {
      // In Lorcast search, hyphens act as NOT / negation unless stripped
      const sanitizedName = cleanName.replace(/\s*-\s*/g, ' ').trim();
      if (sanitizedName) queryTokens.push(sanitizedName);
    }
    if (cleanNumber) {
      const strippedNumber = cleanNumber.replace(/^0+/, '') || cleanNumber;
      queryTokens.push(`number:${strippedNumber}`);
    }
    if (setList.length) {
      const rawCodes = setList.map(s => String(s).replace(/^lorcana-/, ''));
      if (rawCodes.length === 1) {
        queryTokens.push(`set:${rawCodes[0]}`);
      } else if (rawCodes.length > 1) {
        queryTokens.push(`(${rawCodes.map(c => `set:${c}`).join(' or ')})`);
      }
    }

    if (!queryTokens.length) {
      return localResults.map(parseCardRow);
    }

    const q = queryTokens.join(' ');
    const resp = await lorcastGetRetried('/cards/search', {
      params: { q, unique: 'prints' },
    });
    const results = (resp.data && resp.data.results) || [];
    meta.total = results.length;

    const normalized = results.map(normalizeCard);
    if (normalized.length > 0) {
      await cacheCards(normalized);
    }

    const pageCards = normalized.slice(offset, offset + limit);
    return pageCards;
  } catch (err) {
    if (err.response && err.response.status === 404) return [];
    console.error('Lorcast search failed:', err.message);
    const cached = scope === 'internet' ? await queryLocal() : localResults;
    if (cached.length > 0) return cached.map(parseCardRow);
    const status = err.response && err.response.status;
    if (status === 429) throw new Error('RATE_LIMIT_EXCEEDED');
    throw new Error('UPSTREAM_UNAVAILABLE');
  }
}

async function getCardById(cardId) {
  const cached = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [cardId]);
  if (cached) return parseCardRow(cached);

  const rawId = String(cardId || '').replace(/^lorcana-/, '');
  try {
    const resp = await lorcastGetRetried(`/cards/${encodeURIComponent(rawId)}`);
    if (resp.data) {
      const norm = normalizeCard(resp.data);
      await cacheCards([norm]);
      return norm;
    }
  } catch (e) {
    console.error(`Error fetching Lorcana card ${cardId}:`, e.message);
  }
  return null;
}

async function getCardsBySet(setCode, lang = 'English') {
  const cleanCode = String(setCode || '').replace(/^lorcana-/, '');
  try {
    const resp = await lorcastGetRetried('/cards/search', {
      params: { q: `set:${cleanCode}`, unique: 'prints' },
    });
    const results = (resp.data && resp.data.results) || [];
    const normalized = results.map(r => normalizeCard(r, lang));
    if (normalized.length > 0) {
      await cacheCards(normalized);
      await db.run(
        `UPDATE sets SET total = ?, printed_total = ? WHERE game = 'lorcana' AND (LOWER(id) = ? OR LOWER(ptcgo_code) = ?)`,
        [normalized.length, normalized.length, `lorcana-${cleanCode.toLowerCase()}`, cleanCode.toLowerCase()]
      ).catch(() => {});
    }
    return normalized;
  } catch (error) {
    console.error(`Error fetching Lorcana set ${setCode} from Lorcast:`, error.message);
    return [];
  }
}

async function cacheAllCards() {
  try {
    const resp = await lorcastGetRetried('/cards/search', {
      params: { q: 'cost>=0', unique: 'prints' },
    });
    const results = (resp.data && resp.data.results) || [];
    const normalized = results.map(normalizeCard);
    if (normalized.length > 0) {
      await cacheCards(normalized);
      const bySet = {};
      for (const c of normalized) {
        const sid = (c.set_id || '').toLowerCase();
        bySet[sid] = (bySet[sid] || 0) + 1;
      }
      for (const [sid, count] of Object.entries(bySet)) {
        const rawCode = sid.replace(/^lorcana-/, '');
        await db.run(
          `UPDATE sets SET total = ?, printed_total = ? WHERE game = 'lorcana' AND (LOWER(id) = ? OR LOWER(ptcgo_code) = ?)`,
          [count, count, sid, rawCode]
        ).catch(() => {});
      }
    }
    return normalized;
  } catch (err) {
    console.error('Error caching all Lorcana cards:', err.message);
    return [];
  }
}

async function fetchAndCacheSets(force = false) {
  try {
    const existing = await db.get(`SELECT COUNT(*) as count FROM sets WHERE game = 'lorcana' AND total IS NOT NULL AND total > 0`);
    if (!force && existing && existing.count > 0) {
      console.log(`Lorcana sets already populated (${existing.count} sets). Skipping fetch.`);
      return;
    }
    console.log('Fetching sets from Lorcast...');
    const resp = await lorcastGetRetried('/sets');
    const sets = (resp.data && resp.data.results) || [];
    for (const s of sets) {
      const code = s.code ? String(s.code).toLowerCase() : s.id;
      await db.run(
        `INSERT OR REPLACE INTO sets (id, name, series, printed_total, total, release_date, ptcgo_code, symbol_url, logo_url, game)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'lorcana')`,
        [
          `lorcana-${code}`,
          s.name,
          'Disney Lorcana',
          null,
          null,
          s.released_at || '',
          s.code || '',
          '',
          '',
        ]
      );
    }
    const cachedCounts = await db.all(
      `SELECT set_id, COUNT(*) as count FROM card_cache WHERE game = 'lorcana' GROUP BY set_id`
    );
    for (const row of cachedCounts) {
      const sid = String(row.set_id || '').toLowerCase();
      const rawCode = sid.replace(/^lorcana-/, '');
      await db.run(
        `UPDATE sets SET total = ?, printed_total = ? WHERE game = 'lorcana' AND (LOWER(id) = ? OR LOWER(ptcgo_code) = ?)`,
        [row.count, row.count, sid, rawCode]
      ).catch(() => {});
    }
    console.log(`Cached ${sets.length} Lorcana sets.`);
  } catch (error) {
    console.error('Error fetching Lorcana sets from Lorcast:', error.message);
  }
}

async function updateCollectionPrices(force = false) {
  await runSweep({
    key: 'lorcana',
    force,
    source: 'lorcast',
    notDue: { log: 'Skipping Lorcana price update: already swept within the last 24h.' },
    failed: (err) => console.error('Error during Lorcana price update:', err.message),
    prepare: async () => {
      const cards = await db.all(cardsToPriceSql(alias => `${alias}.card_id, cc.id`, `cc.game = 'lorcana'`));
      return cards.length ? cards : null;
    },
    price: async (cards) => {
      console.log(`Starting Lorcana price update for ${cards.length} unique cards...`);
      const { priced } = await priceOneByOne(cards, async (item, got) => {
        const rawId = String(item.card_id).replace(/^lorcana-/, '');
        const resp = await lorcastGetRetried(`/cards/${encodeURIComponent(rawId)}`);
        if (!resp.data) return;
        // What Lorcast does not quote today keeps the price it had.
        const [card] = await keepStoredPrices([normalizeCard(resp.data)], new Set([item.card_id]));
        await db.run(
          `UPDATE card_cache
              SET price_trend = COALESCE(?, price_trend), price_normal = COALESCE(?, price_normal),
                  price_holofoil = COALESCE(?, price_holofoil),
                  tcgplayer_product_id = COALESCE(?, tcgplayer_product_id), price_source = 'lorcast', price_currency = 'USD'
            WHERE id = ?`,
          [card.price_trend || null, card.price_normal || null, card.price_holofoil || null, card.tcgplayer_product_id, item.card_id]
        );
        if (card.price_trend > 0) await recordPrice(item.card_id, card.price_trend);
        got();
      }, {
        name: 'Lorcast price',
        abortAfter: SWEEP_ABORT_AFTER,
        warn: (item, err) => console.warn(`Lorcana price refresh failed for ${item.card_id}: ${err.message}`),
      });
      console.log(`Lorcana price update complete: ${priced} cards refreshed.`);
    },
  });
}

module.exports = {
  searchCards,
  normalizeCard,
  cacheCards,
  getCardsBySet,
  cacheAllCards,
  fetchAndCacheSets,
  updateCollectionPrices,
  getCardById,
  client,
};
