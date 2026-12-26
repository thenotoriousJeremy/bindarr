// A one-time backfill lands with the column it fills, or neither does: a start
// stopped between the two would otherwise skip the backfill for good.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const file = path.join(os.tmpdir(), `bindarr-backfillatomic-${process.pid}.db`);

// A process of its own per step: connection.js opens one database per process.
function inDb(body) {
  const script = `
    const db = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'db'))});
    (async () => { ${body} })().then((out) => process.stdout.write('RESULT ' + JSON.stringify(out ?? null) + '\\n', () => process.exit(0)))
      .catch((err) => { console.error(err.message); process.exit(1); });`;
  const { status, stdout } = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, DB_PATH: file }, encoding: 'utf8' });
  return { ok: status === 0, out: status === 0 ? JSON.parse(/^RESULT (.*)$/m.exec(stdout)[1]) : null };
}

const boot = 'await db.initDb();';
const columns = () => inDb(`await db.opened; return (await db.all('PRAGMA table_info(card_cache)')).map(c => c.name);`).out;

try {
  assert.ok(inDb(`${boot}
    await db.run("INSERT INTO card_cache (id, name, game) VALUES ('mtg-1', 'One', 'mtg')");
    await db.run('ALTER TABLE card_cache DROP COLUMN price_source');
    await db.run("CREATE TRIGGER stop_backfill BEFORE UPDATE ON card_cache BEGIN SELECT RAISE(ABORT, 'stopped'); END");`).ok);

  assert.strictEqual(inDb(boot).ok, false, 'the backfill is refused, so the start fails');
  assert.ok(!columns().includes('price_source'), 'and the column is not left behind');

  assert.ok(inDb(`await db.run('DROP TRIGGER stop_backfill');`).ok);
  const after = inDb(`${boot} return db.get("SELECT price_source FROM card_cache WHERE id = 'mtg-1'");`);
  assert.deepStrictEqual(after.out, { price_source: 'scryfall' });
} finally {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(file + suffix); } catch { /* already gone */ }
  }
}
console.log('backfillatomic: all assertions passed');
