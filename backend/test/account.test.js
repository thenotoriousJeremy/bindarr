// Deleting one's own account (routes/account.js): who has to prove what, who may not, and
// that nothing of it is left. Run: `node test/account.test.js`
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-account-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.BINDARR_DISABLE_FX_SYNC = '1';
process.env.ALLOW_REGISTRATION = 'true';

const express = require('express');
const db = require('../src/db');
const { generateSession, hashApiKey, hashPassword } = require('../src/utils/authHelpers');
const jpeg = require('./jpeg');

let server;

async function main() {
  await db.initDb();
  const { authenticateToken } = require('../src/middleware/auth');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/account', authenticateToken, require('../src/routes/account'));
  const base = await new Promise((resolve) => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`));
  });
  const call = async (method, url, token, body, headers = {}) => {
    const res = await fetch(base + url, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  const user = async (name, role, hash) => {
    const { lastID: id } = await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES (?, ?, ?, ?)`, [name, hash || await hashPassword(`${name}'s password`), role, `share-${name}`]);
    return { id, token: await generateSession(id) };
  };
  const boss = await user('boss', 'admin');
  const ash = await user('ash', 'member');
  const misty = await user('misty', 'member');
  const sso = await user('Sso', 'member', 'oidc_locked:abc');

  // Everything an account can leave behind that is not simply its own rows.
  const profile = require('../src/friends/profile');
  const people = require('../src/friends/people');
  for (const [who, name] of [[ash, 'Ash'], [misty, 'Misty']]) { await profile.turnOn(who.id, name); await profile.agree(who.id); }
  await profile.save(misty.id, { open_here: 1 });
  await people.ask(ash.id, misty.id);
  await require('../src/friends/pictures').set(ash.id, `${jpeg('ash')}`);
  await db.run(`INSERT INTO card_cache (id, name, game) VALUES ('c', 'Card', 'pokemon')`);
  await db.run(`INSERT INTO collection (card_id, user_id, list_type, game, quantity) VALUES ('c', ?, 'collection', 'pokemon', 1)`, [ash.id]);
  // Two cards of its own making, one of which misty has a copy of.
  for (const [id, holder] of [['custom-alone', ash], ['custom-shared', misty]]) {
    await db.run(`INSERT INTO card_cache (id, name, game, set_id, set_name) VALUES (?, ?, 'custom', 'custom-set', 'Mine')`, [id, id]);
    await db.run(`INSERT INTO custom_cards (card_id, created_by) VALUES (?, ?)`, [id, ash.id]);
    await db.run(`INSERT INTO collection (card_id, user_id, list_type, game, quantity) VALUES (?, ?, 'collection', 'custom', 1)`, [id, holder.id]);
  }
  await db.run(`UPDATE users SET api_key = ? WHERE id = ?`, [hashApiKey('bnd_ash'), ash.id]);

  assert.strictEqual((await call('DELETE', '/account')).status, 401);
  assert.strictEqual((await call('DELETE', '/account', 'bnd_ash', { password: "ash's password" })).status, 403, 'not with an API key');
  for (const wrong of [undefined, {}, { password: 'nope' }, { password: 5 }, { username: 'ash' }]) {
    const { status, body } = await call('DELETE', '/account', ash.token, wrong);
    assert.deepStrictEqual([status, body.code], [400, 'wrong_password']);
  }
  assert.strictEqual((await call('DELETE', '/account', boss.token, { password: "boss's password" })).body.code, 'last_admin');
  assert.ok(await db.get(`SELECT 1 FROM users WHERE id = ?`, [boss.id]));

  assert.strictEqual((await call('DELETE', '/account', ash.token, { password: "ash's password" })).status, 200);
  const { n: tables } = await db.get(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'`);
  assert.ok(tables > 20);
  for (const { name } of await db.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)) {
    const columns = (await db.all(`PRAGMA table_info(${name})`)).map(c => c.name);
    if (!columns.includes('user_id')) continue;
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM ${name} WHERE user_id = ?`, [ash.id])).n, 0, `nothing in ${name}`);
  }
  assert.deepStrictEqual(await db.all(`SELECT card_id, created_by FROM custom_cards`), [{ card_id: 'custom-shared', created_by: null }]);
  assert.strictEqual(await db.get(`SELECT 1 FROM card_cache WHERE id = 'custom-alone'`), undefined);
  assert.deepStrictEqual(await people.listFor(misty.id), [], 'and no friend who never answers');
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM friend_pictures`)).n, 0);
  assert.strictEqual((await call('GET', '/auth/me', ash.token)).status, 401);

  // Single sign-on has no password to ask for; the page is told.
  assert.strictEqual((await call('GET', '/auth/me', sso.token)).body.user?.sso_only ?? (await call('GET', '/auth/me', sso.token)).body.sso_only, true);
  assert.strictEqual((await call('DELETE', '/account', sso.token, { password: 'x' })).body.code, 'wrong_username');
  assert.strictEqual((await call('DELETE', '/account', sso.token, { username: ' sso ' })).status, 200);

  // The last one on the server may go, and it can be set up again.
  await require('../src/utils/deleteAccount').deleteAccount(misty.id);
  assert.strictEqual((await call('DELETE', '/account', boss.token, { password: "boss's password" })).status, 200);
  assert.strictEqual((await call('GET', '/auth/config')).body.setupRequired, true);

  // Behind a proxy on this machine that adds no header, the setup code is still asked for.
  assert.strictEqual((await call('GET', '/auth/config')).body.setupCodeRequired, false);
  assert.strictEqual((await call('GET', '/auth/config', null, null, { Origin: 'https://cards.example' })).body.setupCodeRequired, true);
  assert.strictEqual((await call('POST', '/auth/bootstrap', null, { password: 'long enough' }, { Origin: 'https://cards.example' })).body.code, 'setup_code_required');

  assert.strictEqual((await call('POST', '/auth/register', null, { username: 'fuckface', password: 'long enough' })).body.code, 'username_words');
  console.log('account: ok');
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (server) await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  await new Promise(resolve => db.dbConnection.close(() => resolve()));
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suffix, { force: true });
  process.exit(process.exitCode || 0);
});
