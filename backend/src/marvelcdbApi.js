// Marvel Champions: The Card Game — Fantasy Flight's Living Card Game — from MarvelCDB
// (https://marvelcdb.com), a free community database whose public API needs no key.
//
// There are no boosters: every box always holds the same cards, so a "set" here is a
// product, and how many copies of a card it holds is part of the card
// (attributes.quantity). routes/packs.js adds whole products with it.
//
// The catalogue is about 4.3k cards. MarvelCDB sends all of it in one answer (690 KB
// compressed) and says when it last changed, so it is fetched whole, cached in
// card_cache and read from there, and a refresh that finds nothing new costs an empty
// 304. Like Riftbound's (riftcodexApi.js) it is fetched the first time something needs
// a card or a set, and refreshed only on an install that has used the game: daily, and
// weekly on a phone without a server, which gets the whole answer each time (utils/syncJobs).
//
// ONE ROW PER REAL CARD. MarvelCDB has a row per printed side: 01001a is Spider-Man
// and 01001b Peter Parker, the back of the same card. It also has lettered rows that
// are cards of their own: 01043a to 01043d are the four Wakanda Forever!s, told apart
// by what they pay for. And it has a plain row beside the lettered ones, 01097 with
// 01097a and 01097b, for a card or for the sum of several. realCards() makes one entry
// per piece of cardboard out of them.
//
// CARD IDS are `champions-` plus MarvelCDB's code, five digits (two for the product,
// three printed on the card), with the letter only where letters are different cards:
// champions-01097, champions-01043a.
//
// No prices and no rarities: the game has neither. No picture for some of the newest
// cards, until MarvelCDB has them.
const db = require('./db');
const { parseCardRow } = require('./utils/priceHelpers');
const { createProviderClient } = require('./utils/providerClient');
const { parseSetList, setSqlFilter } = require('./utils/setQuery');
const { nameClause, numberClause, collectionQuery } = require('./utils/cardSearchSql');
const { cacheNormalizedCards } = require('./utils/cardCache');
const { referencingTables, deleteUnreferenced } = require('./utils/cardReferences');

const GAME = 'champions';
const PREFIX = 'champions-';   // of card ids and set ids alike
const SITE = 'https://marvelcdb.com';
const CARDS = '/api/public/cards/?encounter=1';
const PACKS = '/api/public/packs/';
// Raise it when normalizing changes, and every install fetches the cards again.
const SHAPE = 2;
// An id that is not cached may be newer than the cache, so it can refresh, at most
// this often.
const MISS_REFRESH_MS = 60 * 60 * 1000;
// After a failure, an empty cache is not tried again for this long.
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;

const marvelcdb = createProviderClient({
  name: 'marvelcdb',
  label: 'MarvelCDB',
  baseURL: (process.env.MARVELCDB_BASE_URL || SITE).replace(/\/+$/, ''),
  timeout: 60000,   // 8 MB once unpacked
  minGapMs: Number(process.env.MARVELCDB_GAP_MS ?? 500),
});

// --- one entry per real card ---------------------------------------------------------

const baseOf = (code) => String(code).replace(/[a-z]$/, '');
const byCode = (a, b) => a.code.localeCompare(b.code);

// A card entered a second time under another product's number (Shang-Chi, 10098 in the
// Rise of Red Skull, whose cards are 04xxx and which has him as 04098).
function withoutStrays(rows) {
  const usual = new Map();   // product -> { its cards' first two digits -> how many }
  for (const r of rows) {
    const seen = usual.get(r.pack_code) || usual.set(r.pack_code, new Map()).get(r.pack_code);
    seen.set(r.code.slice(0, 2), (seen.get(r.code.slice(0, 2)) || 0) + 1);
  }
  const own = new Map([...usual].map(([pack, seen]) => [pack, [...seen].sort((a, b) => b[1] - a[1])[0][0]]));
  const codes = new Set(rows.map(r => baseOf(r.code)));
  return rows.filter((r) => {
    const prefix = own.get(r.pack_code);
    return r.code.startsWith(prefix) || !codes.has(prefix + baseOf(r.code).slice(2));
  });
}

// { code, front, faces, plain, quantity } per card. `faces` is its printed sides, the
// one MarvelCDB lists it by first; `plain` its unlettered row, where there is one.
function realCards(rows) {
  const numbers = new Map();
  for (const r of rows) {
    const base = baseOf(r.code);
    if (!numbers.has(base)) numbers.set(base, []);
    numbers.get(base).push(r);
  }
  const out = [];
  for (const [base, all] of numbers) {
    const lettered = all.filter(r => r.code !== base).sort(byCode);
    const plain = all.find(r => r.code === base) || null;
    // Sides of one card are linked to each other (one pair has neither side listed).
    const sides = all.some(r => r.linked_to_code) || all.every(r => r.hidden);
    if (!lettered.length || sides) {
      const faces = lettered.length ? lettered : [plain];
      const front = faces.find(r => !r.hidden) || faces[0];
      out.push({ code: base, front, plain, faces: [front, ...faces.filter(r => r !== front)], quantity: front.quantity });
    } else {
      for (const r of lettered) if (!r.hidden) out.push({ code: r.code, front: r, plain: null, faces: [r], quantity: r.quantity });
    }
  }
  return out;
}

// --- what is printed on it -------------------------------------------------------------

const number = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const unique = (list) => [...new Set(list.filter(Boolean))];

// Card text without MarvelCDB's markup: <b>, [[Trait]] and the symbols it spells out.
const plainText = (text) => String(text || '')
  .replace(/<[^>]+>/g, '')
  .replace(/\b(\w+) \(\[\1\]\)/g, '$1')   // "crisis ([crisis])", the word and its symbol
  .replace(/\s*\[per_(?:hero|group)\]/g, ' per player')
  .replace(/\[star\]\s*/g, '★ ')
  .replace(/\[+([^[\]]+)\]+/g, (all, word) => word.replace(/_/g, ' '))
  .replace(/\s*\n\s*/g, '\n')
  .trim();

// 'S.H.I.E.L.D. Spy.' -> ['S.H.I.E.L.D.', 'Spy']
const traitsOf = (text) => (String(text || '').match(/(?:[A-Z]\.){2,}|[^.\s][^.]*/g) || []).map(t => t.trim());

// The numbers on one side, in the words and short forms the cards use. -1 is an X.
const STATS = [
  ['cost', 'Cost'], ['thwart', 'THW'], ['scheme', 'SCH'], ['attack', 'ATK'], ['defense', 'DEF'], ['recover', 'REC'],
  ['hand_size', 'Hand size'], ['health', 'HP'], ['base_threat', 'Starting threat'], ['escalation_threat', 'Threat each round'],
  ['threat', 'Target threat'], ['boost', 'Boost'],
];
// Threat is for each player unless the card says it is not; hit points and cost the other way round.
const forEach = (r, key) => (/threat$/.test(key) ? !r[`${key}_fixed`] && r[key] > 0 : !!r[`${key}_per_hero`]) || !!r[`${key}_per_group`];
function statsOf(r) {
  const parts = STATS.filter(([key]) => number(r[key]) != null || r[`${key}_star`]).map(([key, label]) => {
    const n = number(r[key]);
    return `${label} ${n == null ? '' : n < 0 ? 'X' : n}${r[`${key}_star`] ? '★' : ''}${forEach(r, key) ? ' per player' : ''}`;
  });
  const pays = ['energy', 'mental', 'physical', 'wild'].filter(k => r[`resource_${k}`] > 0)
    .map(k => (r[`resource_${k}`] > 1 ? `${k} ×${r[`resource_${k}`]}` : k));
  if (pays.length) parts.push(`Resource ${pays.join(', ')}`);
  const icons = ['acceleration', 'amplify', 'crisis', 'hazard'].filter(k => r[`scheme_${k}`] > 0)
    .map(k => (r[`scheme_${k}`] > 1 ? `${k} ×${r[`scheme_${k}`]}` : k));
  if (icons.length) parts.push(`Icon ${icons.join(', ')}`);
  return parts.join(' · ');
}

// Both sides' numbers and text, each side under what tells it from the other.
function textOf(faces) {
  const sides = [...faces].sort(byCode);
  const differs = (key) => new Set(sides.map(f => f[key])).size === sides.length;
  const heading = sides.length > 1 && ['name', 'stage', 'type_name'].find(differs);
  return sides.map(f => [heading && f[heading], statsOf(f), plainText(f.text)].filter(Boolean).join('\n')).join('\n\n') || null;
}

const SIDEWAYS = new Set(['main_scheme', 'side_scheme', 'player_side_scheme']);
const STAGED = new Set(['villain', 'leader']);

// [the picture to show, the one on the back], as MarvelCDB's paths.
function picturesOf({ front, faces, plain }) {
  const pictures = faces.map(f => f.imagesrc || '');
  if (front.type_code !== 'main_scheme' || faces.length < 2) {
    return [pictures[0] || plain?.imagesrc || '', pictures.slice(1).find(Boolean) || plain?.backimagesrc || ''];
  }
  // A main scheme's side A sets the scene and side B is the one that lies on the
  // table, so B is shown. Where side A has no picture of its own (the first products),
  // the plain row has both, B first.
  const [a, b] = pictures[0] ? pictures : [plain?.backimagesrc, plain?.imagesrc];
  return b ? [b, a || ''] : [a || '', ''];
}

// "Rhino (I)", "Black Cat (Felicia Hardy)", "Spider-Man (Peter Parker)": the three
// Rhinos, and the heroes who share a name, are different cards.
function nameOf({ front, faces }) {
  const names = unique(faces.map(f => plainText(f.name)));   // "A.I.M. Interference ([energy])"
  const more = [front.subname, ...names.slice(1)];
  if (STAGED.has(front.type_code)) more.push(unique(faces.map(f => f.stage)).join('/'));
  return [names[0], ...unique(more).map(m => `(${m})`)].join(' ');
}

const ownSet = (r) => r.card_set_code && r.faction_code !== 'encounter';
const isIdentity = (r) => r.type_code === 'hero' || r.type_code === 'alter_ego';
const isPermanent = (card) => card.faces.some(f => f.permanent);
// The cards a hero starts with: the alter-ego's, for that side lies up at first.
const openingHand = (card) => number(card.faces.find(f => f.type_code === 'alter_ego')?.hand_size);

// MarvelCDB's rows -> the cards as card_cache keeps them. Pure.
function normalizeCatalogue(rows) {
  const cards = realCards(withoutStrays((rows || []).filter(r => r && r.code && r.pack_code)));
  const byRow = new Map();
  for (const c of cards) for (const r of [c.plain, ...c.faces]) if (r) byRow.set(r.code, c);
  // How many cards of a deck are the hero's own.
  const ownCards = new Map();
  for (const c of cards) {
    if (ownSet(c.front) && !isIdentity(c.front) && !isPermanent(c)) {
      ownCards.set(c.front.card_set_code, (ownCards.get(c.front.card_set_code) || 0) + c.quantity);
    }
  }
  return cards.map((c) => {
    const { front, faces } = c;
    // A card printed again in a later product is the same card.
    const first = byRow.get(faces.map(f => f.duplicate_of_code).find(Boolean)) || c;
    const own = picturesOf(c);
    const [image, back] = own[0] || own[1] ? own : picturesOf(first);
    const aspect = [front.faction_name].filter(Boolean);
    const cost = number(front.cost);
    const identity = isIdentity(front);
    return {
      id: PREFIX + c.code,
      oracle_id: PREFIX + first.code,
      name: nameOf(c),
      supertype: front.type_name || '',
      subtypes: unique(faces.flatMap(f => traitsOf(f.traits))),
      types: aspect,
      color_identity: aspect,
      set_id: PREFIX + front.pack_code,
      set_name: front.pack_name || front.pack_code,
      number: `${number(front.position)}${/[a-z]$/.test(c.code) ? c.code.slice(-1) : ''}`,
      image_url: image || back ? SITE + (image || back) : '',
      image_url_back: image && back ? SITE + back : null,
      orientation: SIDEWAYS.has(front.type_code) ? 'landscape' : 'portrait',
      artist: faces.map(f => f.illustrator).find(Boolean) || null,
      card_text: textOf(faces),
      cmc: cost != null && cost >= 0 ? cost : null,
      attributes: {
        quantity: c.quantity,
        // The hero's cards or the encounter set it is kept with, and its place in it.
        ...(front.card_set_name ? { set: front.card_set_name, set_code: front.card_set_code, set_type: front.card_set_type_name_code } : {}),
        ...(number(front.set_position) ? { set_number: number(front.set_position) } : {}),
        ...(front.deck_limit ? { deck_limit: front.deck_limit } : {}),
        ...(isPermanent(c) ? { permanent: true } : {}),
        // What the deck rules (shared/deckRules.mjs) and an opening hand read.
        ...(front.resource_energy ? { energy: front.resource_energy } : {}),
        ...(identity ? { own_cards: ownCards.get(front.card_set_code) || 0, hand_size: openingHand(c) } : {}),
        ...(front.deck_options ? { options: front.deck_options } : {}),
        ...(front.deck_requirements ? { requirements: front.deck_requirements } : {}),
      },
      rarity: null,
      price_currency: 'USD',
      game: GAME,
      language: 'English',
    };
  });
}

// What a product is, read off its cards; MarvelCDB does not say. Kept as the set's series.
const KINDS = { core: 'Core Set', campaign: 'Campaign Expansion', scenario: 'Scenario Pack', hero: 'Hero Pack' };
function kindOf(code, rows) {
  const has = (...types) => rows.some(r => types.includes(r.type_code));
  if (code === 'core') return KINDS.core;
  if (!has('hero')) return KINDS.scenario;
  return has('villain', 'leader') ? KINDS.campaign : KINDS.hero;
}

// --- fetching and caching ----------------------------------------------------------------

// One product at a time, its row and its cards: a phone's database takes turns, and between
// two of them the rest of the app gets one (embedded/units.js).
async function cacheProducts(packs, rows, cards) {
  const listed = new Map((packs || []).filter(p => p && p.code).map(p => [p.code, p]));
  const rowsOf = new Map();
  for (const r of rows) (rowsOf.get(r.pack_code) || rowsOf.set(r.pack_code, []).get(r.pack_code)).push(r);
  const cardsOf = new Map();
  for (const c of cards) (cardsOf.get(c.set_id) || cardsOf.set(c.set_id, []).get(c.set_id)).push(c);
  for (const [code, own] of rowsOf) {
    const pack = listed.get(code) || {};
    const held = cardsOf.get(PREFIX + code) || [];
    await db.withTransaction(async () => {
      await db.run(
        `INSERT OR REPLACE INTO sets (id, name, series, printed_total, total, release_date, ptcgo_code, symbol_url, logo_url, game)
         VALUES (?, ?, ?, NULL, ?, ?, ?, '', '', ?)`,
        [PREFIX + code, pack.name || own[0].pack_name || code, kindOf(code, own), held.length || null,
          String(pack.available || '').slice(0, 10), code.toUpperCase(), GAME]
      );
      await cacheNormalizedCards(held, GAME, { keepPrices: true, noRarity: true });
    });
  }
}

// A card MarvelCDB no longer lists (a number it corrected) goes, unless somebody has
// it: then it stays, as a card no product holds any copy of.
async function dropGone(cards) {
  const tables = await referencingTables();
  await db.withTransaction(async () => {
    const gone = await db.all(
      `SELECT id FROM card_cache WHERE game = ? AND id NOT IN (SELECT value FROM json_each(?))`,
      [GAME, JSON.stringify(cards.map(c => c.id))]
    );
    if (!gone.length) return;
    const { kept } = await deleteUnreferenced(gone.map(r => r.id), tables);
    for (const id of kept) await db.run(`UPDATE card_cache SET attributes = NULL WHERE id = ?`, [id]);
  });
}

// When the cards that are cached last changed at MarvelCDB, as it said it; '' for none,
// or for cards an older version of this module cached.
async function cachedVersion() {
  const { version, n } = await db.get(
    `SELECT (SELECT marvelcdb_version FROM app_settings WHERE id = 1) AS version,
            (SELECT COUNT(*) FROM card_cache WHERE game = ?) AS n`, [GAME]
  );
  const [shape, changed] = String(version || '').split('|');
  return { cards: n, changed: n && Number(shape) === SHAPE ? changed || '' : null };
}

let refreshing = null;
let lastRefreshAt = 0;
let lastFailureAt = 0;

// Bring the cards up to date. Concurrent callers share one fetch, which on a phone is a
// job of its own (utils/backgroundWork): the app goes on while they wait for it.
function refreshCatalogue() {
  const work = require('./utils/backgroundWork');
  if (refreshing) return work.join(refreshing);
  refreshing = work.start('Marvel Champions cards', async () => {
    const { changed } = await cachedVersion();
    const answer = await marvelcdb.get(CARDS, {
      headers: changed ? { 'If-Modified-Since': changed } : {},
      validateStatus: (status) => (status >= 200 && status < 300) || (status === 304 && !!changed),
    });
    lastRefreshAt = Date.now();
    if (answer.status === 304 || (changed && answer.headers?.['last-modified'] === changed)) return 0;
    const cards = normalizeCatalogue(Array.isArray(answer.data) ? answer.data : null);
    if (!cards.length) throw new Error('MarvelCDB returned no cards');
    const { data: packs } = await marvelcdb.get(PACKS);
    await cacheProducts(Array.isArray(packs) ? packs : [], answer.data.filter(r => r && r.pack_code), cards);
    await dropGone(cards);
    await db.run(`UPDATE app_settings SET marvelcdb_version = ? WHERE id = 1`, [`${SHAPE}|${answer.headers?.['last-modified'] || ''}`]);
    console.log(`Marvel Champions: cached ${cards.length} cards in ${new Set(cards.map(c => c.set_id)).size} products from MarvelCDB.`);
    return cards.length;
  }).finally(() => { refreshing = null; });
  return work.join(refreshing);
}

// Make sure there is a catalogue to read, with the codes the other providers fail with
// when none can be had. Cards from an older version are better than none.
async function ensureCatalogue() {
  const { cards, changed } = await cachedVersion();
  if (changed != null) return;
  if (Date.now() - lastFailureAt < FAILURE_BACKOFF_MS) {
    if (cards) return;
    throw new Error('UPSTREAM_UNAVAILABLE');
  }
  try {
    await refreshCatalogue();
  } catch (e) {
    lastFailureAt = Date.now();
    console.error('Marvel Champions: could not fetch the cards from MarvelCDB:', e.message);
    if (cards) return;
    throw new Error(e.response && e.response.status === 429 ? 'RATE_LIMIT_EXCEEDED' : 'UPSTREAM_UNAVAILABLE');
  }
}

// The daily set check and the weekly refresh, on an install that has used the game.
async function fetchAndCacheSets(force = false) {
  try {
    if (!force || !(await cachedVersion()).cards) return;
    await refreshCatalogue();
  } catch (error) {
    console.error('Error refreshing the Marvel Champions cards from MarvelCDB:', error.message);
  }
}

// --- reading -----------------------------------------------------------------------------

const setIdOf = (code) => PREFIX + String(code || '').trim().toLowerCase().replace(/^champions-/, '');
// A set as typed ('core', 'Core Set') or as stored ('champions-core').
const setTokens = (list) => list.flatMap(t => (/^[a-z0-9_]{2,20}$/i.test(t) ? [t, setIdOf(t)] : [t]));

async function searchCards({ name = '', number: no = '', set = '', scope = 'database', userId = null, page = 1, limit = 60 } = {}) {
  const offset = (Math.max(1, page) - 1) * limit;
  const setList = setTokens(parseSetList(set));
  if (scope === 'collection') {
    if (!userId) return { cards: [], total: 0 };
    const { sql, params } = collectionQuery(GAME, { userId, name, number: no, setList, limit, offset });
    return { cards: (await db.all(sql, params)).map(parseCardRow), total: null };
  }
  await ensureCatalogue();
  const parts = [nameClause('cc.', name, GAME), numberClause('cc.number', no), setSqlFilter(setList, 'cc')].filter(Boolean);
  const from = `FROM card_cache cc LEFT JOIN sets s ON s.id = cc.set_id WHERE ${['cc.game = ?', ...parts.map(p => p.clause)].join(' AND ')}`;
  const params = [GAME, ...parts.flatMap(p => p.params)];
  const { n } = await db.get(`SELECT COUNT(*) AS n ${from}`, params);
  const rows = await db.all(
    `SELECT cc.* ${from} ORDER BY COALESCE(s.release_date, '') DESC, cc.set_id, CAST(cc.number AS INTEGER), cc.number LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return { cards: rows.map(parseCardRow), total: n };
}

async function getCardById(id) {
  const cached = () => db.get(`SELECT * FROM card_cache WHERE id = ?`, [id]);
  let row = await cached();
  if (!row && /^champions-\d{5}[a-z]?$/.test(String(id)) && Date.now() - lastRefreshAt >= MISS_REFRESH_MS) {
    try {
      await refreshCatalogue();
      row = await cached();
    } catch (e) {
      console.warn(`Marvel Champions: could not refresh the cards for ${id}: ${e.message}`);
    }
  }
  return row ? parseCardRow(row) : null;
}

// One product's cards, in the order of their numbers.
async function getCardsBySet(code) {
  await ensureCatalogue();
  const rows = await db.all(
    `SELECT * FROM card_cache WHERE game = ? AND set_id = ? ORDER BY CAST(number AS INTEGER), number`, [GAME, setIdOf(code)]
  );
  return rows.map(parseCardRow);
}

async function listSetCodes() {
  await ensureCatalogue();
  const rows = await db.all(`SELECT id FROM sets WHERE game = ? ORDER BY release_date`, [GAME]);
  return rows.map(r => r.id.slice(PREFIX.length));
}

module.exports = {
  GAME, KINDS, client: marvelcdb.client,
  realCards, normalizeCatalogue, plainText, traitsOf, setIdOf,
  refreshCatalogue, ensureCatalogue, fetchAndCacheSets,
  searchCards, getCardById, getCardsBySet, listSetCodes,
};
