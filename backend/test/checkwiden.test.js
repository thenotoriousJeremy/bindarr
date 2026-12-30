// Widening a CHECK constraint on an existing database (db/migrations.js
// widenCheck/rebuildTable). A database made before 'Etched' was a finish, 'AGS' a
// grader or 'sale' a deal type, keeps the CHECK it was created with, and SQLite cannot alter one, so
// initDb rebuilds the table. What the rebuild must keep: every row and id, every
// index, links from other tables (a checked-out deck's copies, a deal's line), and
// the AUTOINCREMENT high-water mark, which the trash relies on to bring a copy back
// under its old id.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-checkwiden-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
process.env.BINDARR_SKIP_PRE_MIGRATION_SNAPSHOT = '1';
delete process.env.DEFAULT_ADMIN_PASSWORD;

const db = require('../src/db');

async function cleanup() {
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

async function main() {
  // A current database, then the two tables put back the way an older release
  // created them: the same columns, the old CHECK lists.
  await db.initDb();
  const userId = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('owner', 'x', 'admin', 'tok')`)).lastID;
  await db.run(`INSERT INTO card_cache (id, name, game) VALUES ('mtg-a', 'Card A', 'mtg')`);

  await db.run(`PRAGMA foreign_keys = OFF`);
  for (const [table, from, to] of [
    ['collection', `'Promo', 'Etched'`, `'Promo'`],
    ['collection', `'TAG','AGS'`, `'TAG'`],
    ['external_transactions', `'gift', 'trade', 'sale'`, `'gift', 'trade'`],
  ]) {
    const { sql } = await db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, [table]);
    assert.ok(sql.includes(from), `${table} starts with the current list`);
    const indexes = await db.all(`SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`, [table]);
    // Renaming the live table away would rewrite the foreign keys pointing at it,
    // so the old shape is built aside and renamed into place, as initDb does.
    await db.run(sql.replace(from, to).replace(new RegExp(`^CREATE TABLE "?${table}"?`), `CREATE TABLE ${table}_old`));
    await db.run(`INSERT INTO ${table}_old SELECT * FROM ${table}`);
    await db.run(`DROP TABLE ${table}`);
    await db.run(`ALTER TABLE ${table}_old RENAME TO ${table}`);
    for (const index of indexes) await db.run(index.sql);
  }
  await db.run(`PRAGMA foreign_keys = ON`);

  // Copies, one of them held by a checked-out deck, and a high-water mark above
  // the largest id left: copies 900+ were added and then deleted (in the trash).
  const ids = [];
  for (let i = 0; i < 3; i++) {
    ids.push((await db.run(`INSERT INTO collection (card_id, user_id, quantity, printing, game) VALUES ('mtg-a', ?, 1, 'Holofoil', 'mtg')`, [userId])).lastID);
  }
  await db.run(`UPDATE sqlite_sequence SET seq = 950 WHERE name = 'collection'`);
  const deckId = (await db.run(`INSERT INTO decks (user_id, name, game, checked_out) VALUES (?, 'Deck', 'mtg', 1)`, [userId])).lastID;
  await db.run(`INSERT INTO deck_allocations (entry_id, deck_id, card_id, quantity) VALUES (?, ?, 'mtg-a', 1)`, [ids[0], deckId]);
  const contactId = (await db.run(`INSERT INTO external_contacts (user_id, name) VALUES (?, 'Sam')`, [userId])).lastID;
  const dealId = (await db.run(
    `INSERT INTO external_transactions (user_id, contact_id, contact_name_snapshot, transaction_type) VALUES (?, ?, 'Sam', 'gift')`,
    [userId, contactId]
  )).lastID;
  await db.run(
    `INSERT INTO external_transaction_items (transaction_id, direction, item_type, source_collection_id, quantity, item_snapshot)
     VALUES (?, 'received', 'card', ?, 1, '{}')`,
    [dealId, ids[1]]
  );
  await assert.rejects(
    db.run(`UPDATE collection SET printing = 'Etched' WHERE id = ?`, [ids[0]]),
    /CHECK constraint failed/,
    'the old table refuses an etched copy'
  );
  const slab = () => db.run(`UPDATE collection SET grader = 'AGS', grade = 8.5, cert_number = '00142853' WHERE id = ?`, [ids[1]]);
  await assert.rejects(slab(), /CHECK constraint failed/, 'and an AGS slab');

  // The upgrade.
  await db.initDb();

  await db.run(`UPDATE collection SET printing = 'Etched' WHERE id = ?`, [ids[0]]);
  assert.strictEqual((await db.get(`SELECT printing FROM collection WHERE id = ?`, [ids[0]])).printing, 'Etched');
  await slab();
  assert.strictEqual((await db.get(`SELECT grader FROM collection WHERE id = ?`, [ids[1]])).grader, 'AGS');
  await assert.rejects(db.run(`UPDATE collection SET grader = 'ACME' WHERE id = ?`, [ids[1]]), /CHECK constraint failed/, 'no other grader');
  await db.run(`INSERT INTO external_transactions (user_id, contact_id, contact_name_snapshot, transaction_type) VALUES (?, ?, 'Sam', 'sale')`, [userId, contactId]);
  await assert.rejects(
    db.run(`UPDATE collection SET printing = 'Shiny' WHERE id = ?`, [ids[0]]),
    /CHECK constraint failed/,
    'the widened CHECK still refuses what it never allowed'
  );

  assert.deepStrictEqual((await db.all(`SELECT id FROM collection ORDER BY id`)).map(r => r.id), ids, 'every copy, under its own id');
  assert.ok(await db.get(`SELECT 1 FROM deck_allocations WHERE entry_id = ?`, [ids[0]]), "the deck's hold survives");
  assert.ok(await db.get(`SELECT 1 FROM external_transaction_items WHERE transaction_id = ? AND source_collection_id = ?`, [dealId, ids[1]]),
    "the deal's line survives");
  assert.strictEqual((await db.get(`SELECT seq FROM sqlite_sequence WHERE name = 'collection'`)).seq, 950, 'the high-water mark is kept');
  const next = (await db.run(`INSERT INTO collection (card_id, user_id, quantity, game) VALUES ('mtg-a', ?, 1, 'mtg')`, [userId])).lastID;
  assert.strictEqual(next, 951, 'a new copy never takes a trashed copy\'s id');

  const indexes = (await db.all(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'collection'`)).map(r => r.name);
  for (const name of ['idx_collection_user_card', 'idx_collection_user_game', 'idx_collection_cert']) {
    assert.ok(indexes.includes(name), `index ${name} is back`);
  }
  assert.deepStrictEqual(await db.all(`PRAGMA foreign_key_check`), [], 'no foreign key broke');

  // A cascade still reaches the rebuilt table's children.
  await db.run(`DELETE FROM collection WHERE id = ?`, [ids[0]]);
  assert.ok(!(await db.get(`SELECT 1 FROM deck_allocations WHERE entry_id = ?`, [ids[0]])), 'deleting a copy still releases it from the deck');

  // Booting again changes nothing.
  const before = (await db.get(`SELECT sql FROM sqlite_master WHERE name = 'collection'`)).sql;
  await db.initDb();
  assert.strictEqual((await db.get(`SELECT sql FROM sqlite_master WHERE name = 'collection'`)).sql, before);

  console.log('checkwiden ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
