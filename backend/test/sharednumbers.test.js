// TCGplayer sells Poke Ball and Master Ball patterns, prereleases and staff
// stamps under the card's own number. The price sweep left every such card
// unpriced; it takes the card's own product where that is certain, and nothing
// where it is not. Offline: the TCGCSV cache is filled by hand.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-sharednumbers-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
delete process.env.DEFAULT_ADMIN_PASSWORD;

const db = require('../src/db');
const tcgcsv = require('../src/tcgcsvApi');
const { productAtNumber } = require('../src/utils/setCatalogueMatch');

const product = (productId, name, number) => ({ productId, name, number });
const PRODUCTS = [
  product(1, 'Exeggcute (Poke Ball Pattern)', '001/131'),
  product(2, 'Exeggcute', '001/131'),
  product(3, 'Exeggcute (Master Ball Pattern)', '001/131'),
  // Two different cards on one number: only the name can tell them apart.
  product(4, 'Pikachu', '002/131'),
  product(5, 'Raichu', '002/131'),
  // Two stamps and no plain one.
  product(6, 'Serena (Regional Championships)', '003/131'),
  product(7, 'Serena (Regional Championships) [Staff]', '003/131'),
];

(async () => {
  await db.initDb();
  for (const [kind, rows] of [
    ['products', PRODUCTS],
    ['prices', PRODUCTS.map(p => ({ productId: p.productId, subTypeName: 'Normal', marketPrice: p.productId }))],
  ]) {
    await db.run(`INSERT INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, 'v', ?)`,
      [`/tcgplayer/3/9/${kind}`, JSON.stringify(rows)]);
  }
  await db.run(`UPDATE app_settings SET tcgcsv_data_version = 'v' WHERE id = 1`);
  const card = (id, name, number) => db.run(
    `INSERT INTO card_cache (id, name, set_id, set_name, number, game, language) VALUES (?, ?, 'fx', 'Fx', ?, 'pokemon', 'English')`,
    [id, name, number]);
  await card('tcgdex-en-fx-1', 'Exeggcute', '1');
  await card('tcgdex-en-fx-2', 'Raichu', '2');
  await card('tcgdex-en-fx-3', 'Serena', '3');
  // A wrong id already stored heals on the next sweep.
  await db.run(`UPDATE card_cache SET tcgplayer_product_id = 3 WHERE id = 'tcgdex-en-fx-1'`);

  const match = () => ({ categoryId: 3, group: { groupId: 9, name: 'Fx' }, confidence: 1 });
  await tcgcsv.priceSet({ set_id: 'fx', set_name: 'Fx', language: 'English' }, match);
  const rows = await db.all(`SELECT price_trend, tcgplayer_product_id AS pid FROM card_cache ORDER BY id`);
  assert.deepStrictEqual(rows, [
    { price_trend: 2, pid: 2 },
    { price_trend: 5, pid: 5 },
    { price_trend: null, pid: null },
  ]);

  // A name the two sources write differently, or not in Latin letters.
  assert.strictEqual(productAtNumber({ name: 'タマタマ' }, PRODUCTS.slice(0, 3)).productId, 2);
  assert.strictEqual(productAtNumber({ name: '' }, PRODUCTS.slice(3, 5)), null, 'two cards: not certain');

  console.log('shared numbers self-check passed');
})().then(() => 0, (e) => { console.error(e); return 1; }).then(async (code) => {
  await new Promise(resolve => db.dbConnection.close(() => resolve()));
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suffix, { force: true });
  process.exit(code);
});
