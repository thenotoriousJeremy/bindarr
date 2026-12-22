// price_history is stored by its key (WITHOUT ROWID), so the key is not also an
// index that repeats the table. A database made before is rewritten at startup,
// in one transaction: every row and column stays, and one that cannot be finished
// (a full disk, a kill) leaves the old table in place.
//
// No framework — plain node + assert, a real temporary database. Run:
// `node test/pricehistorystorage.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-pricestorage-${process.pid}.db`);
const cleanUp = () => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* not there */ } } };
cleanUp();
process.env.DB_PATH = tmpDb;
process.env.BINDARR_SKIP_PRE_MIGRATION_SNAPSHOT = '1';

const db = require('../src/db');

const tableSql = async () => (await db.get(`SELECT sql FROM sqlite_master WHERE name = 'price_history'`)).sql;
const indexes = async () => (await db.all(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'price_history'`)).map(r => r.name);
const rows = () => db.all(`SELECT card_id, price, recorded_at, currency FROM price_history ORDER BY card_id, recorded_at`);

// The table as every earlier release left it.
async function oldTable(count) {
  await db.run(`DROP TABLE price_history`);
  await db.run(`CREATE TABLE price_history (
      card_id TEXT NOT NULL,
      price REAL NOT NULL,
      recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(card_id, recorded_at)
    )`);
  await db.run(`ALTER TABLE price_history ADD COLUMN currency TEXT`);
  await db.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
    INSERT INTO price_history (card_id, price, recorded_at, currency)
    SELECT 'mtg-card-' || (i % 50), i, datetime('2025-01-01', '+' || i || ' minutes'), CASE WHEN i % 7 THEN 'USD' END FROM n`, [count]);
}

const quietly = async (fn) => {
  const { log, error } = console;
  const lines = [];
  console.log = console.error = (...a) => lines.push(a.join(' '));
  try { await fn(); } finally { console.log = log; console.error = error; }
  return lines.join('\n');
};

async function main() {
  await db.initDb();
  assert.match(await tableSql(), /WITHOUT ROWID\s*$/, 'a new database stores it by its key');
  assert.deepStrictEqual(await indexes(), [], 'and has no index repeating it');

  await oldTable(5000);
  assert.deepStrictEqual(await indexes(), ['sqlite_autoindex_price_history_1']);
  // What the old same-millisecond retry left behind: a price with no time.
  await db.run(`INSERT INTO price_history (card_id, price, recorded_at) VALUES ('mtg-card-1', 9, NULL), ('mtg-card-1', 10, NULL)`);
  const before = await rows();

  // No room to write the new table: the old one stays, and startup carries on.
  const { page_count: pages } = await db.get(`PRAGMA page_count`);
  await db.run(`PRAGMA max_page_count = ${pages + 3}`);
  const failed = await quietly(() => db.initDb());
  assert.match(failed, /Could not rewrite the price history/);
  assert.doesNotMatch(await tableSql(), /WITHOUT ROWID/);
  assert.deepStrictEqual(await rows(), before, 'a rewrite that cannot finish changes nothing');
  assert.strictEqual(await db.get(`SELECT name FROM sqlite_master WHERE name = 'price_history_rebuild'`), undefined);
  await db.run(`PRAGMA max_page_count = 1000000`);

  const log = await quietly(() => db.initDb());
  assert.match(log, /Rewriting the price history \(5002 prices\)/, 'it says why the server is not answering');
  assert.match(await tableSql(), /WITHOUT ROWID\s*$/);
  assert.match(await tableSql(), /PRIMARY KEY\(card_id, recorded_at\)/);
  assert.deepStrictEqual(await indexes(), []);
  const newest = before.filter(r => r.card_id === 'mtg-card-1' && r.recorded_at).pop().recorded_at;
  const dated = (ms) => new Date(Date.parse(`${newest.replace(' ', 'T')}Z`) + ms).toISOString().replace('T', ' ').slice(0, 23);
  const expected = before.map(r => (r.recorded_at ? r : { ...r, recorded_at: dated(r.price === 9 ? 1 : 2) }))
    .sort((a, b) => (a.card_id !== b.card_id ? (a.card_id < b.card_id ? -1 : 1) : (a.recorded_at < b.recorded_at ? -1 : 1)));
  assert.deepStrictEqual(await rows(), expected, 'every row and column is kept, and an undated price follows the one it met');
  const columns = (await db.all(`PRAGMA table_info(price_history)`)).map(c => [c.name, c.type, c.notnull, c.dflt_value, c.pk]);
  assert.deepStrictEqual(columns, [
    ['card_id', 'TEXT', 1, null, 1], ['price', 'REAL', 1, null, 0],
    ['recorded_at', 'DATETIME', 1, 'CURRENT_TIMESTAMP', 2], ['currency', 'TEXT', 0, null, 0],
  ]);

  const again = await quietly(() => db.initDb());
  assert.doesNotMatch(again, /price history/i, 'done once');
  // The writers' statements still work on it.
  const { recordPrice } = require('../src/utils/priceHelpers');
  assert.strictEqual(await recordPrice('mtg-new', 2), true);
  // Two prices in one millisecond: the second is stored just after, with a time.
  const run = db.run;
  let collided = false;
  db.run = (sql, params) => {
    if (!collided && /INSERT OR IGNORE INTO price_history/.test(sql)) { collided = true; return Promise.resolve({ changes: 0 }); }
    return run(sql, params);
  };
  assert.strictEqual(await recordPrice('mtg-new', 3), true);
  db.run = run;
  const added = await db.all(`SELECT price, recorded_at FROM price_history WHERE card_id = 'mtg-new' AND price = 3`);
  assert.strictEqual(added.length, 1);
  assert.match(added[0].recorded_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}$/);
}

main()
  .then(() => { console.log('PASS pricehistorystorage'); db.dbConnection.close(cleanUp); })
  .catch(err => { console.error(err); db.dbConnection.close(() => { cleanUp(); process.exit(1); }); });
