// Device mode as the app ships it, run once in Node: the bundled backend
// (src/device/generated/backend.js, made by `npm run build`) on the app's own SQLite adapter
// (src/utils/deviceSqlite.js). Under the adapter is node:sqlite answering the way the
// Capacitor plugin does on Android, so what this cannot tell is whether the plugin itself
// still works. It saves a card, restores a backup, and opens the database a second time.
//
//   node scripts/device-smoke.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createDeviceDriver } from '../src/utils/deviceSqlite.js';

// The calls deviceSqlite makes, over one file.
function plugin(file) {
  let db = null;
  const done = async () => ({});
  const count = () => db.prepare('SELECT total_changes() AS n').get().n;
  const tx = (sql) => async () => { db.exec(sql); return { changes: { changes: 0 } }; };
  return {
    checkConnectionsConsistency: done,
    createConnection: done,
    closeConnection: done,
    open: async () => { db = new DatabaseSync(file); },
    close: async () => { db.close(); },
    deleteDatabase: async () => { db.close(); rmSync(file, { force: true }); },
    beginTransaction: tx('BEGIN'),
    commitTransaction: tx('COMMIT'),
    rollbackTransaction: tx('ROLLBACK'),
    run: async ({ statement, values }) => {
      // Android refuses a statement that answers rows here (deviceSqlite.js).
      assert.ok(!/^\s*(SELECT|PRAGMA)\b/i.test(statement), `run() was given ${statement}`);
      if (!values.length) db.exec(statement);
      const before = count();
      if (values.length) db.prepare(statement).run(...values);
      const { id } = db.prepare('SELECT last_insert_rowid() AS id').get();
      return { changes: { changes: count() - before, lastId: Number(id) } };
    },
    query: async ({ statement, values }) => ({ values: db.prepare(statement).all(...values).map(row => ({ ...row })) }),
  };
}

async function open(file) {
  // Nothing here may reach a card provider or anybody else.
  globalThis.fetch = async (url) => { throw new Error(`no network in the smoke test: ${url}`); };
  net.Socket.prototype.connect = () => { throw new Error('no network in the smoke test'); };
  const bundle = new URL('../src/device/generated/backend.js', import.meta.url);
  const { default: backend } = await import(bundle.href);
  backend.setDriver(createDeviceDriver(plugin(file)));
  const { token } = await backend.start({ background: false });
  return async (method, url, body) => {
    const headers = { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) };
    const res = await backend.handle({ method, url, headers, body: body && JSON.stringify(body) });
    assert.ok(res.status < 300, `${method} ${url} answered ${res.status}: ${String(res.body).slice(0, 300)}`);
    return JSON.parse(res.body);
  };
}

const NAME = 'Smoke Test Card';
const holds = async (call) => JSON.stringify(await call('GET', '/api/collection')).includes(NAME);

async function first(file) {
  const call = await open(file);
  const made = await call('POST', '/api/custom-cards', { name: NAME, set_name: 'Smoke', number: '1' });
  const cardId = (made.card || made).id;
  await call('POST', '/api/collection', { card_id: cardId, game: 'custom' });
  assert.ok(await holds(call), 'the card was not saved');
  const backup = await call('GET', '/api/backup');
  const restored = await call('POST', '/api/backup/restore', { backup });
  assert.equal(restored.cards, 1, 'the backup did not restore the card');
  assert.ok(await holds(call), 'the card is gone after the restore');
}

const [step, file] = process.argv.slice(2);
if (step) {
  if (step === 'first') await first(file);
  else assert.ok(await holds(await open(file)), 'the card is gone after opening the database again');
  process.exit(0);     // the backend's timers would hold the process
}

const dir = mkdtempSync(join(tmpdir(), 'bindarr-device-smoke-'));
try {
  // One process each, as one launch of the app each: the second migrates a database that exists.
  for (const launch of ['first', 'again']) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), launch, join(dir, 'bindarr.db')], { stdio: 'inherit', timeout: 120000 });
    assert.equal(run.status, 0, `the ${launch} launch failed`);
  }
  console.log('Device mode: started, saved a card, restored a backup, opened again.');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
