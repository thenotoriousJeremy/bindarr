// A set-limited scan searches the whole picked set, not only the cards this
// install has looked up. No models and no network: the catalog is made up, the
// embedding is given, and the set list is stubbed.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-scanscope-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
delete process.env.DEFAULT_ADMIN_PASSWORD;

const db = require('../src/db');
const cvScan = require('../src/cvScan');
const setListing = require('../src/setListing');

// 40 cards of sv01 and 40 of sv02, each its own axis-like vector.
const n = 80, dim = 80;
const cat = new Float32Array(n * dim);
const ids = [];
for (let i = 0; i < n; i++) {
  cat[i * dim + i] = 1;
  ids.push(`tcgdex-en-sv0${i < 40 ? 1 : 2}-${(i % 40) + 1}`);
}
const card = (i) => cat.slice(i * dim, (i + 1) * dim);
const scan = async (i) => {
  const r = await cvScan.match(null, 'pokemon', 3, { embedding: card(i), sets: ['sv01'] });
  return { top: r.candidates[0].cardId, rows: r.scopedRows };
};
const cache = (id, set) => db.run(
  `INSERT INTO card_cache (id, name, set_id, number, game, language) VALUES (?, 'c', ?, '1', 'pokemon', 'English')`, [id, set]);

(async () => {
  await db.initDb();
  cvScan.setSource({ hasModels: () => true, hasCatalog: () => true, loadCatalog: async () => ({ cat, ids, n, dim, local: true }) });
  await cache(ids[0], 'sv01');
  let asked = 0;
  setListing.getListing = async () => {
    asked++;
    await db.run(`INSERT INTO set_listings (game, language, set_id, source, card_ids) VALUES ('pokemon', 'en', 'sv01', 'tcgdex', ?)`,
      [JSON.stringify(ids.slice(0, 39))]);
    return { ids: ids.slice(0, 39) };
  };

  // No list yet: the whole catalog is searched rather than the one cached card.
  assert.deepStrictEqual(await scan(30), { top: ids[30], rows: undefined });
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.strictEqual(asked, 1);
  // Listed: card 30 was never looked up and is in its set.
  assert.deepStrictEqual(await scan(30), { top: ids[30], rows: 39 });
  assert.notStrictEqual((await scan(50)).top, ids[50], 'a card of another set stays out');
  // Card 40 (index 39) is not on the list; cached later, it is in the set at once.
  await cache(ids[39], 'sv01');
  assert.deepStrictEqual(await scan(39), { top: ids[39], rows: 40 });
  assert.strictEqual(asked, 1);

  console.log('scan scope self-check passed');
})().then(() => 0, (e) => { console.error(e); return 1; }).then(async (code) => {
  await new Promise(resolve => db.dbConnection.close(() => resolve()));
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suffix, { force: true });
  process.exit(code);
});
