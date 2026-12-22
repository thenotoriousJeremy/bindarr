// Every column that may name a cached card is listed in utils/cardReferences: a
// reference nobody listed would let a backup, or a provider fallback, drop a card
// somebody's data still points at.
//
// No framework — plain node + assert, a real temporary database. Run:
// `node test/cardreferences.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-cardreferences-${process.pid}.db`);
const cleanUp = () => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* not there */ } } };
cleanUp();
process.env.DB_PATH = tmpDb;

const db = require('../src/db');
const { CARD_ID_COLUMNS, CARD_JSON_COLUMNS, NOT_REFERENCES, referenceColumns } = require('../src/utils/cardReferences');

// Names that hold, or could hold, a card id.
const SUSPECT = /card_?ids?$|^(old|new)_id$|_json$|item_snapshot|card_snapshot|^(data|changes|config|rule_config|fixed_slots|filter_value)$/;

async function unlisted() {
  const missing = [];
  const tables = await db.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'card_cache' AND name NOT LIKE 'card\\_name%' ESCAPE '\\'`);
  for (const { name } of tables) {
    const foreign = (await db.all(`PRAGMA foreign_key_list("${name}")`)).filter(f => f.table === 'card_cache').map(f => f.from);
    for (const { name: column } of await db.all(`PRAGMA table_info("${name}")`)) {
      if (!SUSPECT.test(column) && !foreign.includes(column)) continue;
      const listed = [CARD_ID_COLUMNS, CARD_JSON_COLUMNS, NOT_REFERENCES].some(list => (list[name] || []).includes(column));
      if (!listed) missing.push(`${name}.${column}`);
    }
  }
  return missing;
}

async function main() {
  await db.initDb();
  assert.deepStrictEqual(await unlisted(), [],
    'add each to CARD_ID_COLUMNS, CARD_JSON_COLUMNS or NOT_REFERENCES in utils/cardReferences.js');

  // Nothing listed has been renamed or dropped.
  for (const list of [CARD_ID_COLUMNS, CARD_JSON_COLUMNS, NOT_REFERENCES]) {
    for (const [table, columns] of Object.entries(list)) {
      const have = (await db.all(`PRAGMA table_info("${table}")`)).map(c => c.name);
      for (const column of columns) assert.ok(have.includes(column), `${table}.${column} is listed but not in the schema`);
    }
  }

  // A new table is caught, whether it says card_id or only has the foreign key.
  await db.run(`CREATE TABLE showcase (card_id TEXT)`);
  await db.run(`CREATE TABLE shelf (front TEXT REFERENCES card_cache(id))`);
  assert.deepStrictEqual((await unlisted()).sort(), ['shelf.front', 'showcase.card_id']);
  // And until it is listed, its cards are kept all the same.
  const { plain } = await referenceColumns(db.all);
  assert.ok(plain.some(([t, c]) => t === 'showcase' && c === 'card_id'));
  assert.ok(plain.some(([t, c]) => t === 'shelf' && c === 'front'));
}

main()
  .then(() => { console.log('PASS cardreferences'); db.dbConnection.close(cleanUp); })
  .catch(err => { console.error(err); db.dbConnection.close(() => { cleanUp(); process.exit(1); }); });
