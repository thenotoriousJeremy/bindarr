// The read Home's questions share (utils/ownedCopies.js): one read while nothing is
// written, and a new one after any write, on this connection or another.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-ownedcopies-${process.pid}.db`);
const clean = () => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* not there */ } } };
clean();
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const sqlite3 = require('sqlite3');
const db = require('../src/db');
const { ownedCopies } = require('../src/utils/ownedCopies');

const elsewhere = (sql) => new Promise((resolve, reject) => {
  const other = new sqlite3.Database(tmpDb, (openError) => {
    if (openError) return reject(openError);
    other.run(sql, (error) => other.close(() => (error ? reject(error) : resolve())));
  });
});

async function main() {
  await db.initDb();
  const me = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('a', 'x', 'admin', 'a')`)).lastID;
  await db.run(`INSERT INTO card_cache (id, name, game, price_trend) VALUES ('mtg-a', 'Sol Ring', 'mtg', 2)`);
  await db.run(`INSERT INTO card_cache (id, name, game, price_trend) VALUES ('lorcana-b', 'Elsa', 'lorcana', 1)`);
  for (const card of ['mtg-a', 'lorcana-b']) await db.run(`INSERT INTO collection (user_id, card_id, list_type) VALUES (?, ?, 'collection')`, [me, card]);
  await db.run(`INSERT INTO collection (user_id, card_id, list_type) VALUES (?, 'mtg-a', 'wishlist')`, [me]);

  const [first, again] = await Promise.all([ownedCopies(me), ownedCopies(me)]);
  assert.strictEqual(first.length, 2, 'the wishlist is not owned');
  assert.strictEqual(again, first, 'asked together, read once');
  assert.strictEqual(await ownedCopies(me), first, 'nothing written: not read again');
  assert.deepStrictEqual((await ownedCopies(me, ['mtg'])).map(r => r.card_id), ['mtg-a']);

  await db.run(`UPDATE card_cache SET price_trend = 7 WHERE id = 'mtg-a'`);
  assert.strictEqual((await ownedCopies(me, ['mtg']))[0].price_trend, 7, 'a price written is read');

  await elsewhere(`UPDATE card_cache SET price_trend = 9 WHERE id = 'mtg-a'`);
  assert.strictEqual((await ownedCopies(me, ['mtg']))[0].price_trend, 9, 'a write from another connection is read');

  await db.run(`DELETE FROM collection WHERE user_id = ? AND card_id = 'lorcana-b'`, [me]);
  assert.strictEqual((await ownedCopies(me)).length, 1, 'a deleted copy is gone');
  console.log('PASS ownedCopies');
}

main().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => db.dbConnection.close(clean));
