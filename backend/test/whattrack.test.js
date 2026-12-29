// Optional Pokémon prices from WhatTrack (#298): which card a price belongs to, what a
// sweep asks and writes, what the other sources leave alone, and how it stops at the
// daily limit. Offline: the client's adapter is stubbed with shapes from its API.
// Run: `node test/whattrack.test.js`
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-whattrack-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.WHATTRACK_KEY = 'offline-fixture';
process.env.WHATTRACK_GAP_MS = '0';

const express = require('express');
const db = require('../src/db');
const whattrack = require('../src/whattrackApi');
const tcgcsvApi = require('../src/tcgcsvApi');
const { cacheNormalizedCards } = require('../src/utils/cardCache');
const { PRICE_SWEEPS } = require('../src/utils/priceSweeps');

const SETS = [
  { lang: 'en', code: 'MEW', name: '151' },
  { lang: 'en', code: 'BRS', name: 'Brilliant Stars' },
  { lang: 'en', code: 'BRS', name: 'Brilliant Stars Trainer Gallery' },
  { lang: 'en', code: 'BS', name: 'Base Set' },
  { lang: 'ja', code: 'SV2a', name: 'Pokemon Card 151 (Japanese)' },
];
const quote = (finish, price, basis = 'uk_sales', grade = {}) => ({ finish, price, basis, grader: null, grade: null, ...grade });
const theirs = (number, name, prices = [], extra = {}) => ({ number, name, name_local: null, variant: null, prices, set: { code: 'MEW', name: '151' }, ...extra });
const MEW = [
  theirs('006', 'Charizard ex', [quote('holo', 1250), quote('holo', 9000, 'uk_sales', { grader: 'PSA', grade: '10' })]),
  theirs('025', 'Pikachu', [quote('normal', 40, 'estimate'), quote('reverse_holo', 150)]),
  theirs('025', 'Pikachu (Cosmos Holo)', [quote('holo', 700)], { variant: 'Cosmos Holo' }),
  theirs('001', 'Bulbasaur', [quote('normal', 30)]),
  theirs('002', 'Ivysaur', []),
];

const calls = [];
let limitAfter = Infinity;
whattrack.client.defaults.adapter = async (config) => {
  assert.strictEqual(config.headers.Authorization, 'Bearer offline-fixture');
  if (calls.length >= limitAfter) {
    throw Object.assign(new Error('Request failed with status code 429'), { config, response: { status: 429, headers: { 'retry-after': '0' }, data: { error: 'day_limit' } } });
  }
  const p = config.params;
  calls.push(`${config.url} ${[p.lang, p.set, p.q, p.offset].filter(v => v !== undefined).join(' ')}`.trim());
  const listed = p.set === 'MEW' ? MEW : [];
  const found = p.q ? listed.filter(c => c.number.replace(/^0+/, '') === p.q) : listed;
  const data = config.url === '/sets' ? { sets: SETS } : { found: found.length, cards: found.slice(p.offset, p.offset + p.limit) };
  return { data, status: 200, statusText: 'OK', headers: {}, config, request: {} };
};

function matching() {
  const set = (set_id, set_name, language = 'English') => whattrack.findSet({ set_id, set_name, language }, SETS);
  assert.deepStrictEqual(set('sv03.5', '151'), { code: 'MEW', name: '151' });
  assert.strictEqual(set('swsh9', 'Brilliant Stars').name, 'Brilliant Stars', 'a shared code is told apart by name');
  assert.strictEqual(set('base1', 'Base').code, 'BS', 'another name, but the code printed on the cards');
  assert.strictEqual(set('SV2a', 'ポケモンカード151', 'Japanese').code, 'SV2a');
  assert.strictEqual(set('sv03.5', '151', 'German'), null, 'a language it does not have');
  assert.strictEqual(set('nope', 'Nope'), null);

  const find = (row, cards = MEW) => whattrack.findCard(row, cards);
  assert.strictEqual(find({ number: '025', name: 'Pikachu' }), MEW[1], 'not the special print under its number');
  assert.strictEqual(find({ number: '25', name: 'PIKACHU' }), MEW[1]);
  assert.strictEqual(find({ number: '025', name: 'Raichu' }), null, 'the number alone is not enough');
  assert.strictEqual(find({ number: '026', name: 'Pikachu' }), null, 'nor is the name');
  assert.strictEqual(find({ number: '1', name: 'Mew' }, [theirs('1', 'Mew'), theirs('1', 'Mew')]), null, 'two that fit are none');
  const japanese = theirs('025', 'Pikachu', [], { name_local: 'ピカチュウ' });
  assert.strictEqual(find({ number: '025', name: 'ピカチュウ', printed_name: 'ピカチュウ' }, [japanese]), japanese);
  assert.strictEqual(find({ number: '025', name: 'ライチュウ', printed_name: 'ライチュウ' }, [japanese]), null);

  const prices = (...list) => whattrack.priceColumns({ prices: list });
  assert.strictEqual(whattrack.priceColumns(MEW[0]).price_holofoil, 12.5, 'pence to pounds, and never a slab');
  assert.strictEqual(prices(quote('normal', 50, 'estimate'), quote('holo', 90)).price_source, 'whattrack-estimate:normal');
  assert.strictEqual(prices(quote('first_edition', 900)), null, "a first edition's price is not every copy's");
  assert.strictEqual(prices(quote('normal', 50), quote('first_edition', 900), quote('first_edition_holo', 990)), null);
  assert.strictEqual(prices(), null);
}

const row = (id) => db.get(`SELECT price_trend, price_normal, price_reverse_holofoil, price_currency, price_source FROM card_cache WHERE id = ?`, [id]);
const history = async (id) => (await db.all(`SELECT price, currency FROM price_history WHERE card_id = ? ORDER BY recorded_at`, [id])).map(h => `${h.price} ${h.currency}`);
let user;
async function own(id, number, name, set_id = 'sv03.5', set_name = '151', language = 'English') {
  await db.run(`INSERT INTO card_cache (id, name, number, set_id, set_name, language, game, price_trend, price_normal, price_currency, price_source)
    VALUES (?, ?, ?, ?, ?, ?, 'pokemon', 5, 5, 'USD', 'tcgcsv')`, [id, name, number, set_id, set_name, language]);
  await db.run(`INSERT INTO collection (user_id, card_id, quantity, game) VALUES (?, ?, 1, 'pokemon')`, [user, id]);
}
const select = (source) => db.run(`UPDATE app_settings SET pokemon_price_source = ?, whattrack_prices_swept_at = NULL WHERE id = 1`, [source]);
const sweptAt = async () => (await db.get(`SELECT whattrack_prices_swept_at AS at FROM app_settings`)).at;

async function sweep() {
  await own('sv03.5-006', '006', 'Charizard ex');
  await own('sv03.5-025', '025', 'Pikachu');
  await own('sv03.5-002', '002', 'Ivysaur');

  await whattrack.updateCollectionPrices();
  assert.deepStrictEqual(calls, [], 'off by default: nothing is asked');

  await select('whattrack');
  await whattrack.updateCollectionPrices();
  assert.deepStrictEqual(calls, ['/sets', '/cards en MEW 2 0', '/cards en MEW 6 0', '/cards en MEW 25 0'], 'a few cards are asked for by number');
  assert.deepStrictEqual(await row('sv03.5-025'), { price_trend: 0.4, price_normal: 0.4, price_reverse_holofoil: 1.5, price_currency: 'GBP', price_source: 'whattrack-estimate:normal' });
  assert.deepStrictEqual(await history('sv03.5-025'), ['0.4 GBP']);
  assert.strictEqual((await row('sv03.5-002')).price_source, 'tcgcsv', 'no price there: the one it had stays');
  assert.ok(await sweptAt());

  calls.length = 0;
  await whattrack.updateCollectionPrices();
  assert.deepStrictEqual(calls, [], 'not due again');

  // Many cards of a set: the set is read page by page.
  await own('sv03.5-001', '001', 'Bulbasaur');
  await whattrack.updateCollectionPrices(true);
  assert.deepStrictEqual(calls, ['/sets', '/cards en MEW 0']);
  assert.strictEqual((await row('sv03.5-001')).price_trend, 0.3);
}

async function othersLeaveItAlone() {
  const before = await row('sv03.5-006');
  await cacheNormalizedCards([{ id: 'sv03.5-006', name: 'Charizard ex', number: '006', set_id: 'sv03.5', set_name: '151', price_trend: 7, price_currency: 'EUR', price_source: 'tcgdex' }], 'pokemon');
  assert.deepStrictEqual(await row('sv03.5-006'), before, 'a re-cached card');

  const groupData = new Map([['3:1', Promise.resolve({
    byNumber: new Map([['6', [{ productId: 9, name: 'Charizard ex' }]], ['2', [{ productId: 8, name: 'Ivysaur' }]]]),
    priceFor: new Map([[9, { price_trend: 20, price_holofoil: 20 }], [8, { price_trend: 3, price_normal: 3 }]]),
  })]]);
  const tcgcsv = () => tcgcsvApi.priceSet({ set_id: 'sv03.5', set_name: '151', language: 'English' }, () => ({ categoryId: 3, group: { groupId: 1, name: '151' } }), groupData);
  await tcgcsv();
  assert.deepStrictEqual(await row('sv03.5-006'), before, "TCGplayer's daily prices");
  assert.strictEqual((await db.get(`SELECT product_id p FROM tcgplayer_product WHERE card_id = 'sv03.5-006'`)).p, 9, 'its product is still noted, for the link');
  assert.strictEqual((await row('sv03.5-002')).price_trend, 3, 'a card without a WhatTrack price gets them');

  // Without its key it is off, whatever is stored, and TCGplayer takes over.
  delete process.env.WHATTRACK_KEY;
  await whattrack.updateCollectionPrices();
  assert.strictEqual((await row('sv03.5-006')).price_source, null);
  await tcgcsv();
  assert.deepStrictEqual([(await row('sv03.5-006')).price_trend, (await row('sv03.5-006')).price_currency], [20, 'USD']);
  process.env.WHATTRACK_KEY = 'offline-fixture';
}

async function dailyLimit() {
  await own('swsh9-001', '001', 'Exeggcute', 'swsh9', 'Brilliant Stars');
  await select('whattrack');
  calls.length = 0;
  limitAfter = 2;
  await whattrack.updateCollectionPrices();
  assert.strictEqual(await sweptAt(), null, 'the limit leaves it due');
  const first = calls[1];
  calls.length = 0;
  limitAfter = Infinity;
  await whattrack.updateCollectionPrices();
  assert.ok(await sweptAt());
  assert.ok(!calls.includes(first), 'it goes on with the sets not asked yet');
}

async function setting() {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: user, role: 'admin' }; next(); });
  app.use('/api/settings', require('../src/routes/settings'));
  const server = http.createServer(app);
  const base = await new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api/settings`)));
  const put = async (pokemon_price_source) => {
    const res = await fetch(base, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pokemon_price_source }) });
    return { status: res.status, body: await res.json() };
  };
  const real = whattrack.repriceForSourceChange;
  let reprices = 0;
  whattrack.repriceForSourceChange = async () => { reprices++; };
  try {
    assert.strictEqual((await put('tcgplayer')).body.pokemon_price_source, 'tcgplayer');
    assert.strictEqual((await put('elsewhere')).status, 400);
    reprices = 0;
    assert.strictEqual((await put('whattrack')).body.pokemon_price_source, 'whattrack');
    await put('whattrack');
    assert.strictEqual(reprices, 1, 'only a change prices the cards again');
    delete process.env.WHATTRACK_KEY;
    assert.strictEqual((await (await fetch(base)).json()).pokemon_price_source, 'tcgplayer', 'without the key it is not in use');
    assert.strictEqual((await put('whattrack')).status, 400);
  } finally {
    whattrack.repriceForSourceChange = real;
    await new Promise(resolve => server.close(resolve));
  }
}

async function main() {
  await db.initDb();
  user = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('whattrack', 'x', 'admin', 'x')`)).lastID;
  const keys = PRICE_SWEEPS.map(s => s.key);
  assert.ok(keys.indexOf('whattrack') > keys.indexOf('tcgcsv'), 'it has the last word on the prices it has');
  matching();
  await sweep();
  await othersLeaveItAlone();
  await dailyLimit();
  await setting();
  console.log('whattrack.test.js: all assertions passed');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(async () => {
    await new Promise(r => db.dbConnection.close(() => r()));
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* gone */ } }
  });
