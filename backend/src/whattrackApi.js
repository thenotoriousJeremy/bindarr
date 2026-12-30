// Optional Pokémon prices in pounds, from WhatTrack (#298). Off unless an admin selects
// it, and only with a key on the server. It has prices only: cards, sets and pictures
// stay with the card data provider.
//
// A price it has replaces the whole row, in GBP, so a row never mixes two currencies.
// While it is on, those rows are its own: the TCGCSV sweep and a re-cached card leave
// them alone (tcgcsvApi.priceSet, utils/cardCache). Every other card keeps its price.
const db = require('./db');
const languages = require('./utils/languages');
const { codesOf } = require('./utils/setCodes');
const { fold, normId, normName, numberKey } = require('./utils/setCatalogueMatch');
const { HELD_CARDS_SQL, priceRefreshDays, recordPrice } = require('./utils/priceHelpers');
const { runSweep, leftDue } = require('./utils/priceSweeps');
const { createProviderClient } = require('./utils/providerClient');

const DAY = 24 * 60 * 60 * 1000;
const PAGE = 50;
// Up to this many cards of a set are asked for one by one. More, and the whole set is
// read, a page at a time: either way as few requests as the free plan's 100 a day need.
const FEW = 3;
const SOURCES = ['tcgplayer', 'whattrack'];
const LANGS = { en: 'en', ja: 'ja', ko: 'ko', 'zh-cn': 'zh-Hans', 'zh-tw': 'zh-Hant' };
const COLUMN = {
  holo: 'price_holofoil', normal: 'price_normal', reverse_holo: 'price_reverse_holofoil',
  first_edition: 'price_1st_edition', first_edition_holo: 'price_1st_edition',
};

// The free plan answers ten requests a minute. A 429 is usually the day's limit, and its
// Retry-After says when the next day starts.
const whattrack = createProviderClient({
  name: 'whattrack',
  label: 'WhatTrack',
  baseURL: 'https://api.whattrack.io/v2',
  minGapMs: Number(process.env.WHATTRACK_GAP_MS ?? 6500),
  defaultCooldownMs: 60000,
  maxCooldownMs: DAY,
});

const key = () => (process.env.WHATTRACK_KEY || '').trim();
const hasKey = () => !!key();
const isOurs = (source) => String(source || '').startsWith('whattrack');

async function active() {
  if (!hasKey()) return false;
  const row = await db.get(`SELECT pokemon_price_source AS source FROM app_settings WHERE id = 1`);
  return !!row && row.source === 'whattrack';
}

async function ask(path, params) {
  const { data } = await whattrack.get(path, { params, headers: { Authorization: `Bearer ${key()}` } }, { interactive: true });
  return data;
}

// Which of WhatTrack's sets a cached set is, or null. In English by its name, else by the
// code printed on the cards. In the other languages TCGdex's id is that code, and the
// names cannot be compared: WhatTrack writes them in English.
function findSet({ set_id, set_name, language }, sets) {
  const code = languages.toCode(language);
  const same = sets.filter(s => s.lang === LANGS[code]);
  if (code !== 'en') {
    const hit = same.find(s => normId(s.code) === normId(set_id));
    return hit ? { code: hit.code } : null;
  }
  const named = same.filter(s => normName(s.name) === normName(set_name));
  if (named.length) return named.length === 1 ? { code: named[0].code, name: named[0].name } : null;
  const codes = codesOf(set_id).map(normId);
  const coded = same.filter(s => codes.includes(normId(s.code)));
  return coded.length === 1 ? { code: coded[0].code, name: coded[0].name } : null;
}

// A name in any script, without case, accents, punctuation or a number after it.
const nameKey = (s) => fold(String(s || '').replace(/[☆★]/g, ' Star').replace(/\s-\s[a-z]*\d+(\/[a-z]*\d+)?$/i, ''))
  .toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{S}]/gu, '');

// The one card with this number and name, or null: a wrong price is worse than none.
// `variant` is a special print under the card's own number, such as a stamp or a pattern.
function findCard(row, cards) {
  const names = [row.name, row.printed_name].map(nameKey).filter(Boolean);
  const hits = cards.filter(c => !c.variant && numberKey(c.number) === numberKey(row.number)
    && [c.name, c.name_local].map(nameKey).some(n => n && names.includes(n)));
  return hits.length === 1 ? hits[0] : null;
}

// The price columns of a card, or null. price_source names the finishes whose price is
// an estimate, as in 'whattrack-estimate:normal'. The others are the middle of UK sales.
function priceColumns(card) {
  const out = { price_normal: null, price_holofoil: null, price_reverse_holofoil: null, price_1st_edition: null };
  const estimated = [];
  for (const p of card.prices || []) {
    const column = COLUMN[p.finish];
    if (p.grader || !column || !(p.price > 0)) continue;
    if (out[column] != null) return null;   // two first editions: which one a copy is, nobody knows
    out[column] = p.price / 100;
    if (p.basis !== 'uk_sales') estimated.push(column.replace('price_', ''));
  }
  // Holofoil first, as TCGplayer's prices are read. Never a first edition's: it would
  // stand for every ordinary copy.
  const trend = out.price_holofoil ?? out.price_normal ?? out.price_reverse_holofoil;
  if (trend == null) return null;
  return { ...out, price_trend: trend, price_source: estimated.length ? `whattrack-estimate:${estimated.join(',')}` : 'whattrack' };
}

async function priceSet(rows, set) {
  const queries = rows.length > FEW ? [{}]
    : [...new Set(rows.map(r => String(r.number).split('/')[0].trim().replace(/^0+(?=\d)/, '')))].map(q => ({ q }));
  const cards = [];
  for (const query of queries) {
    for (let offset = 0, found = 1; offset < found; offset += PAGE) {
      const page = await ask('/cards', { ...query, set: set.code, lang: LANGS[languages.toCode(rows[0].language)], game: 'pokemon', limit: PAGE, offset });
      found = page.found;
      cards.push(...page.cards.filter(c => !set.name || c.set.name === set.name));
    }
  }
  let priced = 0;
  for (const row of rows) {
    const card = findCard(row, cards);
    const p = card && priceColumns(card);
    if (!p) {
      if (isOurs(row.price_source)) await db.run(`UPDATE card_cache SET price_source = NULL WHERE id = ?`, [row.id]);
      continue;
    }
    await db.run(
      `UPDATE card_cache SET price_trend = ?, price_normal = ?, price_holofoil = ?, price_reverse_holofoil = ?,
         price_1st_edition = ?, price_source = ?, price_currency = 'GBP' WHERE id = ?`,
      [p.price_trend, p.price_normal, p.price_holofoil, p.price_reverse_holofoil, p.price_1st_edition, p.price_source, row.id]
    );
    await recordPrice(row.id, p.price_trend);
    priced++;
  }
  return priced;
}

// The held cards it could price, by set. TCGplayer's own sets and pokemontcgapi.com's
// cards are priced by their own sweeps.
async function heldSets() {
  const rows = await db.all(
    `SELECT id, name, printed_name, number, set_id, set_name, language, price_source FROM card_cache
      WHERE game = 'pokemon' AND id IN (${HELD_CARDS_SQL}) AND COALESCE(number, '') <> ''
        AND set_id NOT LIKE 'tcgp-%' AND set_id NOT LIKE 'pokemontcgapi-%'`);
  const sets = new Map();
  for (const row of rows) {
    const lang = languages.toCode(row.language);
    if (!LANGS[lang]) continue;
    const id = `${lang}:${row.set_id}`;
    if (!sets.has(id)) sets.set(id, []);
    sets.get(id).push(row);
  }
  return sets;
}

// Switched off, or its key taken away: the prices go back to the other sweeps.
async function release() {
  await db.run(`UPDATE card_cache SET price_source = NULL WHERE price_source LIKE 'whattrack%'`);
  await db.run(`UPDATE app_settings SET whattrack_asked = NULL, whattrack_prices_swept_at = NULL WHERE id = 1`);
}

// Set by set, the longest waiting first, so a collection too large for one day's requests
// goes on where it stopped. When each set was asked is kept in app_settings.
async function updateCollectionPrices(force = false) {
  return runSweep({
    key: 'whattrack',
    force,
    source: 'whattrack',
    prepare: async () => {
      const row = await db.get(`SELECT whattrack_asked AS asked FROM app_settings WHERE id = 1`);
      const asked = JSON.parse((row && row.asked) || 'null');
      if (await active()) return { asked: force ? {} : asked || {} };
      if (asked) await release();
      return null;
    },
    expected: (err) => {
      if (!err.response || err.response.status !== 429) return false;
      console.log('WhatTrack price update paused: request limit reached. It goes on when the limit resets.');
      return true;
    },
    failed: (err) => console.error('Error during WhatTrack price update:', err.message),
    price: async ({ asked }) => {
      const held = await heldSets();
      const before = Date.now() - await priceRefreshDays() * DAY;
      const due = [...held.keys()].filter(id => !(asked[id] > before)).sort((a, b) => (asked[a] || 0) - (asked[b] || 0));
      if (!due.length) return held.size ? undefined : leftDue();
      const { sets } = await ask('/sets', { game: 'pokemon' });
      let priced = 0;
      for (const id of due) {
        const rows = held.get(id);
        const set = findSet(rows[0], sets);
        if (set) priced += await priceSet(rows, set);
        asked[id] = Date.now();
        await db.run(`UPDATE app_settings SET whattrack_asked = ? WHERE id = 1`, [JSON.stringify(asked)]);
      }
      console.log(`WhatTrack price update complete: ${priced} cards priced.`);
      return undefined;
    },
  });
}

// After the setting changed: prices from the source now selected.
async function repriceForSourceChange() {
  await updateCollectionPrices(true);
  if (!(await active())) await require('./tcgcsvApi').updateCollectionPrices(true);
}

module.exports = {
  POKEMON_PRICE_SOURCES: SOURCES, client: whattrack.client, hasKey, active, isOurs,
  findSet, findCard, priceColumns, updateCollectionPrices, repriceForSourceChange,
};
