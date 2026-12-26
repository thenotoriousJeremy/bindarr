// How db/connection.js configures the connection. `synchronous = NORMAL` saves the
// disk sync on every commit, and is only safe from corruption in WAL mode, so it
// must follow the journal mode SQLite actually granted rather than the one asked
// for. An in-memory database cannot do WAL, which is what a disk that refuses it
// looks like from here.
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');
const { spawnSync } = require('child_process');

const NORMAL = 1;
const FULL = 2;

// Each case needs a connection of its own, and connection.js opens one per process.
function pragmasOf(dbPath, env = {}) {
  const script = `
    const db = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'db'))});
    (async () => {
      await db.initDb();
      const read = async (name) => Object.values(await db.get('PRAGMA ' + name))[0];
      const out = {};
      for (const name of ['journal_mode', 'synchronous', 'foreign_keys', 'busy_timeout', 'cache_size']) out[name] = await read(name);
      process.stdout.write('RESULT ' + JSON.stringify(out) + '\\n', () => process.exit(0));
    })().catch((err) => { console.error(err); process.exit(1); });`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ['-e', script], {
    env: { ...process.env, SQLITE_CACHE_MB: '', DB_PATH: dbPath, ...env }, encoding: 'utf8',
  });
  assert.strictEqual(status, 0, stderr);
  return JSON.parse(/^RESULT (.*)$/m.exec(stdout)[1]);
}

const file = path.join(os.tmpdir(), `bindarr-dbpragmas-${process.pid}.db`);
try {
  const onDisk = pragmasOf(file);
  assert.deepStrictEqual(onDisk, { journal_mode: 'wal', synchronous: NORMAL, foreign_keys: 1, busy_timeout: 5000, cache_size: -64 * 1024 });
  assert.strictEqual(pragmasOf(file, { SQLITE_CACHE_MB: '8' }).cache_size, -8 * 1024);

  const noWal = pragmasOf(':memory:');
  assert.strictEqual(noWal.journal_mode, 'memory', 'this database cannot be in WAL mode, which is the point of the case');
  assert.strictEqual(noWal.synchronous, FULL, 'without WAL every commit still waits for the disk');
  assert.strictEqual(noWal.foreign_keys, 1);
} finally {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(file + suffix); } catch { /* already gone */ }
  }
}
console.log('dbpragmas: all assertions passed');
