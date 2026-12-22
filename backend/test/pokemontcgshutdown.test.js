// pokemontcg.io closes on 2027-03-01 (utils/pokemonProvider.POKEMONTCG_SUNSET).
// From then on nothing may ask it anything, an install still set to it switches to
// TCGdex once, the way an admin changing the setting would, and cards that keep its
// ids go on working. The days around the date are pinned through the provider's
// clock. Nothing here reaches the network: every provider client is a counter.
// Plain node + assert. Run: `node test/pokemontcgshutdown.test.js`
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-shutdown-'));
process.env.DB_PATH = path.join(ROOT, 'test.db');
process.env.CV_MODEL_DIR = path.join(ROOT, 'models');
process.env.CATALOG_RELEASE_URL = 'off';
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
process.env.POKEMON_TCG_API_KEY = 'test-key';
delete process.env.DEFAULT_ADMIN_PASSWORD;

const asked = [];   // every request any client tried to send
require('axios').defaults.adapter = async (config) => {
  asked.push(`${config.baseURL || ''}${config.url}`);
  throw new Error('a test tried to reach the network');
};

const express = require('express');
const db = require('../src/db');
const pokemonProvider = require('../src/utils/pokemonProvider');
const tcgApi = require('../src/tcgApi');
const tcgdexApi = require('../src/tcgdexApi');
const cardApi = require('../src/utils/cardApi');
const notify = require('../src/notify');
const migration = require('../src/pokemonMigration');
const { afterPokemontcgCloses, switchedAt } = require('../src/utils/pokemontcgShutdown');
const { generateSession } = require('../src/utils/authHelpers');
const { authenticateToken } = require('../src/middleware/auth');
tcgApi.tcgClient.defaults.adapter = require('axios').defaults.adapter;

// What the switch sets in motion, counted rather than downloaded.
let setWalks = 0;
let mapBuilds = 0;
tcgdexApi.fetchAndCacheSets = async () => { setWalks++; };
require('../src/tcgplayerCatalog').start = () => { mapBuilds++; };
const events = [];
notify.emit = (event) => events.push(event.type);

const at = (iso) => Date.parse(iso);
const DAY_BEFORE = at('2027-02-28T23:59:59Z');
const THE_MOMENT = at('2027-03-01T00:00:00Z');
const APRIL = at('2027-04-15T12:00:00Z');
const setTime = (ms) => { pokemonProvider.clock.now = () => ms; };

const stored = async () => (await db.get(`SELECT pokemon_provider AS p FROM app_settings WHERE id = 1`)).p;
const settle = () => new Promise(r => setTimeout(r, 100));

async function reset(provider) {
  for (const t of ['collection', 'deck_cards', 'decks', 'tcgplayer_product', 'card_cache', 'sets', 'tcgcsv_cache']) await db.run(`DELETE FROM ${t}`);
  await db.run(`DELETE FROM job_runs`);
  await db.run(`UPDATE app_settings SET pokemon_provider = ?, tcgcsv_data_version = NULL WHERE id = 1`, [provider]);
  setWalks = 0; mapBuilds = 0; events.length = 0; asked.length = 0;
}

async function card(id, { set = 'sv1', setName = 'Scarlet & Violet', number = '1', name = 'Sprigatito', image, source = 'pokemontcg' } = {}) {
  await db.run(
    `INSERT INTO card_cache (id, name, set_id, set_name, number, game, language, image_url, price_trend, price_source, last_updated)
     VALUES (?, ?, ?, ?, ?, 'pokemon', 'English', ?, 2.5, ?, '2020-01-01 00:00:00')`,
    [id, name, set, setName, number, image === undefined ? `https://images.pokemontcg.io/${set}/${number}.png` : image, source]
  );
}
const own = (userId, id) => db.run(`INSERT INTO collection (user_id, card_id, quantity) VALUES (?, ?, 1)`, [userId, id]);
const userRows = () => db.all(`SELECT id, user_id, card_id, quantity FROM collection ORDER BY id`);

// The TCGCSV data an install already holds: what prices and pictures old cards
// once pokemontcg.io is gone. No request: it is read from the cache.
async function seedTcgcsv() {
  await db.run(`UPDATE app_settings SET tcgcsv_data_version = 'v1' WHERE id = 1`);
  const files = {
    '/tcgplayer/3/groups': [{ groupId: 22873, name: 'SV01: Scarlet & Violet Base Set', abbreviation: 'SVI' }],
    '/tcgplayer/85/groups': [], '/tcgplayer/1/groups': [], '/tcgplayer/71/groups': [],
    '/tcgplayer/3/22873/products': [{ productId: 501, name: 'Sprigatito', number: '001/198' }],
    '/tcgplayer/3/22873/prices': [{ productId: 501, subTypeName: 'Normal', marketPrice: 4.2 }],
  };
  for (const [p, results] of Object.entries(files)) {
    await db.run(`INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, 'v1', ?)`, [p, JSON.stringify(results)]);
  }
}

async function testTheDays() {
  const { decide, TCGDEX, POKEMONTCG, POKEMONTCGAPI } = pokemonProvider;
  assert.strictEqual(decide(POKEMONTCG, 'en', DAY_BEFORE), POKEMONTCG);
  for (const t of [THE_MOMENT, APRIL]) assert.strictEqual(decide(POKEMONTCG, 'en', t), TCGDEX);
  assert.strictEqual(decide(POKEMONTCGAPI, 'en', APRIL), POKEMONTCGAPI, 'pokemontcgapi.com is another service');
  await reset('pokemontcg');
  assert.strictEqual(await pokemonProvider.configured(DAY_BEFORE), POKEMONTCG);
  assert.strictEqual(await pokemonProvider.configured(THE_MOMENT), TCGDEX, 'whatever is stored');
  assert.strictEqual(await pokemonProvider.providerFor('en', APRIL), TCGDEX);

  assert.deepStrictEqual(await afterPokemontcgCloses(DAY_BEFORE), { switched: false, pictures: 0 });
  assert.strictEqual(await stored(), 'pokemontcg', 'nothing changes before the date');
  assert.strictEqual(await switchedAt(), null);
}

// Off on the day, started in April, with thousands of old-numbered cards.
async function testOffOnTheDay(userId) {
  await reset('pokemontcg');
  await db.run('BEGIN');
  for (let n = 2; n <= 3001; n++) { await card(`sv1-${n}`, { number: String(n), name: `Card ${n}` }); await own(userId, `sv1-${n}`); }
  await db.run('COMMIT');
  await card('sv1-1'); await own(userId, 'sv1-1');
  await seedTcgcsv();
  const before = await userRows();

  setTime(APRIL);
  const first = await afterPokemontcgCloses();
  await settle();
  assert.strictEqual(first.switched, true);
  assert.strictEqual(await stored(), 'tcgdex');
  assert.strictEqual(await switchedAt(), '2027-04-15T12:00:00.000Z');
  assert.deepStrictEqual([setWalks, mapBuilds], [1, 1], 'the same follow-up as Settings');
  assert.deepStrictEqual(events, ['pokemontcg_closed'], 'admins are told');
  assert.deepStrictEqual(await userRows(), before, 'nothing owned is renumbered');

  // The card TCGCSV can place takes TCGplayer's picture; the others keep theirs.
  assert.strictEqual(first.pictures, 1);
  assert.match((await db.get(`SELECT image_url AS u FROM card_cache WHERE id = 'sv1-1'`)).u, /tcgplayer.*501/);
  assert.match((await db.get(`SELECT image_url AS u FROM card_cache WHERE id = 'sv1-2'`)).u, /images\.pokemontcg\.io/);

  // And its price keeps moving, from TCGCSV.
  await require('../src/tcgcsvApi').updateCollectionPrices(true);
  const priced = await db.get(`SELECT price_trend, price_source FROM card_cache WHERE id = 'sv1-1'`);
  assert.deepStrictEqual(priced, { price_trend: 4.2, price_source: 'tcgcsv' });
  const status = await migration.status();
  assert.deepStrictEqual([status.closed, status.days_left, status.pending.ids, status.pending.unpriced], [true, 0, 3001, 3000]);
  assert.strictEqual(status.switched_at, '2027-04-15T12:00:00.000Z');

  // Once.
  const again = await afterPokemontcgCloses(APRIL + 3600000);
  await settle();
  assert.strictEqual(again.switched, false);
  assert.deepStrictEqual([setWalks, events.length], [1, 1]);
  assert.strictEqual(await switchedAt(), '2027-04-15T12:00:00.000Z');
  assert.deepStrictEqual(asked, []);

  // Pictures are looked for again only once there is newer data to find them in,
  // and failing to look stops nothing that runs after this.
  const pictures = require('../src/pokemonTcgplayer');
  const { replacePokemontcgArt } = pictures;
  let looked = 0;
  pictures.replacePokemontcgArt = async () => { looked++; throw new Error('unreadable data'); };
  const { warn } = console;
  console.warn = () => {};
  try {
    await afterPokemontcgCloses();
    assert.strictEqual(looked, 0, 'the same data is not searched twice');
    await db.run(`UPDATE app_settings SET tcgcsv_data_version = 'v2' WHERE id = 1`);
    assert.deepStrictEqual(await afterPokemontcgCloses(), { switched: false, pictures: 0 }, 'a failure is not passed on');
    pictures.replacePokemontcgArt = async () => { looked++; return 7; };
    assert.strictEqual((await afterPokemontcgCloses()).pictures, 7, 'and it is tried again');
    assert.strictEqual(looked, 2);
  } finally {
    console.warn = warn;
    pictures.replacePokemontcgArt = replacePokemontcgArt;
  }
}

// Every way a card lookup, a sweep or a search reaches tcgApi, after the date.
async function testNothingIsAsked(userId) {
  await reset('pokemontcg');
  await card('sv1-1'); await own(userId, 'sv1-1');
  setTime(THE_MOMENT);
  assert.strictEqual((await cardApi.getCardById('sv1-1')).name, 'Sprigatito', 'an old card opens from the cache, however stale');
  assert.strictEqual(await cardApi.getCardById('sv1-999'), null, 'one never cached is not found');
  await tcgApi.updateCollectionPrices(true);
  await tcgApi.fetchAndCacheSets(true);
  assert.deepStrictEqual(await tcgApi.getCardsBySet('base1'), []);
  await tcgApi.searchCards({ name: 'Sprigatito' });
  await assert.rejects(tcgApi.searchCards({ name: 'Nothing Cached', scope: 'internet' }), { message: 'UPSTREAM_UNAVAILABLE' });
  // The backstop, for a caller that goes to the client itself (set lists, set pages).
  await assert.rejects(tcgApi.tcgClient.get('/sets'), { code: 'ERR_CANCELED' });
  await assert.rejects(require('../src/cardSets').cacheSetCards('pokemon', 'sv1', 'en'));
  await settle();
  assert.deepStrictEqual(asked.filter(u => u.includes('pokemontcg.io')), []);
}

async function testOtherInstalls(userId) {
  // No English cards: switches all the same, renumbers and pictures nothing.
  await reset('pokemontcg');
  setTime(THE_MOMENT);
  assert.deepStrictEqual(await afterPokemontcgCloses(), { switched: true, pictures: 0 });
  assert.strictEqual(await stored(), 'tcgdex');

  // Already moved, renumbered or not, or on pokemontcgapi.com: nothing happens.
  for (const provider of ['tcgdex', 'pokemontcgapi']) {
    await reset(provider);
    await card('tcgdex-en-sv01-001', { set: 'sv01', image: 'https://assets.tcgdex.net/x.png', source: 'tcgdex' });
    await own(userId, 'tcgdex-en-sv01-001');
    assert.deepStrictEqual(await afterPokemontcgCloses(), { switched: false, pictures: 0 });
    await settle();
    assert.deepStrictEqual([await stored(), await switchedAt(), setWalks, events.length], [provider, null, 0, 0]);
    assert.strictEqual((await migration.status()).pending.ids, 0);
  }
}

// An import file that names cards by pokemontcg.io ids the install never cached is
// still matched, by set and number, on TCGdex.
async function testImport() {
  await reset('tcgdex');
  setTime(APRIL);
  const { listSets, searchCards } = tcgdexApi;
  tcgdexApi.listSets = async () => [{ id: 'sv01', name: 'Scarlet & Violet' }];
  tcgdexApi.searchCards = async ({ set, number }) => ({ cards: [{ id: `tcgdex-en-${set}-00${number}`, name: 'Sprigatito', number }] });
  const { resolveItems, importKey } = require('../src/utils/importPipeline');
  const item = { card_id: 'sv1-1', game: 'pokemon', set_id: 'sv1', set_name: 'Scarlet & Violet', collector_number: '1', name: 'Sprigatito' };
  const got = await resolveItems([item], { id: 1 });
  assert.deepStrictEqual(got.get(importKey(item)), { cardId: 'tcgdex-en-sv01-001' });
  Object.assign(tcgdexApi, { listSets, searchCards });
  assert.deepStrictEqual(asked, []);
}

// Settings and the members' notice, over the real router.
async function testRoutes(adminId, adminToken, memberId, memberToken) {
  await reset('pokemontcg');
  await card('sv1-1', { source: 'tcgcsv' }); await own(adminId, 'sv1-1');
  await card('sv1-2', { number: '2' }); await own(memberId, 'sv1-2');
  const app = express();
  app.use(express.json());
  app.use('/api', authenticateToken);
  app.use('/api/settings', require('../src/routes/settings'));
  const server = http.createServer(app);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const call = async (token, method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/settings${url}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  try {
    setTime(DAY_BEFORE);
    assert.strictEqual((await call(adminToken, 'GET', '')).body.pokemon_provider, 'pokemontcg');
    assert.deepStrictEqual((await call(memberToken, 'GET', '/pokemontcg-notice')).body, { closed: false, cards: 0, unpriced: 0 });

    setTime(THE_MOMENT);
    const settings = (await call(adminToken, 'GET', '')).body;
    assert.deepStrictEqual([settings.pokemon_provider, settings.pokemontcg_closed], ['tcgdex', true], 'even before the switch has run');
    assert.strictEqual((await call(adminToken, 'PUT', '', { pokemon_provider: 'pokemontcg' })).status, 400, 'it cannot be chosen any more');
    assert.deepStrictEqual((await call(memberToken, 'GET', '/pokemontcg-notice')).body, { closed: true, cards: 1, unpriced: 1 }, 'their own cards only');
    assert.deepStrictEqual((await call(adminToken, 'GET', '/pokemontcg-notice')).body, { closed: true, cards: 1, unpriced: 0 });
  } finally {
    server.closeAllConnections();
    await new Promise(ok => server.close(ok));
  }
}

async function main() {
  await db.initDb();
  const user = async (name, role) => (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', ?, ?)`,
    [name, role, crypto.randomBytes(16).toString('hex')]
  )).lastID;
  const adminId = await user('boss', 'admin');
  const memberId = await user('robin', 'member');

  await testTheDays();
  await testOffOnTheDay(adminId);
  await testNothingIsAsked(adminId);
  await testOtherInstalls(adminId);
  await testImport();
  await testRoutes(adminId, await generateSession(adminId), memberId, await generateSession(memberId));
  console.log('pokemontcgshutdown.test.js: all assertions passed');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(async () => {
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch { /* a temp folder */ }
});
