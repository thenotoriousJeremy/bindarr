// The Pokémon cards TCGdex does not have, served from TCGplayer's catalogue
// (pokemonTcgplayer.js): which groups the weekly build finds TCGdex lacking, and
// what an install writes from them — cards, sets, prices, borrowed art — and that
// it rewrites only what changed.
//
// Offline: the TCGCSV cache, TCGdex's set list and the release download are
// stubbed on the modules the code reads them through.
//
// No framework — plain node + assert. Run: `node test/pokemontcgplayer.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-pokemontcgplayer-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';

const db = require('../src/db');
const tcgcsv = require('../src/tcgcsvApi');
const tcgdexApi = require('../src/tcgdexApi');
const releaseAssets = require('../src/utils/releaseAssets');
const { cacheNormalizedCards } = require('../src/utils/cardCache');

// The TCGCSV cache as the slim format keeps it: imageUrl absent is the standard
// CDN picture, null is none.
const GROUPS = {
  3: [
    { groupId: 100, name: 'Scarlet & Violet', abbreviation: 'SVI' },
    { groupId: 200, name: 'World Championship Decks', abbreviation: 'WCD' },
    { groupId: 300, name: 'Trainer Kit', abbreviation: '' },
    { groupId: 400, name: 'Sealed Only', abbreviation: 'SO' },
  ],
};
const PRODUCTS = {
  100: [
    { productId: 1, name: 'Sprigatito', number: '001/198' },
    { productId: 2, name: 'Floragato', number: '002/198' },
    { productId: 3, name: 'Booster Box', number: null, imageUrl: null, groupId: 100 },
  ],
  200: [
    { productId: 21, name: 'Pikachu', number: '1', rarity: 'Promo', type: 'Lightning', stage: 'Basic' },
    { productId: 22, name: 'Raichu', number: '2', imageUrl: null },
  ],
  300: [
    { productId: 31, name: 'Energy', number: '5' },
    { productId: 32, name: 'Water Energy', number: '6' },
    { productId: 33, name: 'Fire Energy', number: '7' },
  ],
  400: [{ productId: 41, name: 'Tin', number: null, imageUrl: null, groupId: 400 }],
};
let PRICES = {
  200: [
    { productId: 21, subTypeName: 'Normal', marketPrice: 1.25, midPrice: 1.5 },
    { productId: 21, subTypeName: 'Holofoil', marketPrice: 3.5, midPrice: 4 },
    { productId: 21, subTypeName: '1st Edition Holofoil', marketPrice: 9, midPrice: 10 },
    { productId: 22, subTypeName: 'Normal', marketPrice: 0, midPrice: 0.25 },
  ],
};
let version = 'v1';
tcgcsv.getGroups = async (cat) => GROUPS[cat] || [];
tcgcsv.getProducts = async (cat, gid) => PRODUCTS[gid] || [];
tcgcsv.getPrices = async (cat, gid) => PRICES[gid] || [];
let versionAsks = 0;
tcgcsv.currentVersion = async () => { versionAsks++; return version; };
tcgdexApi.listSets = async () => [{ id: 'sv01', name: 'Scarlet & Violet' }, { id: 'sv02', name: 'Paldea Evolved' }];
let published = null;
let coverageFetches = 0;
let coverageGate = null;   // a promise the download waits on, when a test holds it
releaseAssets.fetchJson = async (name) => {
  coverageFetches++;
  if (coverageGate) await coverageGate;
  return name === 'pokemon-tcgplayer.en.json' ? published : null;
};
// Resolves with the promise's value, or 'still waiting' after `ms`.
const within = (promise, ms) => {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve('still waiting'), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

const tcgplayer = require('../src/pokemonTcgplayer');

async function main() {
  await db.initDb();
  // A TCGdex walk of sv01: one card with art, one without. sv02 is listed by TCGdex
  // but served without cards, so its TCGplayer group would count as uncovered.
  await cacheNormalizedCards([
    { id: 'tcgdex-en-sv01-001', name: 'Sprigatito', set_id: 'sv01', set_name: 'Scarlet & Violet', number: '1',
      image_url: 'https://assets.tcgdex.net/en/sv/sv01/001/low.webp', language: 'English' },
    { id: 'tcgdex-en-sv01-002', name: 'Floragato', set_id: 'sv01', set_name: 'Scarlet & Violet', number: '2',
      image_url: '', language: 'English' },
  ], 'pokemon');

  // --- the build's side ---
  const coverage = await tcgplayer.computeCoverage('English');
  assert.strictEqual(coverage.format, 1);
  assert.deepStrictEqual(coverage.fallbackGroups, [200, 300], 'groups with cards and no TCGdex set; sealed-only groups are not cards');
  assert.deepStrictEqual(coverage.artFill, { 'tcgdex-en-sv01-002': 2 }, 'the art-less TCGdex card borrows its TCGplayer picture');
  assert.strictEqual(await tcgplayer.computeCoverage('French'), null, 'no TCGplayer catalogue for French');
  assert.deepStrictEqual(coverage.unknownGroups, []);

  // A day TCGCSV has no product list for a group (the mirror keeps `[]` for a 404)
  // says nothing about its cards: given last week's coverage, a fallback group
  // stays one and art it lent stays lent. Dropping the group would have every
  // install delete its cards that day.
  const held = { 100: PRODUCTS[100], 200: PRODUCTS[200] };
  PRODUCTS[100] = [];
  PRODUCTS[200] = [];
  const gap = await tcgplayer.computeCoverage('English', { previous: coverage });
  assert.deepStrictEqual(gap.fallbackGroups, [200, 300], 'last week\'s fallback group is kept');
  assert.deepStrictEqual(gap.artFill, { 'tcgdex-en-sv01-002': 2 }, 'and the art it lent');
  assert.deepStrictEqual(gap.unknownGroups, [100, 200], 'both are named');
  const blind = await tcgplayer.computeCoverage('English');
  assert.deepStrictEqual([blind.fallbackGroups, blind.artFill], [[300], {}], 'with no last week, there is nothing to keep');
  // The sets whose TCGplayer-only cards can be vouched for today leave them out,
  // so the weekly build keeps their published rows (build.mjs).
  assert.deepStrictEqual([...await tcgplayer.knownSetIds('English')].sort(), ['tcgp-en-g300', 'tcgp-en-so']);
  Object.assign(PRODUCTS, held);
  assert.strictEqual((await tcgplayer.knownSetIds('English')).has('tcgp-en-wcd'), true);

  // --- an install's side ---
  const first = await tcgplayer.materialize('English', coverage);
  assert.deepStrictEqual(first, { cards: 5, art: 1 });

  const pikachu = await tcgplayer.getCardById('tcgplayer-21');
  assert.strictEqual(pikachu.name, 'Pikachu');
  assert.strictEqual(pikachu.set_id, 'tcgp-en-wcd', "set ids carry the group's abbreviation");
  assert.strictEqual(pikachu.number, '1');
  assert.strictEqual(pikachu.rarity, 'Promo');
  assert.deepStrictEqual([pikachu.supertype, pikachu.types, pikachu.subtypes], ['Pokémon', ['Lightning'], ['Basic']]);
  const kind = (type, stage) => { const k = tcgplayer.kindOf({ type, stage }); return [k.supertype, k.types.join(), k.subtypes.join()]; };
  assert.deepStrictEqual(kind('Trainer - Item'), ['Trainer', '', 'Item']);
  assert.deepStrictEqual(kind('Trainer - Pokemon Tool'), ['Trainer', '', 'Pokémon Tool']);
  assert.deepStrictEqual(kind('Basic Fire Energy'), ['Energy', '', 'Basic']);
  assert.deepStrictEqual(kind('Darkness Metal', 'Stage 1'), ['Pokémon', 'Darkness,Metal', 'Stage 1']);
  assert.deepStrictEqual(kind(undefined, 'Pokémon'), ['Pokémon', '', '']);
  assert.deepStrictEqual(kind(), ['', '', ''], 'nothing said, nothing claimed');
  assert.strictEqual(pikachu.language, 'English');
  assert.strictEqual(pikachu.image_url, 'https://tcgplayer-cdn.tcgplayer.com/product/21_200w.jpg');
  const row21 = await db.get(`SELECT * FROM card_cache WHERE id = 'tcgplayer-21'`);
  assert.strictEqual(row21.price_holofoil, 3.5);
  assert.strictEqual(row21.price_1st_edition, 9, '1st Edition has a column of its own');
  assert.strictEqual(row21.price_normal, 1.25);
  assert.strictEqual(row21.price_trend, 3.5, 'holofoil first, the rule tcgcsvApi.priceSet uses for every other Pokémon card');
  const row22 = await db.get(`SELECT * FROM card_cache WHERE id = 'tcgplayer-22'`);
  assert.strictEqual(row22.image_url, '', 'no TCGplayer picture: no image, not a url that answers 403');
  assert.strictEqual(row22.price_normal, 0.25, 'the mid price when there is no market price');
  const energy = await db.get(`SELECT set_id FROM card_cache WHERE id = 'tcgplayer-31'`);
  assert.strictEqual(energy.set_id, 'tcgp-en-g300', 'a group with no abbreviation is named by its id');
  assert.strictEqual(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-3'`), undefined, 'sealed product is not a card');

  const set = await db.get(`SELECT * FROM sets WHERE id = 'tcgp-en-wcd'`);
  assert.strictEqual(set.name, 'World Championship Decks');
  assert.strictEqual(set.series, 'TCGplayer');
  assert.strictEqual(set.ptcgo_code, 'WCD');
  assert.strictEqual(set.game, 'pokemon');

  const art = await db.get(`SELECT image_url FROM card_cache WHERE id = 'tcgdex-en-sv01-002'`);
  assert.strictEqual(art.image_url, 'https://tcgplayer-cdn.tcgplayer.com/product/2_200w.jpg');
  const kept = await db.get(`SELECT image_url FROM card_cache WHERE id = 'tcgdex-en-sv01-001'`);
  assert.match(kept.image_url, /assets\.tcgdex\.net/, "TCGdex's own art is never replaced");

  // Nothing changed: one comparison, no writes.
  assert.deepStrictEqual(await tcgplayer.materialize('English', coverage), { unchanged: true });
  // Cards of sets the build never saw (every card artless, so none cached there,
  // and no artFill for them) are given art from the rows this install holds, on
  // days nothing else changed too.
  GROUPS[3].push({ groupId: 600, name: 'Shining Fates: Shiny Vault', abbreviation: 'SHFSV' },
    { groupId: 700, name: 'Celebrations: Classic Collection', abbreviation: 'CCC' });
  PRODUCTS[600] = [
    { productId: 61, name: 'Corviknight', number: 'SV102/SV122' },
    { productId: 62, name: 'Ditto - SV103', number: 'SV103/SV122' },
    { productId: 63, name: 'Ditto - SV103 [Staff]', number: 'SV103/SV122' },
    { productId: 64, name: 'Eevee', number: 'SV104/SV122' },
    { productId: 65, name: 'Eevee', number: 'SV104/SV122' },
    { productId: 66, name: 'Snorlax', number: 'SV105/SV122', imageUrl: null },
    { productId: 67, name: 'Mew', number: 'SV106/SV122' },
  ];
  PRODUCTS[700] = [
    { productId: 71, name: 'Blastoise', number: '2/102' },
    { productId: 72, name: 'Umbreon Star', number: '17/17' },
  ];
  const bare = (setId, setName, number, name) => ({
    id: `tcgdex-en-${setId}-${number}`, name, set_id: setId, set_name: setName, number,
    image_url: '', language: 'English', supertype: 'Pokémon',
  });
  const vault = (number, name) => bare('swsh4.5sv', 'Shining Fates Shiny Vault', number, name);
  const classic = (number, name) => bare('cel25cc', 'Celebrations Classic Collection', number, name);
  const artless = [
    vault('SV102', 'Corvisquire'), vault('SV103', 'Ditto'), vault('SV104', 'Eevee'), vault('SV105', 'Snorlax'),
    vault('SV999', 'Mew'), classic('CC001', 'Blastoise'), classic('CC015', 'Umbreon \u2606'),
  ];
  await cacheNormalizedCards(artless, 'pokemon');
  const imageOf = async (id) => (await db.get(`SELECT image_url FROM card_cache WHERE id = ?`, [id])).image_url;
  const picture = (productId) => `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_200w.jpg`;
  assert.deepStrictEqual(await tcgplayer.materialize('English', coverage), { unchanged: true, art: 4 });
  assert.strictEqual(await imageOf('tcgdex-en-swsh4.5sv-SV102'), picture(61), 'by number');
  assert.strictEqual(await imageOf('tcgdex-en-swsh4.5sv-SV103'), picture(62), 'a shared number: the one with the name');
  assert.strictEqual(await imageOf('tcgdex-en-swsh4.5sv-SV104'), '', 'a shared number and name: neither');
  assert.strictEqual(await imageOf('tcgdex-en-swsh4.5sv-SV105'), '', 'TCGplayer has no picture');
  assert.strictEqual(await imageOf('tcgdex-en-swsh4.5sv-SV999'), '', 'numbered alike, so a missing number is not matched by name');
  assert.strictEqual(await imageOf('tcgdex-en-cel25cc-CC001'), picture(71), 'numbered differently: by name');
  assert.strictEqual(await imageOf('tcgdex-en-cel25cc-CC015'), picture(72));
  assert.match(await imageOf('tcgdex-en-sv01-001'), /assets\.tcgdex\.net/, 'never overwritten');

  // TCGdex sends the card again, still without art: the borrowed picture stays.
  await cacheNormalizedCards(artless, 'pokemon');
  assert.strictEqual(await imageOf('tcgdex-en-swsh4.5sv-SV102'), picture(61));
  // Art TCGdex does send replaces it.
  await cacheNormalizedCards([{ ...artless[0], image_url: 'https://assets.tcgdex.net/x/low.webp' }], 'pokemon');
  assert.strictEqual(await imageOf('tcgdex-en-swsh4.5sv-SV102'), 'https://assets.tcgdex.net/x/low.webp');

  // A card just added gets its art without waiting for the next pass.
  await db.run(`UPDATE card_cache SET image_url = '' WHERE id = 'tcgdex-en-cel25cc-CC001'`);
  await require('../src/utils/cardApi').hydrate('tcgdex-en-cel25cc-CC001');
  assert.strictEqual(await imageOf('tcgdex-en-cel25cc-CC001'), picture(71));
  await db.run(`DELETE FROM card_cache WHERE set_id IN ('swsh4.5sv', 'cel25cc')`);
  GROUPS[3] = GROUPS[3].filter(g => g.groupId < 600);

  // A new TCGCSV day with the same data rewrites nothing...
  version = 'v2';
  assert.deepStrictEqual(await tcgplayer.materialize('English', coverage), { cards: 0, art: 0 });
  // ...and one where a group's prices moved rewrites that group only.
  version = 'v3';
  PRICES = { ...PRICES, 200: PRICES[200].map(p => (p.productId === 22 ? { ...p, midPrice: 0.5 } : p)) };
  assert.deepStrictEqual(await tcgplayer.materialize('English', coverage), { cards: 2, art: 0 });
  assert.strictEqual((await db.get(`SELECT price_normal FROM card_cache WHERE id = 'tcgplayer-22'`)).price_normal, 0.5);
  // A day with no product list for a listed group: nothing of it is touched — not
  // its cards, not its set's size — and the next day rewrites it only if it changed.
  version = 'v3-gap';
  PRODUCTS[200] = [];
  assert.deepStrictEqual(await tcgplayer.materialize('English', coverage), { cards: 0, art: 0 });
  assert.strictEqual((await db.get(`SELECT price_normal FROM card_cache WHERE id = 'tcgplayer-22'`)).price_normal, 0.5);
  assert.strictEqual((await db.get(`SELECT total FROM sets WHERE id = 'tcgp-en-wcd'`)).total, 2, 'its set is not emptied');
  PRODUCTS[200] = held[200];
  version = 'v3-back';
  assert.deepStrictEqual(await tcgplayer.materialize('English', coverage), { cards: 0, art: 0 }, 'back unchanged: nothing rewritten');

  // The card lookups every caller goes through.
  const viaCardApi = await require('../src/utils/cardApi').getCardById('tcgplayer-31', { game: 'pokemon' });
  assert.strictEqual(viaCardApi && viaCardApi.name, 'Energy');
  assert.strictEqual(await tcgplayer.getCardById('tcgdex-en-sv01-001'), null, 'only its own ids');
  assert.deepStrictEqual(await tcgplayer.fallbackSets('English'), [], 'English sets live in the sets table');
  assert.deepStrictEqual(await tcgplayer.activeLanguages(), ['English']);

  // ensure() on an install: the published coverage, downloaded and kept.
  published = coverage;
  await tcgplayer.ensure('English');
  const stored = await db.get(`SELECT product_hashes FROM tcgcsv_catalogues WHERE game = 'pokemon-fallback-en-coverage'`);
  assert.deepStrictEqual(JSON.parse(stored.product_hashes).fallbackGroups, [200, 300], 'the last good coverage survives a restart');
  assert.strictEqual(await tcgplayer.ensure('French'), null);

  // The daily TCGCSV price sweep leaves these sets to pokemonTcgplayer.refresh,
  // which prices them from the same data: priced twice, each card would take two
  // history points a day.
  assert.deepStrictEqual((await tcgcsv.setsToPrice('all')).map(r => r.set_id), ['sv01']);

  // A search never syncs TCGCSV: with no TCGCSV data yet, ensure() does nothing —
  // not even download the coverage.
  version = null;
  const asked = versionAsks, fetched = coverageFetches;
  assert.strictEqual(await tcgplayer.ensure('Japanese'), null);
  assert.ok(versionAsks > asked, 'it looked for TCGCSV data');
  assert.strictEqual(coverageFetches, fetched, 'and, finding none, did not download the coverage');
  version = 'v3';

  // A scan can match a TCGplayer-only card this install has not written yet. The
  // lookup answers at once, without it, and the rows are written in the background
  // (here: held at the coverage download, so a lookup that waited would time out).
  let letGo;
  coverageGate = new Promise((resolve) => { letGo = resolve; });
  assert.strictEqual(await within(tcgplayer.getCardById('tcgplayer-999'), 2000), null, 'answered without waiting');
  const background = tcgplayer.ensure('Japanese');
  letGo();
  coverageGate = null;
  await background;
  assert.strictEqual(coverageFetches, fetched + 1, 'the lookup started the background write');

  // The coverage stops listing a group (TCGdex serves the set now): its cards go,
  // with what only described them, except a card something refers to — a
  // collection, or a table added after this code was written — which stays as it
  // was, and so does its set.
  await db.run(`INSERT INTO collection (card_id) VALUES ('tcgplayer-31')`);
  await db.run(`CREATE TABLE "a later feature" (id INTEGER PRIMARY KEY, card_id TEXT)`);
  await db.run(`INSERT INTO "a later feature" (card_id) VALUES ('tcgplayer-33')`);
  await db.run(`INSERT INTO price_history (card_id, price) VALUES ('tcgplayer-32', 1)`);
  await db.run(
    `INSERT INTO set_listings (game, language, set_id, source, card_ids) VALUES ('pokemon', 'English', 'tcgp-en-g300', 'tcgplayer', ?)`,
    [JSON.stringify(['tcgplayer-31', 'tcgplayer-32'])]
  );
  assert.deepStrictEqual(await tcgplayer.materialize('English', { ...coverage, fallbackGroups: [200] }), { cards: 0, art: 0 });
  assert.ok(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-31'`), 'a card a collection holds stays');
  assert.ok(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-33'`), 'so does one a newer table refers to');
  assert.strictEqual(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-32'`), undefined, 'the rest of the group goes');
  assert.strictEqual(await db.get(`SELECT card_id FROM price_history WHERE card_id = 'tcgplayer-32'`), undefined, 'with its price history');
  assert.strictEqual(await db.get(`SELECT set_id FROM set_listings WHERE set_id = 'tcgp-en-g300'`), undefined, "and the set's listing, which named it");
  assert.ok(await db.get(`SELECT id FROM sets WHERE id = 'tcgp-en-g300'`), 'the set stays while a card in it is held');
  assert.ok(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-21'`), 'a group still listed is untouched');

  // The cards kept are still priced from TCGplayer: the listed groups no longer
  // include theirs, and the TCGCSV sweep leaves tcgp- sets alone (above), so
  // nothing else would. By product id, from the group they came from, on each new
  // TCGCSV day.
  const priceOf = (id) => db.get(
    `SELECT price_trend, price_normal, price_holofoil, price_1st_edition, price_source FROM card_cache WHERE id = ?`, [id]
  );
  version = 'v4';
  PRICES = {
    ...PRICES,
    300: [
      { productId: 31, subTypeName: 'Normal', marketPrice: 2.5, midPrice: 3 },
      { productId: 32, subTypeName: 'Normal', marketPrice: 4, midPrice: 4 },
      { productId: 33, subTypeName: 'Holofoil', marketPrice: 7, midPrice: 8 },
      { productId: 33, subTypeName: '1st Edition Holofoil', marketPrice: 20, midPrice: 21 },
    ],
  };
  assert.deepStrictEqual(await tcgplayer.materialize('English', { ...coverage, fallbackGroups: [200] }), { cards: 0, art: 0 });
  assert.deepStrictEqual({ ...await priceOf('tcgplayer-31') },
    { price_trend: 2.5, price_normal: 2.5, price_holofoil: null, price_1st_edition: null, price_source: 'tcgcsv' },
    'a held card of a dropped group takes the new day\'s price');
  assert.deepStrictEqual({ ...await priceOf('tcgplayer-33') },
    { price_trend: 7, price_normal: null, price_holofoil: 7, price_1st_edition: 20, price_source: 'tcgcsv' },
    'every finish, the holofoil first, as a listed group is priced');
  assert.strictEqual(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-32'`), undefined,
    'pricing brings back no card that went');
  // A day with no price data for the group says nothing about the card: its last
  // prices stand.
  version = 'v5';
  PRICES = { ...PRICES, 300: [] };
  await tcgplayer.materialize('English', { ...coverage, fallbackGroups: [200] });
  assert.strictEqual((await priceOf('tcgplayer-31')).price_trend, 2.5, 'kept through a day without data');
  // The next day with data moves it again.
  version = 'v6';
  PRICES = { ...PRICES, 300: [{ productId: 31, subTypeName: 'Normal', marketPrice: 2.75, midPrice: 3 }] };
  await tcgplayer.materialize('English', { ...coverage, fallbackGroups: [200] });
  assert.strictEqual((await priceOf('tcgplayer-31')).price_trend, 2.75);
  assert.strictEqual((await priceOf('tcgplayer-33')).price_holofoil, null, 'a product with no quote that day has no price, as in a listed group');
  assert.strictEqual((await priceOf('tcgplayer-33')).price_1st_edition, 20, '1st Edition is only ever written when quoted, as materialize does');
  // A group nothing holds goes whole, set and all.
  assert.deepStrictEqual(await tcgplayer.materialize('English', { ...coverage, fallbackGroups: [] }), { cards: 0, art: 0 });
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM card_cache WHERE set_id = 'tcgp-en-wcd'`)).n, 0);
  assert.strictEqual(await db.get(`SELECT id FROM sets WHERE id = 'tcgp-en-wcd'`), undefined, 'and its set');
  assert.ok(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-31'`), 'the held card from before is still there');

  // A group TCGplayer deletes outright: today's group list cannot say which set it
  // went in as, so the set recorded when it was written is used.
  GROUPS[3].push({ groupId: 500, name: 'Gone Tomorrow', abbreviation: 'GT' });
  PRODUCTS[500] = [{ productId: 51, name: 'Ditto', number: '1' }];
  assert.deepStrictEqual(await tcgplayer.materialize('English', { ...coverage, fallbackGroups: [500] }), { cards: 1, art: 0 });
  assert.strictEqual((await db.get(`SELECT set_id FROM card_cache WHERE id = 'tcgplayer-51'`)).set_id, 'tcgp-en-gt');
  GROUPS[3] = GROUPS[3].filter(g => g.groupId !== 500);
  delete PRODUCTS[500];
  assert.deepStrictEqual(await tcgplayer.materialize('English', { ...coverage, fallbackGroups: [] }), { cards: 0, art: 0 });
  assert.strictEqual(await db.get(`SELECT id FROM card_cache WHERE id = 'tcgplayer-51'`), undefined, 'its cards go all the same');
  assert.strictEqual(await db.get(`SELECT id FROM sets WHERE id = 'tcgp-en-gt'`), undefined, 'and its set');

  // Ids and set ids.
  assert.strictEqual(tcgplayer.isFallbackId('tcgplayer-5'), true);
  assert.strictEqual(tcgplayer.isFallbackId('tcgdex-en-sv01-001'), false);
  assert.strictEqual(tcgplayer.productIdOf('tcgplayer-123'), 123);
  assert.strictEqual(tcgplayer.productIdOf('tcgplayer-x'), null);
  assert.strictEqual(tcgplayer.setIdFor('ja', 'sv2a'), 'tcgp-ja-sv2a');
}

main().then(() => {
  console.log('pokemontcgplayer.test.js: all assertions passed');
}).catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(async () => {
  try { await new Promise(ok => db.dbConnection.close(ok)); } catch { /* already closed */ }
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* not present */ }
  }
});
