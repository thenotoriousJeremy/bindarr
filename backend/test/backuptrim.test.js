// A regular backup leaves out cached cards nothing uses (utils/backupTrim). The
// live database is never touched, snapshots taken before a migration stay whole,
// and anything going wrong stores the whole copy instead.
//
// No framework — plain node + assert, a real temporary database and a scratch
// BACKUP_DIR. Run: `node test/backuptrim.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-backuptrim-test-'));
process.env.DB_PATH = path.join(scratch, 'bindarr.db');
process.env.BACKUP_DIR = path.join(scratch, 'backups');
process.env.BINDARR_SKIP_PRE_MIGRATION_SNAPSHOT = '1';

const db = require('../src/db');
const backup = require('../src/backup');
const { CARD_ID_COLUMNS, CARD_JSON_COLUMNS } = require('../src/utils/cardReferences');

function read(file, sql) {
  return new Promise((resolve, reject) => {
    const conn = new sqlite3.Database(path.join(backup.BACKUP_DIR, file), sqlite3.OPEN_READONLY, (err) => {
      if (err) return reject(err);
      conn.all(sql, (e, rows) => conn.close(() => (e ? reject(e) : resolve(rows))));
    });
  });
}
const cardsIn = async (file) => new Set((await read(file, `SELECT id FROM card_cache`)).map(r => r.id));
const pause = () => new Promise(r => setTimeout(r, 5));

const card = (id, game) => db.run(`INSERT INTO card_cache (id, name, game, set_id) VALUES (?, ?, ?, 'set')`, [id, id, game]);

// One row in `table` naming `value` in `column`, whatever else the table wants.
let serial = 100;
async function refer(table, column, value) {
  const row = { [column]: value };
  for (const c of await db.all(`PRAGMA table_info("${table}")`)) {
    if (c.name in row) continue;
    if ((c.notnull && c.dflt_value === null) || (c.pk && !/INT/i.test(c.type))) row[c.name] = /INT|REAL/i.test(c.type) ? ++serial : `x${++serial}`;
  }
  const names = Object.keys(row);
  await db.run(`INSERT INTO "${table}" (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, Object.values(row));
}

async function main() {
  await db.initDb();
  await db.run(`PRAGMA foreign_keys = OFF`);
  await db.run(`PRAGMA ignore_check_constraints = ON`);

  // A card for every place a card can be named.
  const referenced = [];
  for (const [table, columns] of Object.entries(CARD_ID_COLUMNS)) {
    for (const column of columns) {
      const id = `mtg-ref-${table}-${column}`;
      referenced.push(id);
      await card(id, 'mtg');
      await refer(table, column, id);
    }
  }
  for (const [table, columns] of Object.entries(CARD_JSON_COLUMNS)) {
    for (const column of columns) {
      const id = `tcgdex-en-ref-${table}-${column}`;
      referenced.push(id);
      await card(id, 'pokemon');
      await refer(table, column, JSON.stringify({ changed: { card_id: ['nothing', id] } }));
    }
  }

  // Cards no provider could give back, or that are searched without asking one.
  const irreplaceable = [['custom-my-card-1a2b', 'custom'], ['yugioh-123', 'yugioh'], ['riftbound-ogn-1', 'riftbound'],
    ['tcgplayer-5', 'pokemon'], ['base1-4', 'pokemon'], ['pokemontcgapi-9', 'pokemon'], ['pikachu', 'pokemon'],
    ['mtg-made-by-hand', 'custom'], ['lorcana-unmarked', 'pokemon']];
  for (const [id, game] of irreplaceable) await card(id, game);
  // Art somebody uploaded.
  await card('mtg-with-art', 'mtg');
  fs.mkdirSync(path.join(scratch, 'card-art'), { recursive: true });
  fs.writeFileSync(path.join(scratch, 'card-art', 'mtg-with-art.png'), 'art');

  const unused = [];
  for (const [prefix, game] of [['mtg-', 'mtg'], ['tcgdex-en-', 'pokemon'], ['lorcana-', 'lorcana']]) {
    for (let i = 0; i < 100; i++) {
      const id = `${prefix}unused-${i}`;
      unused.push(id);
      await card(id, game);
      await db.run(`INSERT INTO price_history (card_id, price) VALUES (?, 1)`, [id]);
      await db.run(`INSERT INTO tcgplayer_product (card_id, product_id, category_id) VALUES (?, ?, 1)`, [id, i]);
    }
  }
  await db.run(`INSERT INTO price_history (card_id, price) VALUES (?, 2)`, [referenced[0]]);
  await db.run(`INSERT INTO set_listings (game, language, set_id, card_ids) VALUES ('mtg', 'en', 'gone', ?), ('mtg', 'en', 'whole', ?)`,
    [JSON.stringify([referenced[0], 'mtg-unused-1']), JSON.stringify([referenced[0]])]);
  await db.run(`PRAGMA ignore_check_constraints = OFF`);

  const count = async () => (await db.get(`SELECT (SELECT COUNT(*) FROM card_cache) c, (SELECT COUNT(*) FROM price_history) p`));
  const live = await count();

  // The search index of the redesign: deleting a card must not run it.
  await db.run(`CREATE TABLE card_name_keys (id TEXT PRIMARY KEY)`);
  await db.run(`CREATE VIRTUAL TABLE card_name_fts USING fts5(name)`);
  await db.run(`CREATE TRIGGER card_cache_names_ad AFTER DELETE ON card_cache BEGIN
    INSERT INTO card_name_keys (id) VALUES (old.id); DELETE FROM card_name_fts WHERE name = old.name; END`);

  // Full copies first: nothing about these changes.
  const whole = await backup.createBackup({ complete: true });
  assert.strictEqual((await cardsIn(whole.file)).size, live.c, 'a complete backup holds every card');
  await pause();
  const snap = await backup.createPreMigrationBackup({ from: '1.0.0', to: '9.9.9' });
  assert.strictEqual((await cardsIn(snap.file)).size, live.c, 'and so does a pre-migration snapshot');
  await pause();

  // The smaller copy is on the disk before it takes its name, without the event
  // loop waiting for it.
  const events = [];
  const { renameSync, fsyncSync, promises: { open } } = fs;
  fs.promises.open = async (file, ...rest) => {
    const handle = await open(file, ...rest);
    const sync = handle.sync.bind(handle);
    handle.sync = async () => { await pause(); await sync(); events.push(`synced ${path.basename(String(file))}`); };
    return handle;
  };
  fs.renameSync = (from, to) => { events.push(`renamed ${path.basename(from)}`); return renameSync(from, to); };
  fs.fsyncSync = () => { throw new Error('a synchronous fsync freezes every request'); };
  let small;
  try {
    small = await backup.createBackup();
  } finally {
    fs.promises.open = open;
    fs.renameSync = renameSync;
    fs.fsyncSync = fsyncSync;
  }
  const renamed = events.findIndex(e => e.startsWith('renamed '));
  const made = events[renamed].slice('renamed '.length);
  assert.ok(events.slice(0, renamed).includes(`synced ${made}`), events.join(', '));

  const kept = await cardsIn(small.file);
  for (const id of referenced) assert.ok(kept.has(id), `${id} is referred to and stays`);
  for (const [id] of irreplaceable) assert.ok(kept.has(id), `${id} stays`);
  assert.ok(kept.has('mtg-with-art'), 'a card with uploaded art stays');
  assert.deepStrictEqual(unused.filter(id => kept.has(id)), [], 'the unused cards are left out');
  assert.deepStrictEqual((await read(small.file, `SELECT card_id FROM price_history`)).map(r => r.card_id), [referenced[0]]);
  assert.strictEqual((await read(small.file, `SELECT COUNT(*) n FROM tcgplayer_product`))[0].n, 0);
  assert.deepStrictEqual((await read(small.file, `SELECT set_id FROM set_listings`)).map(r => r.set_id), ['whole']);
  assert.deepStrictEqual(await read(small.file, `SELECT name FROM sqlite_master WHERE name LIKE 'card\\_name%' ESCAPE '\\' OR type = 'trigger'`), [],
    'the search index and its triggers are dropped, to be built again');
  assert.strictEqual((await read(small.file, `PRAGMA quick_check`))[0].quick_check, 'ok');
  assert.ok(small.size < whole.size);

  assert.deepStrictEqual(await count(), live, 'the live database keeps every card');
  assert.strictEqual((await db.get(`SELECT COUNT(*) n FROM card_name_keys`)).n, 0);

  // Whatever goes wrong, the whole copy is stored.
  const full = async (why) => {
    await pause();
    const { log, warn } = console;
    const said = [];
    console.log = console.warn = (...a) => said.push(a.join(' '));
    let meta;
    try { meta = await backup.createBackup(); } finally { Object.assign(console, { log, warn }); }
    assert.strictEqual((await cardsIn(meta.file)).size, live.c, why);
    assert.match(said.join('\n'), /kept the full copy/);
  };
  const { statfsSync, promises: { copyFile } } = fs;
  fs.statfsSync = () => ({ bavail: 1, bsize: 4096 });
  await full('a nearly full disk');
  fs.statfsSync = statfsSync;
  fs.promises.copyFile = async (a, b) => { fs.writeFileSync(b, 'half'); throw new Error('ENOSPC: no space left on device'); };
  await full('the disk fills while the working copy is written');
  fs.promises.copyFile = copyFile;
  await db.run(`CREATE TRIGGER card_cache_refuses BEFORE DELETE ON card_cache BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  await full('deleting fails');
  await db.run(`DROP TRIGGER card_cache_refuses`);
  assert.deepStrictEqual(fs.readdirSync(backup.BACKUP_DIR).filter(f => !f.endsWith('.bak')), [], 'no scratch files are left');

  // Asked for at the same moment, each gets the kind it asked for.
  await pause();
  const [a, b] = await Promise.all([backup.createBackup(), backup.createBackup({ complete: true })]);
  assert.notStrictEqual(a.file, b.file);
  assert.strictEqual((await cardsIn(b.file)).size, live.c);
  assert.ok((await cardsIn(a.file)).size < live.c);
}

main()
  .then(() => { console.log('PASS backuptrim'); db.dbConnection.close(() => fs.rmSync(scratch, { recursive: true, force: true })); })
  .catch(err => { console.error(err); db.dbConnection.close(() => process.exit(1)); });
