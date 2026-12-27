// Marvel Champions from MarvelCDB (marvelcdbApi.js): what becomes of its rows, how they
// are cached and kept up to date, and what the rest of the app reads from them.
//
// Offline: MarvelCDB is an axios adapter answering from fixtures/champions, and anything
// else the code asks for fails the test. What is pinned is what goes wrong quietly: a card
// counted once for each of its sides (or four cards counted as one), a product that adds
// the wrong number of copies, a refresh that downloads 8 MB for nothing.
//
// Run: `node test/champions.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-champions-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';
process.env.MARVELCDB_BASE_URL = 'https://marvelcdb.example.test';
process.env.MARVELCDB_GAP_MS = '0';

const ROWS = require('./fixtures/champions/cards.json');
const PACKS = require('./fixtures/champions/packs.json');
const db = require('../src/db');
const api = require('../src/marvelcdbApi');
const cardApi = require('../src/utils/cardApi');
const games = require('../src/utils/games');
const setListing = require('../src/setListing');

// --- the stand-in for MarvelCDB
const asked = [];
let rows = ROWS;
let changed = 'Mon, 16 Nov 2026 13:43:03 GMT';
let down = false;
api.client.defaults.adapter = async (config) => {
  const since = config.headers['If-Modified-Since'];
  asked.push(config.url.replace('/api/public/', '') + (since ? ' if changed' : ''));
  if (down) throw Object.assign(new Error('connect ECONNREFUSED'), { config });
  const answer = (status, data) => ({ status, data, statusText: '', headers: { 'last-modified': changed }, config });
  if (config.url === '/api/public/packs/') return answer(200, PACKS);
  if (config.url !== '/api/public/cards/?encounter=1') throw new Error(`unexpected request: ${config.url}`);
  return since === changed ? answer(304, '') : answer(200, rows);
};
const sent = () => asked.splice(0);

const card = (code) => `champions-${code}`;
const stored = async (code) => {
  const row = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [card(code)]);
  return row && { ...row, attributes: JSON.parse(row.attributes || 'null') };
};

function normalizing() {
  const cards = api.normalizeCatalogue(ROWS);
  const by = new Map(cards.map(c => [c.id.slice('champions-'.length), c]));
  assert.strictEqual(by.size, cards.length, 'every id is unique');
  assert.deepStrictEqual([...by.keys()].sort(), [
    '01001', '01002', '01004', '01005', '01043a', '01043b', '01043c', '01043d', '01066', '01088', '01093', '01094', '01095', '01096', '01097', '01107',
    '02001', '02004', '03001', '03002', '03012', '04031', '04032', '04058', '04098', '31001', '31002', '45104', '45105', '45184',
  ], 'one card for each piece of cardboard, and the one entered twice only once');
  for (const c of cards) assert.strictEqual(games.gameOfId(c.id), 'champions');

  // Both sides of a card are one card; cards that share a number are not.
  const spider = by.get('01001');
  assert.strictEqual(spider.name, 'Spider-Man (Peter Parker)');
  assert.strictEqual(spider.supertype, 'Hero');
  assert.deepStrictEqual(spider.subtypes, ['Avenger', 'Genius']);
  assert.strictEqual(spider.image_url, 'https://marvelcdb.com/bundles/cards/01001a.png');
  assert.strictEqual(spider.image_url_back, 'https://marvelcdb.com/bundles/cards/01001b.png');
  assert.strictEqual(spider.card_text, [
    'Spider-Man', 'THW 1 · ATK 2 · DEF 3 · Hand size 5 · HP 10', 'Interrupt: When the villain attacks, draw 1 card.', '',
    'Peter Parker', 'REC 3 · Hand size 6 · HP 10', 'Scientist — Resource: Generate a mental resource.',
  ].join('\n'), 'each side with its numbers and its text');
  assert.strictEqual(by.get('31002').name, 'Peni Parker (SP//dr)', 'also where MarvelCDB hides both sides');
  assert.ok(by.get('31002').attributes.permanent);
  assert.deepStrictEqual(['a', 'b', 'c', 'd'].map(x => [by.get(`01043${x}`).number, by.get(`01043${x}`).attributes.quantity]),
    [['43a', 1], ['43b', 1], ['43c', 1], ['43d', 2]]);

  // Names that would be the same: stages of a villain, people behind a mask.
  assert.deepStrictEqual(['01094', '01095', '01096'].map(c => by.get(c).name), ['Rhino (I)', 'Rhino (II)', 'Rhino (III)']);
  assert.strictEqual(by.get('01002').name, 'Black Cat (Felicia Hardy)');
  assert.strictEqual(by.get('02001').name, 'Green Goblin (Norman Osborn) (I)');
  assert.strictEqual(by.get('45184').name, 'Apocalypse (I)');

  // A main scheme shows the side that lies on the table, wherever MarvelCDB has its picture.
  const breakIn = by.get('01097');
  assert.deepStrictEqual([breakIn.image_url, breakIn.image_url_back].map(u => u.split('/').pop()), ['01097.png', '01097b.png']);
  assert.deepStrictEqual([by.get('02004').image_url, by.get('02004').image_url_back].map(u => u.split('/').pop()), ['02004b.png', '02004a.png']);
  assert.strictEqual(breakIn.orientation, 'landscape');
  assert.match(breakIn.card_text, /^1A\n[^]*\n\n1B\n/, 'headed by the stage, for both sides have the same name');
  assert.strictEqual(by.get('01094').orientation, 'portrait');
  assert.match(by.get('45104').card_text, /^Heart of the Empire\n[^]*\n\nThe Towering Citadel\n/);
  assert.ok(!/^Apocalypse/m.test(by.get('45184').card_text), 'nothing tells its sides apart, so no heading');

  // The site's markup and symbols, in words.
  assert.strictEqual(by.get('01107').card_text, [
    'Starting threat 2 · Boost 2 · Icon hazard', 'When Revealed: Place 1 per player threat here.', 'The crisis icon counts.', '★ Boost: Draw 1 card.',
  ].join('\n'));
  assert.match(by.get('01094').card_text, /HP 14 per player/);
  assert.match(by.get('01088').card_text, /^Resource energy ×2/);
  assert.deepStrictEqual(api.traitsOf('Avenger. S.H.I.E.L.D. Spy.'), ['Avenger', 'S.H.I.E.L.D.', 'Spy']);

  // Printed again in a later product: a card of its own there, and the same card to a list
  // or a deck. MarvelCDB has no picture of it, so it borrows the first one's.
  const again = by.get('03012');
  assert.strictEqual(again.oracle_id, card('01066'));
  assert.strictEqual(by.get('01066').oracle_id, card('01066'));
  assert.strictEqual(again.set_id, 'champions-cap');
  assert.strictEqual(again.image_url, by.get('01066').image_url);

  assert.deepStrictEqual(by.get('01004').attributes, { quantity: 2, set: 'Spider-Man', set_code: 'spider_man', set_type: 'hero', set_number: 4, deck_limit: 2 });
  assert.strictEqual(spider.attributes.own_cards, 1 + 2 + 3, 'the hero cards of a Spider-Man deck');
  assert.strictEqual(spider.attributes.hand_size, 6, 'what Peter Parker starts with, one more than Spider-Man');
  assert.deepStrictEqual(by.get('04031').attributes.requirements, [{ aspects: 2 }]);
  assert.deepStrictEqual(by.get('01066').types, ['Leadership']);
  assert.deepStrictEqual(by.get('01088').types, ['Basic']);
  assert.ok(cards.every(c => c.rarity === null && c.price_trend === undefined), 'the game has no rarities and no prices');
}

async function caching() {
  assert.deepStrictEqual(sent(), [], 'nothing is fetched before somebody uses the game');
  await api.fetchAndCacheSets(true);
  assert.deepStrictEqual(sent(), [], 'nor by the daily job (utils/syncJobs.js)');

  await Promise.all([api.ensureCatalogue(), api.ensureCatalogue()]);
  assert.deepStrictEqual(sent(), ['cards/?encounter=1', 'packs/'], 'two at once share one fetch');
  await api.ensureCatalogue();
  assert.deepStrictEqual(sent(), [], 'then it is read from here');

  const spider = await stored('01001');
  assert.strictEqual(spider.game, 'champions');
  assert.strictEqual(spider.rarity, null, 'no rarity is not "Common"');
  assert.strictEqual(spider.price_trend, null);
  assert.strictEqual(spider.attributes.quantity, 1);
  const sets = await db.all(`SELECT id, name, series, total, release_date, ptcgo_code FROM sets WHERE game = 'champions' ORDER BY id`);
  assert.deepStrictEqual(sets.map(s => [s.id, s.series, s.total]), [
    ['champions-aoa', 'Scenario Pack', 3], ['champions-cap', 'Hero Pack', 3], ['champions-core', 'Core Set', 16],
    ['champions-gob', 'Scenario Pack', 2], ['champions-spdr', 'Hero Pack', 2], ['champions-trors', 'Campaign Expansion', 4],
  ]);
  assert.strictEqual(sets.find(s => s.id === 'champions-core').release_date, '2019-11-01');

  // The daily look: MarvelCDB says nothing changed, and sends nothing.
  await api.fetchAndCacheSets(true);
  assert.deepStrictEqual(sent(), ['cards/?encounter=1 if changed']);
  await api.fetchAndCacheSets(false);
  assert.deepStrictEqual(sent(), []);

  // A new card, a corrected one, and two that are gone: one somebody has, which stays as a
  // card no pack holds, and one nobody has.
  const { id: user } = await db.get(`SELECT id FROM users ORDER BY id LIMIT 1`);
  await db.run(`INSERT INTO collection (card_id, user_id, quantity, printing, game) VALUES (?, ?, 1, 'Normal', 'champions')`, [card('01005'), user]);
  await db.run(`UPDATE card_cache SET price_trend = 2.5 WHERE id = ?`, [card('01002')]);
  rows = ROWS.filter(r => !['01005', '01107'].includes(r.code)).map(r => (r.code === '01004' ? { ...r, name: 'Spider-Sense' } : r));
  rows.push({ ...ROWS.find(r => r.code === '01088'), code: '01089', position: 89, name: 'Genius' });
  changed = 'Tue, 17 Nov 2026 08:00:00 GMT';
  await api.fetchAndCacheSets(true);
  assert.deepStrictEqual(sent(), ['cards/?encounter=1 if changed', 'packs/']);
  assert.strictEqual((await stored('01004')).name, 'Spider-Sense');
  assert.ok(await stored('01089'));
  assert.strictEqual(await stored('01107'), undefined);
  assert.strictEqual((await stored('01005')).attributes, null, 'kept for the copy, but no pack has it');
  assert.strictEqual((await stored('01002')).price_trend, 2.5, 'a refresh writes no price');

  // An install that has cards of an older version of this module fetches them again.
  await db.run(`UPDATE app_settings SET marvelcdb_version = '0|' || ? WHERE id = 1`, [changed]);
  await api.ensureCatalogue();
  assert.deepStrictEqual(sent(), ['cards/?encounter=1', 'packs/']);

  // MarvelCDB down: what is here still answers.
  down = true;
  await api.fetchAndCacheSets(true);
  assert.strictEqual((await api.searchCards({ name: 'rhino' })).total, 3);
  down = false;
  sent();
}

async function reading() {
  assert.strictEqual(await cardApi.apiForGame('champions'), api);
  const names = async (query) => (await api.searchCards(query)).cards.map(c => c.name);
  assert.deepStrictEqual(await names({ name: 'rhino' }), ['Rhino (I)', 'Rhino (II)', 'Rhino (III)']);
  assert.deepStrictEqual(await names({ name: 'peter parker' }), ['Spider-Man (Peter Parker)']);
  assert.deepStrictEqual(await names({ number: '43', set: 'core' }), Array(4).fill('Wakanda Forever!'));
  assert.deepStrictEqual(await names({ set: 'Captain America' }), await names({ set: 'champions-cap' }));

  const listing = await setListing.getListing('champions', 'CAP', 'ja');
  assert.deepStrictEqual(listing.ids, [card('03001'), card('03002'), card('03012')]);
  assert.strictEqual(listing.set.name, 'Captain America');
  assert.strictEqual(listing.source, 'marvelcdb');
  assert.strictEqual(await setListing.getListing('champions', 'nothing', 'en'), null);
  assert.ok(setListing.listedFromCache('champions', 'champions-cap'));

  assert.strictEqual((await cardApi.getCardById(card('01094'))).name, 'Rhino (I)');
  sent();
  assert.strictEqual(await cardApi.getCardById(card('99999')), null);
  assert.strictEqual(await cardApi.getCardById('champions-<script>'), null);
  assert.deepStrictEqual(sent(), [], 'the cards were looked at just now, so an unknown id does not ask again');
}

(async () => {
  try {
    normalizing();
    await db.initDb();
    await caching();
    await reading();
    console.log('champions self-check passed');
  } finally {
    try { db.dbConnection.close(); } catch { /* already closed */ }
    await new Promise(resolve => db.dbConnection.close(() => resolve()));
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suffix, { force: true });
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
