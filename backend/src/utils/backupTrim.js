// A backup without the cached cards nobody has any use for. Bindarr caches every
// card it has ever looked up; the unused ones are most of the file, and a provider
// hands them out again on request.
//
// Only ever a copy of a finished backup is changed: not the live database, and not
// the full backup, which is kept whenever anything here fails.
//
// A card stays when anything refers to it (utils/cardReferences) or somebody added
// art for it, and always unless its provider fetches a single card by its id:
// Magic, TCGdex Pokemon and Lorcana. So a card typed in by hand, a game whose whole
// catalogue is cached (searched without asking anyone), pokemontcg.io ids (which
// that service will stop answering for), a metered provider's cards and any id
// nothing recognises are all kept.
'use strict';

const fs = require('fs');
const sqlite3 = require('sqlite3');
const { CARD_JSON_COLUMNS, referenceColumns, jsonValues } = require('./cardReferences');

const FETCHABLE_SQL = `(
     (id LIKE 'mtg-%' AND COALESCE(game, 'mtg') = 'mtg')
  OR (id LIKE 'tcgdex-%' AND COALESCE(game, 'pokemon') = 'pokemon')
  OR (id LIKE 'lorcana-%' AND game = 'lorcana'))`;

// The tables trimming takes rows out of. Every other one must come through whole.
const TRIMMED_TABLES = new Set(['card_cache', 'price_history', 'tcgplayer_product', 'set_listings']);

// Room wanted on the disk, as a multiple of the backup's size: the working copy
// and the trimmed file, with room left over for the live database.
const ROOM_WANTED = 3;

function open(file, mode) {
  return new Promise((resolve, reject) => {
    const conn = new sqlite3.Database(file, mode, (err) => (err ? reject(err) : resolve({
      run: (sql, params = []) => new Promise((res, rej) => conn.run(sql, params, function (e) { return e ? rej(e) : res(this.changes); })),
      all: (sql, params = []) => new Promise((res, rej) => conn.all(sql, params, (e, rows) => (e ? rej(e) : res(rows)))),
      close: () => new Promise(res => conn.close(() => res())),
    })));
  });
}

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;
const violations = async (conn) => (await conn.all(`PRAGMA foreign_key_check`)).length;

async function rowCounts(conn) {
  const counts = new Map();
  for (const { name } of await conn.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'card\\_name%' ESCAPE '\\' AND sql NOT LIKE 'CREATE VIRTUAL%'`)) {
    if (TRIMMED_TABLES.has(name)) continue;
    const [{ n }] = await conn.all(`SELECT COUNT(*) AS n FROM ${quote(name)}`);
    counts.set(name, n);
  }
  return counts;
}

// The search index over cached cards (tables named card_name*, with triggers on
// card_cache) goes first, so deleting cards does not run it. A restored database
// builds it again when the server starts.
async function dropSearchIndex(conn) {
  for (const { name } of await conn.all(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%card\\_name%' ESCAPE '\\'`)) {
    await conn.run(`DROP TRIGGER ${quote(name)}`);
  }
  // Virtual tables first: each takes its own shadow tables with it.
  for (const which of [`AND sql LIKE 'CREATE VIRTUAL%'`, '']) {
    const tables = await conn.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'card\\_name%' ESCAPE '\\' ${which}`);
    for (const { name } of tables) await conn.run(`DROP TABLE IF EXISTS ${quote(name)}`);
  }
}

// Write to `out` what `full` holds without its unused cards, using `work` as
// scratch. Returns how many cards were left out; 0 writes nothing. Throws, leaving
// `full` as it was, when anything is wrong. The caller removes `work` and `out`.
async function trimBackup(full, { work, out, artIds = [] }) {
  // Nothing that could be left out, so no copy to make.
  const look = await open(full, sqlite3.OPEN_READONLY);
  try {
    if (!(await look.all(`SELECT 1 FROM card_cache WHERE ${FETCHABLE_SQL} LIMIT 1`)).length) return 0;
  } finally {
    await look.close();
  }
  const { size } = fs.statSync(full);
  const disk = fs.statfsSync(require('path').dirname(full));
  if (disk.bavail * disk.bsize < size * ROOM_WANTED) throw new Error('not enough free disk space to make the smaller copy');
  await fs.promises.copyFile(full, work);

  let fullCounts;
  let fullViolations;
  let removed;
  const conn = await open(work, sqlite3.OPEN_READWRITE);
  try {
    // A scratch file: no journal. What comes out of it is checked before use.
    await conn.run(`PRAGMA journal_mode = OFF`);
    await conn.run(`PRAGMA synchronous = OFF`);
    await conn.run(`PRAGMA foreign_keys = OFF`);
    fullCounts = await rowCounts(conn);
    fullViolations = await violations(conn);
    await dropSearchIndex(conn);

    await conn.run(`CREATE TEMP TABLE kept (id TEXT PRIMARY KEY) WITHOUT ROWID`);
    const { plain, json } = await referenceColumns(conn.all);
    for (const [table, column] of plain) {
      await conn.run(`INSERT OR IGNORE INTO temp.kept SELECT ${quote(column)} FROM ${quote(table)} WHERE ${quote(column)} IS NOT NULL`);
    }
    for (const [table, column] of json) await conn.run(`INSERT OR IGNORE INTO temp.kept ${jsonValues(table, column)}`);
    // A listed JSON column that is missing would go unread without anyone knowing.
    for (const table of Object.keys(CARD_JSON_COLUMNS)) {
      if (!json.some(([name]) => name === table)) throw new Error(`no card columns found in ${table}`);
    }
    for (let i = 0; i < artIds.length; i += 400) {
      const chunk = artIds.slice(i, i + 400);
      await conn.run(`INSERT OR IGNORE INTO temp.kept (id) VALUES ${chunk.map(() => '(?)').join(', ')}`, chunk);
    }

    await conn.run(`CREATE TEMP TABLE unused (id TEXT PRIMARY KEY) WITHOUT ROWID`);
    removed = await conn.run(`INSERT INTO temp.unused SELECT id FROM card_cache
      WHERE ${FETCHABLE_SQL} AND id NOT IN (SELECT id FROM temp.kept)`);
    if (!removed) return 0;
    // A set's listing says which cards it holds; one that lost a card is fetched again.
    await conn.run(`DELETE FROM set_listings WHERE json_valid(card_ids)
      AND EXISTS (SELECT 1 FROM json_each(set_listings.card_ids) j WHERE j.value IN (SELECT id FROM temp.unused))`);
    for (const table of ['price_history', 'tcgplayer_product']) {
      await conn.run(`DELETE FROM ${table} WHERE card_id IN (SELECT id FROM temp.unused)`);
    }
    await conn.run(`DELETE FROM card_cache WHERE id IN (SELECT id FROM temp.unused)`);
    await conn.run(`VACUUM INTO ?`, [out]);
  } finally {
    await conn.close();
  }

  const check = await open(out, sqlite3.OPEN_READONLY);
  try {
    const verdict = (await check.all(`PRAGMA quick_check`)).map(r => Object.values(r)[0]).join('; ');
    if (verdict !== 'ok') throw new Error(`quick_check failed: ${verdict.slice(0, 300)}`);
    if (await violations(check) > fullViolations) throw new Error('the smaller copy has broken references');
    const counts = await rowCounts(check);
    for (const [table, n] of fullCounts) {
      if (counts.get(table) !== n) throw new Error(`the smaller copy lost rows of ${table}`);
    }
  } finally {
    await check.close();
  }
  return removed;
}

module.exports = { trimBackup, FETCHABLE_SQL, ROOM_WANTED };
