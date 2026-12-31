// The Pokémon cards TCGdex does not have, served from TCGplayer's catalogue.
//
// TCGdex stays the Pokémon source: it carries every language, and every
// collection is keyed by its ids. But measured on 2026-11-15 it serves cards for
// 28 of the 204 Japanese sets it lists (3,297 cards, where TCGplayer lists 27,995),
// none of 39 English groups TCGplayer sells (World Championship decks, Prize Pack,
// League, Battle Academy, Base Set Shadowless, trainer kits, jumbo cards: 5,963
// cards), and no art at all for some sets it does serve (Shining Legends, both Shiny
// Vaults, the Mega Evolution promos). So:
//
//   · a TCGplayer group no TCGdex set with cards covers is served from TCGplayer:
//     cards `tcgplayer-<productId>`, sets `tcgp-<lang>-<code>`, TCGplayer prices;
//   · a TCGdex card with no art borrows the TCGplayer product's image (fillArt).
//
// Which groups are covered is decided ONCE A WEEK by the scan-catalogs workflow,
// which walks every TCGdex set anyway, and published beside the catalogs as
// pokemon-tcgplayer.<lang>.json (computeCoverage). An install downloads that small
// file instead of walking TCGdex itself, and writes the rows from the TCGCSV cache
// it already keeps for Pokémon prices. Nothing here asks a provider for anything.
//
// Only on installs where TCGdex is the Pokémon provider for the language: the
// coverage is measured against TCGdex, and an install pinned to pokemontcg.io or
// on pokemontcgapi.com numbers its cards differently.
'use strict';

const db = require('./db');
const languages = require('./utils/languages');
const tcgcsv = require('./tcgcsvApi');
const pokemonProvider = require('./utils/pokemonProvider');
const tcgcsvGames = require('./tcgcsvGameApi');
const releaseAssets = require('./utils/releaseAssets');
const { cacheNormalizedCards } = require('./utils/cardCache');
const { parseCardRow, heldCardIds, keepStoredPrices } = require('./utils/priceHelpers');
const { referencingTables, deleteUnreferenced } = require('./utils/cardReferences');
const { plainName, productAtNumber } = require('./utils/setCatalogueMatch');
const { productImageUrl } = require('./utils/tcgcsvSlim');

const PREFIX = 'tcgplayer-';
const isFallbackId = (id) => String(id || '').startsWith(PREFIX);
const idFor = (productId) => `${PREFIX}${productId}`;
const productIdOf = (id) => {
  const m = /^tcgplayer-(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : null;
};

// TCGplayer sells two Pokémon catalogues: the Western releases (category 3) and the
// Japanese ones (85). Other languages have no TCGplayer catalogue at all.
const LANGS = {
  English: { code: 'en', categoryId: tcgcsv.CATEGORY.english },
  Japanese: { code: 'ja', categoryId: tcgcsv.CATEGORY.japanese },
};
const langMeta = (lang) => {
  const name = languages.toName(lang);
  return LANGS[name] ? { name, ...LANGS[name] } : null;
};
const setIdFor = (code, setCode) => `tcgp-${code}-${setCode}`;
const coverageAsset = (code) => `pokemon-tcgplayer.${code}.json`;
const stateKey = (code) => `pokemon-fallback-${code}`;

const TYPES = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Fairy', 'Dragon', 'Colorless'];
const TYPE_NAMES = new Map([...TYPES.map(t => [t.toLowerCase(), t]), ['dark', 'Darkness'], ['electric', 'Lightning'], ['lighnting', 'Lightning']]);

// TCGplayer's card type ('Fire', 'Darkness Metal', 'Trainer - Item', 'Basic Fire Energy') and
// stage, in the words TCGdex's cards use. A card it says nothing usable about has no kind.
function kindOf({ type, stage }) {
  const said = String(type || '');
  if (/energy/i.test(said)) {
    return { supertype: 'Energy', subtypes: /special/i.test(said) ? ['Special'] : /basic/i.test(said) ? ['Basic'] : [], types: [] };
  }
  const trainer = [[/supporter|^support$/i, 'Supporter'], [/stadium/i, 'Stadium'], [/tool/i, 'Pokémon Tool'],
    [/machine|^tm$/i, 'Technical Machine'], [/item/i, 'Item']].find(([re]) => re.test(said));
  if (trainer || /trainer/i.test(said)) return { supertype: 'Trainer', subtypes: trainer ? [trainer[1]] : [], types: [] };
  const types = said.split(/[\s/]+/).map(w => TYPE_NAMES.get(w.toLowerCase())).filter(Boolean);
  if (!types.length && !stage) return { supertype: '', subtypes: [], types: [] };
  return { supertype: 'Pokémon', subtypes: stage && stage !== 'Pokémon' ? [stage] : [], types };
}

// TCGplayer's Pokémon finishes onto the app's price columns.
function finishOf(subTypeName) {
  const s = String(subTypeName || '').toLowerCase();
  if (s.includes('1st edition')) return 'first';
  if (s.includes('reverse')) return 'reverse';
  if (s.includes('holo')) return 'holo';
  return 'normal';
}
function quotesByProduct(rows) {
  const out = new Map();
  for (const r of rows || []) {
    const price = r.marketPrice > 0 ? r.marketPrice : (r.midPrice > 0 ? r.midPrice : null);
    if (price == null) continue;
    const q = out.get(r.productId) || { normal: null, holo: null, reverse: null, first: null };
    const f = finishOf(r.subTypeName);
    if (q[f] == null) q[f] = price;
    out.set(r.productId, q);
  }
  return out;
}
const priceColumns = (q) => ({
  price_normal: q ? q.normal : null,
  price_holofoil: q ? q.holo : null,
  price_reverse_holofoil: q ? q.reverse : null,
  // The rule tcgcsvApi.priceSet uses for every other Pokémon card: holofoil first.
  price_trend: q ? (q.holo ?? q.normal ?? q.reverse ?? q.first ?? null) : null,
});

// --- coverage: built by the scan-catalogs workflow -------------------------------

// A group's product list as the TCGCSV cache holds it today, or null when it holds
// none. An EMPTY list counts as none: it is what a day TCGCSV had no data for the
// group looks like (the mirror keeps `[]` for a 404), not a group without cards —
// TCGplayer does not keep empty groups. Whatever depends on the group keeps its
// last answer until a day with data.
async function productsToday(meta, groupId) {
  let products;
  try { products = await tcgcsv.getProducts(meta.categoryId, groupId); } catch { return null; }
  return Array.isArray(products) && products.length ? products : null;
}

// After a full TCGdex walk of `lang` (catalog cachePhase), with the TCGCSV cache
// synced: which TCGplayer groups TCGdex covers, which it does not, and which TCGdex
// cards have no art that TCGplayer has.
//
// `previous` is last week's published coverage. A group with no product list today
// keeps last week's answer — its membership, and the art it lent — rather than
// dropping out: dropped, every install would delete its cards that day. Such
// groups are listed in `unknownGroups`.
async function computeCoverage(lang, { previous = null } = {}) {
  const meta = langMeta(lang);
  if (!meta) return null;
  const tcgdexApi = require('./tcgdexApi');
  const groups = await tcgcsv.getGroups(meta.categoryId);
  const sets = await tcgdexApi.listSets(meta.code);
  const served = new Set((await db.all(
    `SELECT DISTINCT LOWER(set_id) AS sid FROM card_cache WHERE id LIKE ?`, [`tcgdex-${meta.code}-%`]
  )).map(r => r.sid));
  const match = tcgcsv.buildGroupMatcher({ [meta.categoryId]: groups });
  const covered = new Map();   // groupId -> TCGdex set id
  for (const s of sets) {
    if (!served.has(String(s.id).toLowerCase())) continue;
    const hit = match(s.id, s.name, meta.name);
    if (hit && hit.categoryId === meta.categoryId && !covered.has(hit.group.groupId)) covered.set(hit.group.groupId, s.id);
  }
  const before = previous && Array.isArray(previous.fallbackGroups) ? previous : { fallbackGroups: [], artFill: {} };
  const wasFallback = new Set(before.fallbackGroups);
  const fallbackGroups = [];
  const unknownGroups = [];
  const artFill = {};
  const bareCards = (setId) => db.all(
    `SELECT id, number FROM card_cache WHERE id LIKE ? AND LOWER(set_id) = ? AND (image_url IS NULL OR image_url = '')`,
    [`tcgdex-${meta.code}-%`, String(setId).toLowerCase()]
  );
  for (const g of groups) {
    const setId = covered.get(g.groupId);
    const products = await productsToday(meta, g.groupId);
    if (!products) {
      unknownGroups.push(g.groupId);
      if (setId) {
        for (const card of await bareCards(setId)) {
          if (before.artFill && before.artFill[card.id] != null) artFill[card.id] = before.artFill[card.id];
        }
      } else if (wasFallback.has(g.groupId)) {
        fallbackGroups.push(g.groupId);
      }
      continue;
    }
    const cards = products.filter(p => p.number);
    if (!cards.length) continue;   // sealed products only
    if (!setId) { fallbackGroups.push(g.groupId); continue; }
    const bare = await bareCards(setId);
    if (!bare.length) continue;
    const byNumber = new Map();
    for (const p of cards) {
      const k = tcgcsv.normNumber(p.number);
      if (!byNumber.has(k)) byNumber.set(k, p);
    }
    for (const card of bare) {
      const p = byNumber.get(tcgcsv.normNumber(card.number));
      if (p && p.imageUrl !== null) artFill[card.id] = p.productId;
    }
  }
  return {
    format: 1, language: meta.name, categoryId: meta.categoryId, generatedAt: new Date().toISOString(),
    fallbackGroups: fallbackGroups.sort((a, b) => a - b), artFill, unknownGroups,
  };
}

// The sets whose TCGplayer-only cards this install (or build) can vouch for today:
// those of every group of the language's catalogue that has a product list in the
// TCGCSV cache. A published `tcgplayer-*` row from any other set is kept as it
// was (scripts/scan-catalogs/build.mjs), however it looks in this run.
async function knownSetIds(lang) {
  const meta = langMeta(lang);
  if (!meta) return new Set();
  const groups = await tcgcsv.getGroups(meta.categoryId);
  const codes = tcgcsvGames.setCodes(groups);
  const out = new Set();
  for (const g of groups) {
    if (await productsToday(meta, g.groupId)) out.add(setIdFor(meta.code, codes.get(g.groupId)));
  }
  return out;
}

// --- on an install ---------------------------------------------------------------

const COVERAGE_TTL_MS = 24 * 60 * 60 * 1000;
const coverageCache = new Map();   // code -> { at, coverage }

// The published coverage for a language, at most a day old; the last good copy is
// kept in the database so a restart or an offline day does not lose it.
async function loadCoverage(meta) {
  const hit = coverageCache.get(meta.code);
  if (hit && Date.now() - hit.at < COVERAGE_TTL_MS) return hit.coverage;
  let coverage = null;
  try {
    // A download (fetch(), not axios): with a phone's background job's turn let go.
    coverage = await require('./utils/backgroundWork').away(() => releaseAssets.fetchJson(coverageAsset(meta.code)));
  } catch (e) {
    console.warn(`Pokémon TCGplayer coverage (${meta.code}) unavailable: ${e.message}`);
  }
  const key = `${stateKey(meta.code)}-coverage`;
  if (coverage && coverage.format === 1 && Array.isArray(coverage.fallbackGroups)) {
    await db.run(
      `INSERT INTO tcgcsv_catalogues (game, product_hashes) VALUES (?, ?)
       ON CONFLICT(game) DO UPDATE SET product_hashes = excluded.product_hashes`,
      [key, JSON.stringify(coverage)]
    );
  } else {
    const row = await db.get(`SELECT product_hashes FROM tcgcsv_catalogues WHERE game = ?`, [key]).catch(() => null);
    try { coverage = row ? JSON.parse(row.product_hashes) : null; } catch { coverage = null; }
    if (!coverage || !Array.isArray(coverage.fallbackGroups)) coverage = null;
  }
  coverageCache.set(meta.code, { at: Date.now(), coverage });
  return coverage;
}

// Remove one TCGplayer-only set's cards that nothing of a user's refers to
// (collections, trash, decks, lists, sealed recipes, trade history...: see
// utils/cardReferences), with the rows that only described them, and the set
// itself once it is empty. Returns { removed, kept }.
async function dropFallbackSet(setId) {
  const tables = await referencingTables();
  // Read and delete in one transaction: a card added to a collection between the
  // two is never deleted from under it.
  return db.withTransaction(async () => {
    const rows = await db.all(`SELECT id FROM card_cache WHERE set_id = ? AND id LIKE 'tcgplayer-%'`, [setId]);
    const { removed, kept } = await deleteUnreferenced(rows.map(r => r.id), tables);
    // The set's listing (setListing.js) names the removed ids; it is a cache, read
    // again from card_cache the next time the set is opened.
    await db.run(`DELETE FROM set_listings WHERE game = 'pokemon' AND LOWER(set_id) = LOWER(?)`, [setId]);
    if (!kept.length) await db.run(`DELETE FROM sets WHERE id = ? AND game = 'pokemon'`, [setId]);
    return { removed: removed.length, kept: kept.length };
  });
}

// --- borrowed art -----------------------------------------------------------------

const only = (list) => (list.length === 1 ? list[0] : null);
const letters = (key) => /^[a-z]*/.exec(key)[0];

// The one product of a group that is `card`, or null. By number; by name only when
// the two number the set differently: TCGdex's Classic Collection counts CC001,
// while TCGplayer keeps each reprint's original number (Blastoise is 2/102).
function productFor(card, products, byNumber) {
  const key = tcgcsv.normNumber(card.number);
  const hits = byNumber.get(key);
  if (hits) return productAtNumber(card, hits);
  const prefix = letters(key);
  if (!prefix || [...byNumber.keys()].some(k => letters(k) === prefix)) return null;
  const loose = plainName(card.name, true);
  return loose ? only(products.filter(p => plainName(p.name, true) === loose)) : null;
}

// Art for TCGdex cards that have none, from the TCGplayer group of their set.
//
// Worked out here from the rows this install holds, not only from the published
// `artFill`: the weekly build never caches a set whose cards all lack art (the
// Shiny Vaults, the Classic Collection), so it lists nothing for them. Reads the
// TCGCSV cache only, and never replaces an image. `cardId` limits it to one card.
// Returns how many cards were given art.
async function fillArt(meta, cardId = null) {
  const bare = await db.all(
    `SELECT id, name, number, set_id, set_name FROM card_cache
      WHERE id LIKE ? AND (image_url IS NULL OR image_url = '')${cardId ? ' AND id = ?' : ''}`,
    [`tcgdex-${meta.code}-%`, ...(cardId ? [cardId] : [])]
  );
  return borrowArt(meta, bare, `(image_url IS NULL OR image_url = '')`);
}

// Cards still numbered by pokemontcg.io have their pictures on it too. Once it has
// closed they take TCGplayer's, wherever TCGCSV can place the card; the rest keep
// the address they had. Ids and every owned row are left alone.
const OLD_ART = `image_url LIKE 'https://images.pokemontcg.io/%'`;
async function replacePokemontcgArt() {
  const rows = await db.all(
    `SELECT id, name, number, set_id, set_name FROM card_cache WHERE game = 'pokemon' AND ${OLD_ART}`
  );
  return borrowArt(langMeta('English'), rows, OLD_ART);
}

// TCGplayer's picture for each of `cards` it has one of, matched within the group of the
// card's set: id -> address.
async function artFor(meta, cards) {
  const art = new Map();
  if (!cards.length) return art;
  let groups;
  try {
    groups = await tcgcsv.getGroups(meta.categoryId);
  } catch (e) {
    if (tcgcsv.isCacheMissError(e)) return art;
    throw e;
  }
  const match = tcgcsv.buildGroupMatcher({ [meta.categoryId]: groups });
  const bySet = new Map();
  for (const card of cards) {
    if (!bySet.has(card.set_id)) bySet.set(card.set_id, []);
    bySet.get(card.set_id).push(card);
  }
  for (const [setId, ofSet] of bySet) {
    const hit = match(setId, ofSet[0].set_name, meta.name);
    if (!hit || hit.categoryId !== meta.categoryId) continue;
    const products = ((await productsToday(meta, hit.group.groupId)) || []).filter(p => p.number);
    const byNumber = new Map();
    for (const p of products) {
      const k = tcgcsv.normNumber(p.number);
      if (!byNumber.has(k)) byNumber.set(k, []);
      byNumber.get(k).push(p);
    }
    for (const card of ofSet) {
      const p = productFor(card, products, byNumber);
      // null: TCGplayer has no picture either
      if (p && p.imageUrl !== null) art.set(card.id, p.imageUrl || productImageUrl(p.productId));
    }
  }
  return art;
}

// Written to `bare`, only where `stillSql` still holds.
async function borrowArt(meta, bare, stillSql) {
  let art = 0;
  for (const [id, url] of await artFor(meta, bare)) {
    const r = await db.run(`UPDATE card_cache SET image_url = ? WHERE id = ? AND ${stillSql}`, [url, id]);
    art += (r && r.changes) || 0;
  }
  return art;
}

// The same for English cards that need not be in card_cache, by { id, name, number,
// set_id }: a search lists every card, and other languages borrow the English picture
// (englishPictures.js). Writes nothing.
async function englishArt(cards) {
  if (!cards.length || await pokemonProvider.providerFor('en') !== pokemonProvider.TCGDEX) return new Map();
  const names = new Map((await db.all(
    `SELECT id, name FROM sets WHERE game = 'pokemon' AND id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...new Set(cards.map(c => c.set_id))])]
  )).map(r => [r.id, r.name]));
  return artFor(langMeta('English'), cards.map(c => ({ ...c, set_name: names.get(c.set_id) || '' })));
}

// The same for one card that has just been added (cardApi.hydrate).
async function fillArtForCard(id) {
  const meta = Object.keys(LANGS).map(langMeta).find(m => String(id).startsWith(`tcgdex-${m.code}-`));
  if (!meta || await pokemonProvider.providerFor(meta.code) !== pokemonProvider.TCGDEX) return 0;
  return fillArt(meta, id);
}

// Write the fallback cards and the borrowed art for one language from the TCGCSV
// cache. Only the groups whose products or prices changed are rewritten.
async function materialize(lang, coverage, { force = false } = {}) {
  const meta = langMeta(lang);
  if (!meta || !coverage) return { skipped: true };
  const version = await tcgcsv.currentVersion();
  if (!version) return { missing: true };
  // Before the stamp check: users add cards on days the data does not change.
  let art = await fillArt(meta);
  const coverageHash = tcgcsvGames.hashOf([coverage.fallbackGroups, coverage.artFill]);
  const stamp = `${version}|${coverageHash}`;
  const state = await db.get(`SELECT * FROM tcgcsv_catalogues WHERE game = ?`, [stateKey(meta.code)]);
  if (!force && state && state.catalogue_version === stamp) return art ? { unchanged: true, art } : { unchanged: true };

  let groups;
  try {
    groups = await tcgcsv.getGroups(meta.categoryId);
  } catch (e) {
    if (tcgcsv.isCacheMissError(e)) return { missing: true };
    throw e;
  }
  const wanted = new Set(coverage.fallbackGroups);
  const fallback = groups.filter(g => wanted.has(g.groupId));
  // Codes over every group of the category, not just the fallback ones: a group's
  // set id must not move when another group joins or leaves the coverage.
  const codes = tcgcsvGames.setCodes(groups);
  const parse = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
  // Every group written before, forced rewrite or not: what may need taking out,
  // and the set each went in as (product_hashes, which this state row has no other
  // use for), so a group TCGplayer later deletes outright can still be found.
  const previous = state ? parse(state.price_hashes) : {};
  const previousSets = state ? parse(state.product_hashes) : {};
  const hashes = force || !state ? {} : parse(state.price_hashes);
  const setIds = { ...previousSets };
  let cards = 0;
  const held = await heldCardIds();

  for (const g of fallback) {
    let products, prices;
    try {
      products = (await tcgcsv.getProducts(meta.categoryId, g.groupId)).filter(p => p.number);
      prices = await tcgcsv.getPrices(meta.categoryId, g.groupId);
    } catch (e) {
      if (tcgcsv.isCacheMissError(e)) continue;
      throw e;
    }
    const setId = setIdFor(meta.code, codes.get(g.groupId));
    setIds[g.groupId] = setId;
    // No cards in today's data: a day TCGCSV had nothing for the group (the mirror
    // keeps `[]` for a 404), which says nothing about its cards. What was written
    // stays, and the next day with data rewrites it.
    if (!products.length) {
      if (previous[g.groupId] !== undefined && hashes[g.groupId] === undefined) hashes[g.groupId] = previous[g.groupId];
      continue;
    }
    const hash = tcgcsvGames.hashOf([products, prices, g.name, setId]);
    if (hashes[g.groupId] === hash) continue;
    const quotes = quotesByProduct(prices);
    const rows = products.map(p => ({
      ...tcgcsvGames.normalizeProduct('pokemon', p, setId, g.name || '', { idFor, language: meta.name }),
      ...kindOf(p),
      ...priceColumns(quotes.get(p.productId)),
    }));
    await db.withTransaction(async () => {
      // English sets live in the `sets` table with TCGdex's; other languages'
      // set lists come from the provider plus fallbackSets() below.
      if (meta.name === 'English') {
        await db.run(
          `INSERT OR REPLACE INTO sets (id, name, series, printed_total, total, release_date, ptcgo_code, symbol_url, logo_url, game)
           VALUES (?, ?, 'TCGplayer', ?, ?, ?, ?, '', '', 'pokemon')`,
          [setId, g.name || setId, rows.length, rows.length, String(g.publishedOn || '').slice(0, 10), codes.get(g.groupId).toUpperCase()]
        );
      }
      await cacheNormalizedCards(await keepStoredPrices(rows, held), 'pokemon');
      // 1st Edition has a column of its own that the shared writer does not carry.
      for (const p of products) {
        const q = quotes.get(p.productId);
        if (q && q.first != null) {
          await db.run(`UPDATE card_cache SET price_1st_edition = ? WHERE id = ?`, [q.first, idFor(p.productId)]);
        }
      }
    });
    hashes[g.groupId] = hash;
    cards += rows.length;
  }

  // Groups written before that the coverage no longer lists: TCGdex serves them now
  // (a Japanese set it has filled in), or TCGplayer dropped them. Left in place,
  // each card would sit beside TCGdex's own as a duplicate in search, set lists and
  // price sweeps. A card someone holds, lists, decks or keeps in a recipe stays,
  // as it was; the rest go, with what only described them.
  let removed = 0, kept = 0;
  // A set id a listed group writes under today is never taken out, whichever
  // group held it before.
  const live = new Set(fallback.map(g => setIds[g.groupId]));
  for (const gid of Object.keys(previous).map(Number).filter(g => !wanted.has(g))) {
    // The set it went in as; worked out again from today's groups for a state
    // written before that was recorded.
    const setId = previousSets[gid] || (codes.has(gid) ? setIdFor(meta.code, codes.get(gid)) : null);
    if (setId && !live.has(setId)) {
      const r = await dropFallbackSet(setId);
      removed += r.removed;
      kept += r.kept;
    }
    delete hashes[gid];
  }
  for (const gid of Object.keys(setIds)) if (hashes[gid] === undefined) delete setIds[gid];
  if (removed || kept) {
    console.log(`Pokémon (${meta.name}): ${removed} TCGplayer-only card(s) removed — TCGdex serves their set now, or TCGplayer dropped it`
      + (kept ? `; ${kept} kept because a collection, deck, list, recipe or trade refers to them` : '') + '.');
  }
  // What a drop kept, this run or an earlier one, is still priced.
  const listed = new Set(fallback.map(g => setIdFor(meta.code, codes.get(g.groupId))));
  const keptPriced = await priceKeptCards(meta, groups, codes, listed);

  // The art the weekly build did find for cards fillArt could not match.
  for (const [tcgdexId, productId] of Object.entries(coverage.artFill || {})) {
    const r = await db.run(
      `UPDATE card_cache SET image_url = ? WHERE id = ? AND (image_url IS NULL OR image_url = '')`,
      [productImageUrl(productId), tcgdexId]
    );
    art += (r && r.changes) || 0;
  }

  await db.run(
    `INSERT INTO tcgcsv_catalogues (game, catalogue_version, price_hashes, product_hashes) VALUES (?, ?, ?, ?)
     ON CONFLICT(game) DO UPDATE SET catalogue_version = excluded.catalogue_version,
       price_hashes = excluded.price_hashes, product_hashes = excluded.product_hashes`,
    [stateKey(meta.code), stamp, JSON.stringify(hashes), JSON.stringify(setIds)]
  );
  if (cards || art) console.log(`Pokémon (${meta.name}): ${cards} TCGplayer-only cards written, ${art} TCGdex cards given TCGplayer art.`);
  if (keptPriced) console.log(`Pokémon (${meta.name}): ${keptPriced} kept TCGplayer-only card(s) priced from TCGplayer.`);
  return { cards, art };
}

// The cards a dropped group left behind because something refers to them
// (dropFallbackSet): in no listed group, so the loop in materialize never writes
// them again, and the TCGCSV price sweep leaves every tcgp- set to this module
// (tcgcsvApi.setsToPrice). Without this their prices would stop on the day TCGdex
// started serving their set. They are priced from the group they were written
// from, by product id — the rule the listed groups follow — and only from a day
// with price data for it: a day without any leaves the last prices standing.
// Read from card_cache rather than from this module's state, so cards kept before
// this was written are priced too. Returns how many cards it priced.
async function priceKeptCards(meta, groups, codes, listed) {
  const rows = await db.all(
    `SELECT id, set_id FROM card_cache WHERE id LIKE 'tcgplayer-%' AND set_id LIKE ?`,
    [`${setIdFor(meta.code, '')}%`]
  );
  const bySet = new Map();
  for (const r of rows) {
    if (listed.has(r.set_id) || productIdOf(r.id) == null) continue;
    if (!bySet.has(r.set_id)) bySet.set(r.set_id, []);
    bySet.get(r.set_id).push(r.id);
  }
  if (!bySet.size) return 0;
  const groupOf = new Map(groups.map(g => [setIdFor(meta.code, codes.get(g.groupId)), g.groupId]));
  let priced = 0;
  const held = await heldCardIds();
  for (const [setId, ids] of bySet) {
    const groupId = groupOf.get(setId);
    if (groupId == null) continue;   // TCGplayer no longer lists the group: nothing to price from
    let prices;
    try {
      prices = await tcgcsv.getPrices(meta.categoryId, groupId);
    } catch (e) {
      if (tcgcsv.isCacheMissError(e)) continue;
      throw e;
    }
    if (!Array.isArray(prices) || !prices.length) continue;
    const quotes = quotesByProduct(prices);
    await db.withTransaction(async () => {
      for (const id of ids) {
        const q = quotes.get(productIdOf(id));
        const cols = priceColumns(q);
        // What is not quoted stays on a card somebody holds or wants.
        const stays = held.has(id) ? 1 : 0;
        await db.run(
          `UPDATE card_cache SET price_trend = COALESCE(?, CASE WHEN ? THEN price_trend END),
             price_normal = COALESCE(?, CASE WHEN ? THEN price_normal END),
             price_holofoil = COALESCE(?, CASE WHEN ? THEN price_holofoil END),
             price_reverse_holofoil = COALESCE(?, CASE WHEN ? THEN price_reverse_holofoil END),
             price_1st_edition = COALESCE(?, price_1st_edition), price_source = 'tcgcsv', price_currency = 'USD'
           WHERE id = ?`,
          [cols.price_trend, stays, cols.price_normal, stays, cols.price_holofoil, stays, cols.price_reverse_holofoil, stays, q ? q.first : null, id]
        );
      }
    });
    priced += ids.length;
  }
  return priced;
}

// Brings the fallback rows up to date, in the background of a Pokémon search or set
// list: callers do not wait for it, and serve what is cached. Cheap once current
// (one in-memory check). It never syncs TCGCSV itself — a user's search is not an
// admin asking for a sync — so with no TCGCSV data yet it does nothing, not even
// fetch the coverage; the scheduled sync brings Pokémon in once the install holds
// a Pokémon card, and the next call writes the rows.
//
// The run is work a request starts and does not wait for (utils/backgroundWork: on
// a phone, a background job of its own). One per language at a time, as before;
// every caller is fire-and-forget, so none holds a turn waiting on it.
const inflight = new Map();
const ready = new Map();   // code -> time of the last completed check
const RECHECK_MS = 60 * 60 * 1000;
function ensure(lang) {
  const meta = langMeta(lang);
  if (!meta) return Promise.resolve(null);
  const at = ready.get(meta.code);
  if (at && Date.now() - at < RECHECK_MS) return Promise.resolve(null);
  if (inflight.has(meta.code)) return inflight.get(meta.code);
  const run = require('./utils/backgroundWork').start(`Pokémon TCGplayer rows (${meta.code})`, async () => {
    if (await pokemonProvider.providerFor(meta.code) !== pokemonProvider.TCGDEX) return null;
    if (!(await tcgcsv.currentVersion())) return null;
    const coverage = await loadCoverage(meta);
    if (!coverage) return null;
    const result = await materialize(meta.name, coverage);
    if (!result.missing) ready.set(meta.code, Date.now());
    return result;
  }).catch((e) => {
    console.warn(`Pokémon TCGplayer fallback (${meta.code}) failed: ${e.message}`);
    return null;
  }).finally(() => inflight.delete(meta.code));
  inflight.set(meta.code, run);
  return run;
}

// The languages an install has fallback rows for (what the daily price refresh keeps current).
async function activeLanguages() {
  const rows = await db.all(`SELECT game FROM tcgcsv_catalogues WHERE game LIKE 'pokemon-fallback-%' AND catalogue_version IS NOT NULL`)
    .catch(() => []);
  const codes = new Set(rows.map(r => r.game.replace('pokemon-fallback-', '')));
  return Object.keys(LANGS).filter(name => codes.has(LANGS[name].code));
}

// Refresh the rows (prices included) after a TCGCSV sync. Part of the daily sweep.
async function refresh() {
  let cards = 0;
  for (const name of await activeLanguages()) {
    ready.delete(LANGS[name].code);
    const coverage = await loadCoverage({ name, ...LANGS[name] });
    if (coverage) cards += (await materialize(name, coverage)).cards || 0;
  }
  return { cards };
}

async function getCardById(id) {
  if (!isFallbackId(id) || productIdOf(id) == null) return null;
  const read = async () => {
    const row = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [id]);
    return row ? parseCardRow(row) : null;
  };
  const cached = await read();
  if (cached) return cached;
  // Not written yet on this install (a scan matched it from a downloaded catalog):
  // the rows are written in the background, and this answer goes without them —
  // writing a language's worth of rows inside one request is not on.
  for (const name of Object.keys(LANGS)) ensure(name).catch(() => {});
  return null;
}

// Set-list entries for the fallback sets of a non-English language (English ones
// are in the `sets` table), shaped like tcgdexApi.listSets rows.
async function fallbackSets(lang) {
  const meta = langMeta(lang);
  if (!meta || meta.name === 'English') return [];
  const rows = await db.all(
    `SELECT set_id, MAX(set_name) AS name, COUNT(*) AS n FROM card_cache
      WHERE game = 'pokemon' AND id LIKE 'tcgplayer-%' AND language = ? GROUP BY set_id ORDER BY set_id`,
    [meta.name]
  );
  return rows.map(r => ({ id: r.set_id, name: r.name, total: r.n, printed_total: r.n, series: 'TCGplayer', game: 'pokemon' }));
}

module.exports = {
  kindOf, isFallbackId, idFor, productIdOf, setIdFor, coverageAsset, finishOf, quotesByProduct,
  computeCoverage, knownSetIds, loadCoverage, materialize, fillArtForCard, englishArt, replacePokemontcgArt, ensure, refresh, getCardById, fallbackSets, activeLanguages, LANGS,
};
