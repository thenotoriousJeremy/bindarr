// A day with no quote must not take a stored price from a card somebody holds or
// wants, a wanted card gets price history, and the pokemontcg.io sweep does not
// ask for TCGdex cards. Offline: the TCGCSV cache is filled by hand and the
// other providers' clients are stubbed.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-keptprices-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
process.env.POKEMON_TCG_API_KEY = 'test';
delete process.env.DEFAULT_ADMIN_PASSWORD;

const db = require('../src/db');
const games = require('../src/tcgcsvGameApi');
const lorcast = require('../src/lorcastApi');
const tcgApi = require('../src/tcgApi');

const price = (id) => db.get(
  `SELECT price_trend, price_normal, tcgplayer_product_id AS pid FROM card_cache WHERE id = ?`, [id]);

(async () => {
  await db.initDb();
  await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('u', 'x', 'admin', 't')`);
  const user = (await db.get(`SELECT id FROM users`)).id;
  const card = (id, game, cents = 5) => db.run(
    `INSERT INTO card_cache (id, name, set_id, number, game, language, price_trend, price_normal, tcgplayer_product_id)
     VALUES (?, 'c', 's', '1', ?, 'English', ?, ?, 9)`, [id, game, cents, cents]);
  const own = (id, game) => db.run(`INSERT INTO collection (user_id, card_id, game) VALUES (?, ?, ?)`, [user, id, game]);

  // --- a catalogue game ---
  const game = 'onepiece';
  const category = games.categoryOf(game);
  const cached = async (version, quoted) => {
    const put = (p, rows) => db.run(`INSERT INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, ?, ?)`,
      [p, version, JSON.stringify(rows)]);
    await db.run(`DELETE FROM tcgcsv_cache`);
    await put(`/tcgplayer/${category}/groups`, [{ groupId: 5, name: 'Set', abbreviation: 'ST' }]);
    await put(`/tcgplayer/${category}/5/products`, [1, 2, 3].map(n => ({ productId: n, name: `Card ${n}`, number: `ST-00${n}` })));
    await put(`/tcgplayer/${category}/5/prices`, quoted.map(n => ({ productId: n, subTypeName: 'Normal', marketPrice: n })));
    await db.run(`UPDATE app_settings SET tcgcsv_data_version = ? WHERE id = 1`, [version]);
  };
  const id = (n) => games.cardIdFor(game, n);

  await cached('v1', [1, 2, 3]);
  await games.refreshCatalogue(game);
  await own(id(1), game);
  const list = (await db.run(`INSERT INTO card_lists (user_id, name, kind) VALUES (?, 'W', 'wishlist')`, [user])).lastID;
  await db.run(`INSERT INTO card_list_items (list_id, card_id) VALUES (?, ?)`, [list, id(2)]);

  // Nothing quoted for any of them: the held and the wanted card keep theirs.
  await cached('v2', []);
  await games.refreshCatalogue(game);
  assert.strictEqual((await price(id(1))).price_trend, 1);
  assert.strictEqual((await price(id(2))).price_normal, 2);
  assert.strictEqual((await price(id(3))).price_trend, null, 'a card nobody holds shows what the day says');
  // The same when only the prices changed, not the products.
  await cached('v3', [3]);
  await games.refreshCatalogue(game);
  assert.strictEqual((await price(id(1))).price_trend, 1);

  await games.updateCollectionPrices(true);
  const history = await db.all(`SELECT DISTINCT card_id FROM price_history ORDER BY card_id`);
  assert.deepStrictEqual(history.map(r => r.card_id), [id(1), id(2)].sort());

  // --- Lorcana: Lorcast has the card and no price for it ---
  await card('lorcana-x', 'lorcana');
  await own('lorcana-x', 'lorcana');
  lorcast.client.defaults.adapter = async (config) => ({
    config, status: 200, statusText: 'OK', headers: {},
    data: { id: 'x', name: 'X', collector_number: '1', set: { code: '1', name: 'One' }, prices: {} },
  });
  await lorcast.updateCollectionPrices(true);
  assert.deepStrictEqual(await price('lorcana-x'), { price_trend: 5, price_normal: 5, pid: 9 });

  // --- pokemontcg.io: TCGdex ids are not its cards ---
  await card('tcgdex-en-sv01-001', 'pokemon');
  await db.run(`UPDATE card_cache SET last_updated = '2020-01-01' WHERE id = 'tcgdex-en-sv01-001'`);
  await own('tcgdex-en-sv01-001', 'pokemon');
  const asked = [];
  tcgApi.tcgClient.defaults.adapter = async (config) => {
    asked.push(config.url);
    throw new Error('not asked for');
  };
  await tcgApi.updateCollectionPrices(true);
  assert.deepStrictEqual(asked, []);

  console.log('kept prices self-check passed');
})().then(() => 0, (e) => { console.error(e); return 1; }).then(async (code) => {
  await new Promise(resolve => db.dbConnection.close(() => resolve()));
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suffix, { force: true });
  process.exit(code);
});
