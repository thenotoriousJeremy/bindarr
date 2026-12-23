// What each of the eight price sweeps does, pinned: the requests it makes, in
// order and with the pauses between them, the rows it leaves in card_cache and
// price_history, whether its sweep is marked done, what it reports and what it
// logs. The sweeps share their steps (utils/priceSweeps), and this is what holds
// a change to those steps to the behaviour of every provider at once.
//
// The record is test/fixtures/pricesweeps.json. After an intended change, write it
// again with `UPDATE_SNAPSHOTS=1 node test/pricesweepsteps.test.js` and read the diff.
//
// Offline: every provider's HTTP adapter is stubbed. Run: `node test/pricesweepsteps.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-pricesweepsteps-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';
process.env.POKEMON_TCG_API_KEY = 'test-key';
process.env.POKEMON_PRICE_GAP_MS = '7';
process.env.POKEMONTCGAPI_KEY = 'offline-fixture';
process.env.TCGCSV_BASE_URL = 'https://tcgcsv.example.test';
delete process.env.BINDARR_DISABLE_TCGCSV_SYNC;

const db = require('../src/db');
const notify = require('../src/notify');
const tcgApi = require('../src/tcgApi');
const scryfallApi = require('../src/scryfallApi');
const lorcastApi = require('../src/lorcastApi');
const tcgdexApi = require('../src/tcgdexApi');
const pokemontcgapi = require('../src/pokemontcgapi');
const tcgcsvApi = require('../src/tcgcsvApi');
const riftboundPrices = require('../src/riftboundPrices');
const tcgcsvGameApi = require('../src/tcgcsvGameApi');
const { SWEEP_COLUMN } = require('../src/utils/priceHelpers');
// pokemontcg.io is still serving in this test, whatever today's date is.
require('../src/utils/pokemonProvider').clock.now = () => Date.parse('2026-12-01T00:00:00Z');

const FIXTURE = path.join(__dirname, 'fixtures', 'pricesweeps.json');
const VERSION = '2026-11-06T20:05:50+0000'; // the TCGCSV data version the cache holds
const real = { log: console.log, warn: console.warn, error: console.error };
let seen = null; // what the scenario in progress has done

notify.emit = (event) => { if (seen) seen.events.push({ type: event.type, source: event.source, error: event.error }); };
for (const level of ['log', 'warn', 'error']) {
  console[level] = (...args) => {
    // An Error printed whole is its message here: stacks name this checkout's files.
    if (seen) seen.lines.push(`${level}: ${args.map(a => (a instanceof Error ? a.message : String(a))).join(' ')}`);
  };
}
const realSetTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...rest) => {
  if (seen && ms === 7) seen.requests.push('pause');
  return realSetTimeout(fn, ms, ...rest);
};

// --- the providers, stubbed ---------------------------------------------------
let answer = () => undefined; // (who, url, config) -> body, or undefined for a 404
function stub(who, client) {
  client.defaults.adapter = async (config) => {
    const params = config.params ? ` ${JSON.stringify(config.params)}` : '';
    const body = config.data ? ` ${config.data}` : '';
    if (seen) seen.requests.push(`${who} ${String(config.method).toUpperCase()} ${config.url}${params}${body}`);
    const data = answer(who, config.url, config);
    if (data === undefined) {
      throw Object.assign(new Error('Request failed with status code 404'), { config, response: { status: 404, data: {}, headers: {} } });
    }
    return { data, status: 200, statusText: 'OK', headers: {}, config, request: {} };
  };
}
stub('pokemontcg.io', tcgApi.tcgClient);
stub('scryfall', scryfallApi.client);
stub('lorcast', lorcastApi.client);
stub('tcgdex', tcgdexApi.client);
stub('pokemontcgapi', pokemontcgapi.client);
stub('tcgcsv', tcgcsvApi.client);

// --- the database -------------------------------------------------------------
const TABLES = ['card_list_items', 'card_lists', 'deck_cards', 'decks', 'collection', 'price_history', 'card_cache',
  'sets', 'tcgcsv_cache', 'tcgcsv_catalogues', 'pokemontcgapi_cache'];
let ids = {};

async function reset() {
  await db.run(`PRAGMA foreign_keys = OFF`); // emptied in any order
  for (const table of TABLES) await db.run(`DELETE FROM ${table}`);
  await db.run(`PRAGMA foreign_keys = ON`);
  const clear = Object.values(SWEEP_COLUMN).map(c => `${c} = NULL`).join(', ');
  await db.run(`UPDATE app_settings SET ${clear}, pokemon_provider = 'pokemontcgapi', price_refresh_days = 1,
    tcgcsv_data_version = NULL,
    tcgcsv_last_checked_at = NULL, tcgcsv_pending_version = NULL WHERE id = 1`);
  const user = (await db.get(`SELECT id FROM users ORDER BY id LIMIT 1`)).id;
  ids = {
    user,
    deck: (await db.run(`INSERT INTO decks (user_id, name) VALUES (?, 'D')`, [user])).lastID,
    list: (await db.run(`INSERT INTO card_lists (user_id, name, kind) VALUES (?, 'W', 'wishlist')`, [user])).lastID,
  };
}

// where: 'collection', 'deck', 'wish' or 'none'. Ten days old unless `fresh`.
async function card(id, where, fields, { fresh = false } = {}) {
  const row = { id, name: `Name ${id}`, price_trend: 1, ...fields };
  const cols = Object.keys(row);
  await db.run(
    `INSERT INTO card_cache (${cols.join(', ')}, last_updated)
     VALUES (${cols.map(() => '?').join(', ')}, datetime('now', '${fresh ? '-1 minutes' : '-10 days'}'))`,
    cols.map(c => row[c])
  );
  if (where === 'collection') await db.run(`INSERT INTO collection (user_id, card_id, quantity, game) VALUES (?, ?, 1, ?)`, [ids.user, id, row.game]);
  if (where === 'deck') await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, ?, 1)`, [ids.deck, id]);
  if (where === 'wish') await db.run(`INSERT INTO card_list_items (list_id, card_id) VALUES (?, ?)`, [ids.list, id]);
}

async function cached(url, results) {
  await db.run(`UPDATE app_settings SET tcgcsv_data_version = ? WHERE id = 1`, [VERSION]);
  await db.run(`INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, ?, ?)`,
    [url, VERSION, JSON.stringify(results)]);
}

async function state() {
  const cards = await db.all(`SELECT id, name, price_trend, price_normal, price_holofoil, price_source, price_currency,
    CASE WHEN last_updated > datetime('now', '-1 day') THEN 'now' ELSE 'old' END AS updated
    FROM card_cache ORDER BY id`);
  const history = await db.all(`SELECT card_id, price, currency FROM price_history ORDER BY card_id, recorded_at`);
  const columns = await db.get(`SELECT ${Object.values(SWEEP_COLUMN).join(', ')} FROM app_settings WHERE id = 1`);
  return {
    cards: cards.map(c => Object.values(c).join(' | ')),
    history: history.map(h => Object.values(h).join(' | ')),
    swept: Object.keys(SWEEP_COLUMN).filter(k => columns[SWEEP_COLUMN[k]]),
  };
}

// --- one sweep, several ways ---------------------------------------------------
const record = {};
async function scenario(name, { seed, respond, sweep, gate, force = false, before }) {
  await reset();
  await seed();
  if (gate) await db.run(`UPDATE app_settings SET ${SWEEP_COLUMN[gate]} = CURRENT_TIMESTAMP WHERE id = 1`);
  if (before) await before();
  answer = respond || (() => undefined);
  seen = { requests: [], events: [], lines: [] };
  let result;
  try {
    result = await sweep(force);
  } catch (e) {
    result = { threw: e.message };
  }
  const done = seen;
  seen = null;
  // TCGdex looks English names up several at a time, in whichever order the
  // database answers: those requests and their lines are compared sorted.
  for (const [list, loose] of [[done.requests, /\/en\/cards\//], [done.lines, /tcgdex-en-.* lookup failed/]]) {
    const at = list.flatMap((l, i) => (loose.test(l) ? [i] : []));
    at.map(i => list[i]).sort().forEach((l, j) => { list[at[j]] = l; });
  }
  // A set's products and prices are read together: which of the two a miss names varies.
  done.lines = done.lines.map(l => l.replace(/(missing \/tcgplayer\/\d+\/\d+\/)(products|prices)/g, '$1data'));
  // The user agent names the release, which every release changes.
  done.lines = done.lines.map(l => l.replace(/Bindarr\/\d+\.\d+\.\d+/g, 'Bindarr/VERSION'));
  record[name] = { ...done, ...(result === undefined ? {} : { result }), ...await state() };
}

// Each provider: cards it should price and cards it must leave, then: every
// request answered, one of them failing, all failing, not yet due, and nothing owned.
async function each(name, gate, { seed, respond, someFail, sweep }) {
  await scenario(`${name}: priced`, { seed, respond, sweep });
  await scenario(`${name}: one fails`, { seed, respond: someFail, sweep });
  await scenario(`${name}: all fail`, { seed, sweep });
  await scenario(`${name}: not due`, { seed, respond, sweep, gate });
  await scenario(`${name}: not due, forced`, { seed, respond, sweep, gate, force: true });
  await scenario(`${name}: nothing owned`, { seed: async () => {}, respond, sweep });
}

const except = (bad, respond) => (who, url, config) => (url.includes(bad) ? undefined : respond(who, url, config));

async function main() {
  await db.initDb();

  const english = { game: 'pokemon', language: 'English', set_id: 'sv1', set_name: 'Scarlet & Violet' };
  const pokemon = (who, url) => {
    const id = url.split('/cards/')[1];
    return id && { data: { id, name: `Fetched ${id}`, number: id.split('-')[1], set: { id: 'sv1', name: 'Scarlet & Violet' }, tcgplayer: { prices: { normal: { market: 2 } } } } };
  };
  await each('pokemon', 'pokemon', {
    seed: async () => {
      await card('sv1-1', 'collection', { ...english, number: '1' });
      await card('sv1-2', 'deck', { ...english, number: '2' });
      await card('sv1-3', 'wish', { ...english, number: '3' });
      await card('sv1-4', 'none', { ...english, number: '4' });
      await card('sv1-5', 'collection', { ...english, number: '5' }, { fresh: true });
    },
    respond: pokemon,
    someFail: except('sv1-2', pokemon),
    sweep: (force) => tcgApi.updateCollectionPrices(force),
  });
  await scenario('pokemon: gives up', {
    seed: async () => { for (let i = 1; i <= 8; i++) await card(`sv1-${i}`, 'collection', { ...english, number: String(i) }); },
    sweep: () => tcgApi.updateCollectionPrices(),
  });
  await scenario('pokemon: all current', {
    seed: () => card('sv1-1', 'collection', { ...english, number: '1' }, { fresh: true }),
    sweep: () => tcgApi.updateCollectionPrices(),
  });

  const uuid = (n) => `00000000-0000-0000-0000-00000000000${n}`;
  const mtg = { game: 'mtg', language: 'English', set_id: 'mtg-abc' };
  const printing = (n, extra = {}) => ({ id: uuid(n), name: `Magic ${n}`, set: 'abc', collector_number: String(n), lang: 'en', prices: { usd: `${n}.50` }, ...extra });
  const scry = (who, url, config) => {
    if (url !== '/cards/collection') return undefined;
    const asked = JSON.parse(config.data).identifiers;
    return {
      data: asked.map((i) => {
        const n = Number(i.id ? i.id.slice(-1) : i.collector_number);
        return i.id ? printing(n) : printing(n, { id: uuid(8) });
      }).filter(c => c.collector_number !== '3'),
      not_found: asked.filter(i => i.id === uuid(3)),
    };
  };
  await each('mtg', 'mtg', {
    seed: async () => {
      await card(`mtg-${uuid(1)}`, 'collection', { ...mtg, number: '1' });
      await card(`mtg-${uuid(2)}`, 'deck', { ...mtg, number: '2' });
      await card(`mtg-${uuid(3)}`, 'wish', { ...mtg, number: '3' });
      await card(`mtg-${uuid(4)}`, 'none', { ...mtg, number: '4' });
    },
    respond: scry,
    // A localized printing Scryfall does not price: its English one is asked for.
    someFail: (who, url, config) => {
      const body = scry(who, url, config);
      if (body) body.data = body.data.map(c => (c.id === uuid(2) ? { ...c, lang: 'ja', prices: {} } : c));
      return body;
    },
    sweep: (force) => scryfallApi.updateCollectionPrices(force),
  });

  const lorcana = { game: 'lorcana', language: 'English', set_id: 'lorcana-1' };
  const lorcast = (who, url) => {
    const id = url.split('/cards/')[1];
    return id && { id, name: `Lorcana ${id}`, set: { code: '1' }, collector_number: id.slice(-1), prices: { usd: '3.25' } };
  };
  await each('lorcana', 'lorcana', {
    seed: async () => {
      await card('lorcana-crd_1', 'collection', { ...lorcana, number: '1' });
      await card('lorcana-crd_2', 'deck', { ...lorcana, number: '2' });
      await card('lorcana-crd_3', 'wish', { ...lorcana, number: '3' });
      await card('lorcana-crd_4', 'none', { ...lorcana, number: '4' });
    },
    respond: lorcast,
    someFail: except('crd_2', lorcast),
    sweep: (force) => lorcastApi.updateCollectionPrices(force),
  });
  await scenario('lorcana: gives up', {
    seed: async () => { for (let i = 1; i <= 8; i++) await card(`lorcana-crd_${i}`, 'collection', { ...lorcana, number: String(i) }); },
    sweep: () => lorcastApi.updateCollectionPrices(),
  });

  const ja = { game: 'pokemon', language: 'Japanese', set_id: 'tcgdex-ja-sv2a' };
  const tcgdex = (who, url) => {
    const local = (url.match(/\/ja\/cards\/sv2a-(\d+)$/) || [])[1];
    return local && { id: `sv2a-${local}`, localId: local, name: `カード${local}`, set: { id: 'sv2a', name: 'S' }, pricing: { cardmarket: { avg: 4, trend: 4 } } };
  };
  await each('tcgdex', 'tcgdex', {
    seed: async () => {
      await card('tcgdex-ja-sv2a-001', 'collection', { ...ja, number: '001' });
      await card('tcgdex-ja-sv2a-002', 'deck', { ...ja, number: '002' });
      await card('tcgdex-ja-sv2a-003', 'wish', { ...ja, number: '003' });
      await card('tcgdex-ja-sv2a-004', 'none', { ...ja, number: '004' });
    },
    respond: tcgdex,
    someFail: except('sv2a-002', tcgdex),
    sweep: (force) => tcgdexApi.updateCollectionPrices(force),
  });
  await scenario('tcgdex: gives up', {
    seed: async () => { for (let i = 10; i < 30; i++) await card(`tcgdex-ja-sv2a-0${i}`, 'collection', { ...ja, number: `0${i}` }); },
    sweep: () => tcgdexApi.updateCollectionPrices(),
  });

  const api = { game: 'pokemon', language: 'English', set_id: 'pokemontcgapi-s' };
  const paid = (who, url, config) => {
    const wanted = [...String((config.params || {}).q || '').matchAll(/id:"([^"]+)"/g)].map(m => m[1]);
    return { data: wanted.map(id => ({ id, set_code: 's', print_region: 'WEST', name: `Paid ${id}`, number: id.slice(1), prices: [{ source: 'TCGPLAYER', currency: 'USD', amount: 6, variant: 'MARKET' }] })) };
  };
  const paidSeed = async () => {
    await card('pokemontcgapi-a1', 'collection', { ...api, number: '1' });
    await card('pokemontcgapi-a2', 'deck', { ...api, number: '2' });
    await card('pokemontcgapi-a3', 'wish', { ...api, number: '3' });
    await card('pokemontcgapi-a4', 'none', { ...api, number: '4' });
    await card('pokemontcgapi-a5', 'collection', { ...api, number: '5' }, { fresh: true });
  };
  await each('pokemontcgapi', 'pokemontcgapi', {
    seed: paidSeed,
    respond: paid,
    someFail: (who, url, config) => { const body = paid(who, url, config); body.data.pop(); return body; },
    sweep: () => pokemontcgapi.updateCollectionPrices(),
  });
  await scenario('pokemontcgapi: another provider configured', {
    seed: paidSeed, respond: paid, sweep: () => pokemontcgapi.updateCollectionPrices(),
    before: () => db.run(`UPDATE app_settings SET pokemon_provider = 'tcgdex' WHERE id = 1`),
  });

  // TCGCSV answers from the cache; the sync finds its version current and asks
  // only for what the cache does not hold.
  const mirror = (who, url) => (url === '/last-updated.txt' ? VERSION : undefined);
  const product = (productId, name, number) => ({ productId, name, extendedData: [{ name: 'Number', value: number }] });
  const quote = (productId, marketPrice) => ({ productId, subTypeName: 'Normal', marketPrice });
  const groups = async (withData) => {
    await cached('/tcgplayer/3/groups', [{ groupId: 1, name: 'SV01: Scarlet & Violet Base Set', abbreviation: 'SV1' }, { groupId: 2, name: 'SV02: Paldea Evolved', abbreviation: 'SV2' }]);
    await cached('/tcgplayer/85/groups', []);
    for (const groupId of withData) {
      await cached(`/tcgplayer/3/${groupId}/products`, [product(groupId * 100 + 1, 'One', '001/198')]);
      await cached(`/tcgplayer/3/${groupId}/prices`, [quote(groupId * 100 + 1, groupId + 0.5)]);
    }
  };
  const csvSeed = (withData) => async () => {
    await card('sv1-1', 'collection', { ...english, number: '1' });
    await card('sv2-1', 'wish', { ...english, set_id: 'sv2', set_name: 'Paldea Evolved', number: '1' });
    await card('zz9-1', 'deck', { ...english, set_id: 'zz9', set_name: 'No Such Set', number: '1' });
    if (withData) await groups(withData);
  };
  for (const [name, options] of [
    ['priced', { seed: csvSeed([1, 2]) }],
    ['one fails', { seed: csvSeed([1]) }],
    ['all fail', { seed: csvSeed([]) }],
    ['nothing cached', { seed: csvSeed(null) }],
    ['not due', { seed: csvSeed([1, 2]), gate: 'tcgcsv' }],
    ['not due, forced', { seed: csvSeed([1, 2]), gate: 'tcgcsv', force: true }],
    ['nothing owned', { seed: () => groups([1, 2]) }],
  ]) await scenario(`tcgcsv: ${name}`, { respond: mirror, sweep: (force) => tcgcsvApi.updateCollectionPrices(force), ...options });

  const rift = { game: 'riftbound', language: 'English', set_id: 'riftbound-ogn' };
  const riftSeed = (withPrices, { listed = true } = {}) => async () => {
    for (const [n, where] of [[1, 'collection'], [2, 'deck'], [3, 'wish'], [4, 'none'], [5, 'collection']]) {
      if (listed) await card(`riftbound-ogn-${n}`, where, { ...rift, number: String(n), tcgplayer_product_id: 1000 + n });
    }
    if (withPrices === null) return;
    await cached('/tcgplayer/89/groups', [{ groupId: 7, name: 'Origins', abbreviation: 'OGN' }, { groupId: 8, name: 'Spiritforged', abbreviation: 'SFD' }]);
    if (withPrices >= 1) await cached('/tcgplayer/89/7/prices', [quote(1001, 2), quote(1002, 3)]);
    if (withPrices >= 2) await cached('/tcgplayer/89/8/prices', [quote(1003, 4), quote(1004, 5)]);
    for (const g of [7, 8]) await cached(`/tcgplayer/89/${g}/products`, []);
  };
  for (const [name, options] of [
    ['priced', { seed: riftSeed(2) }],
    ['one fails', { seed: riftSeed(1) }],
    ['all fail', { seed: riftSeed(0) }],
    ['nothing cached', { seed: riftSeed(null) }],
    ['not due', { seed: riftSeed(2), gate: 'riftbound' }],
    ['not due, forced', { seed: riftSeed(2), gate: 'riftbound', force: true }],
    ['no cards', { seed: riftSeed(2, { listed: false }) }],
  ]) await scenario(`riftbound: ${name}`, { respond: mirror, sweep: (force) => riftboundPrices.updateCollectionPrices(force), ...options });

  const gundam = { game: 'gundam', language: 'English', set_id: 'gundam-gd01' };
  const gameSeed = (activated) => async () => {
    await card('gundam-501', 'collection', { ...gundam, number: '1', tcgplayer_product_id: 501 });
    await card('gundam-502', 'wish', { ...gundam, number: '2', tcgplayer_product_id: 502 });
    if (!activated) return;
    await db.run(`INSERT INTO tcgcsv_catalogues (game) VALUES ('gundam')`);
    await cached('/tcgplayer/86/groups', [{ groupId: 9, name: 'Newtype Rising', abbreviation: 'GD01' }]);
    await cached('/tcgplayer/86/9/products', [product(501, 'One', 'GD01-001'), product(502, 'Two', 'GD01-002')]);
    await cached('/tcgplayer/86/9/prices', [quote(501, 8), quote(502, 9)]);
  };
  for (const [name, options] of [
    ['priced', { seed: gameSeed(true) }],
    ['a game fails', { seed: gameSeed(true), before: () => db.run(`UPDATE tcgcsv_cache SET results_json = 'not json' WHERE path = '/tcgplayer/86/9/products'`) }],
    ['not due', { seed: gameSeed(true), gate: 'tcgcsvgames' }],
    ['not due, forced', { seed: gameSeed(true), gate: 'tcgcsvgames', force: true }],
    ['no game activated', { seed: gameSeed(false) }],
  ]) await scenario(`tcgcsvgames: ${name}`, { respond: mirror, sweep: (force) => tcgcsvGameApi.updateCollectionPrices(force), ...options });

  if (process.env.UPDATE_SNAPSHOTS) fs.writeFileSync(FIXTURE, `${JSON.stringify(record, null, 1)}\n`);
  const expected = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  assert.deepStrictEqual(Object.keys(record), Object.keys(expected));
  for (const name of Object.keys(expected)) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(record[name])), expected[name], name);
  }
  real.log(`pricesweepsteps.test.js: all assertions passed (${Object.keys(expected).length} sweeps)`);
}

main()
  .catch((e) => { real.error(e); process.exitCode = 1; })
  .finally(async () => {
    await new Promise(r => db.dbConnection.close(() => r()));
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* gone */ } }
  });
