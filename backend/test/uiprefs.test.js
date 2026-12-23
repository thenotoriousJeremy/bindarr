// Display preferences on the account (issue #220): games shown, default game and
// currency live in users.ui_prefs, so a second device shows the same ones.
//
// The real router and auth gate in this process. Plain node + assert.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-uiprefs-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const { generateSession } = require('../src/utils/authHelpers');
const { CURRENCIES } = require('../src/utils/uiPrefs');

let server;
async function cleanup() {
  if (server) {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

async function main() {
  await db.initDb();
  await db.initDb(); // the column is added once
  const addUser = async (name) => (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, ?, 'member', ?)`,
    [name, db.hashPassword(`${name}-password-1`), crypto.randomBytes(16).toString('hex')]
  )).lastID;
  const alice = await generateSession(await addUser('alice'));
  const bob = await generateSession(await addUser('bob'));

  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  const base = await new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
  const call = async (token, method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const save = (token, ui_prefs) => call(token, 'PUT', '/api/auth/settings', { ui_prefs });
  const me = async (token) => (await call(token, 'GET', '/api/auth/me')).json.user.ui_prefs;

  assert.strictEqual(await me(alice), null, 'never chosen');

  // The games with cards in the collection, each member's own: shown until they choose.
  const owned = async (token) => (await call(token, 'GET', '/api/auth/me')).json.user.owned_games;
  assert.deepStrictEqual(await owned(alice), []);
  const { id: aliceId } = await db.get(`SELECT id FROM users WHERE username = 'alice'`);
  for (const [id, game, list] of [['mtg-1', 'mtg', 'collection'], ['mtg-1', 'mtg', 'collection'], ['fab-1', 'fab', 'collection'], ['base1-4', 'pokemon', 'wishlist']]) {
    await db.run(`INSERT OR IGNORE INTO card_cache (id, name, game) VALUES (?, ?, ?)`, [id, id, game]);
    await db.run(`INSERT INTO collection (user_id, card_id, game, list_type) VALUES (?, ?, ?, ?)`, [aliceId, id, game, list]);
  }
  assert.deepStrictEqual((await owned(alice)).sort(), ['fab', 'mtg']);
  assert.deepStrictEqual(await owned(bob), []);

  // The look: a whole choice, of looks there are.
  const look = { mode: 'game', plain: 'device', one: 'lcars', games: { mtg: 'dark' } };
  assert.strictEqual((await save(alice, { look })).status, 200);
  assert.deepStrictEqual((await me(alice)).look, look);
  for (const bad of ['dark', { mode: 'x' }, { ...look, one: 'nope' }, { ...look, plain: 'grey' }, { ...look, games: { mtg: 'nope' } }, { ...look, games: { chess: 'dark' } }]) {
    assert.strictEqual((await save(alice, { look: bad })).status, 400, JSON.stringify(bad));
  }
  await save(alice, null);
  assert.strictEqual(await me(alice), null, 'reset');

  // Merged per key: saving one setting keeps the others.
  let r = await save(alice, { hidden_games: ['mtg', 'mtg'], shown_games: ['onepiece', 'riftbound'], default_game: 'onepiece' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.deepStrictEqual(r.json.user.ui_prefs, { hidden_games: ['mtg'], shown_games: ['onepiece', 'riftbound'], default_game: 'onepiece' });
  r = await save(alice, { currency: 'EUR' });
  const saved = { hidden_games: ['mtg'], shown_games: ['onepiece', 'riftbound'], default_game: 'onepiece', currency: 'EUR' };
  assert.deepStrictEqual(r.json.user.ui_prefs, saved);
  assert.deepStrictEqual(await me(alice), saved, 'and GET /me says the same');
  const login = await call('', 'POST', '/api/auth/login', { username: 'alice', password: 'alice-password-1' });
  assert.deepStrictEqual(login.json.user.ui_prefs, saved, 'as does a sign-in');
  assert.deepStrictEqual(login.json.user.owned_games.sort(), ['fab', 'mtg']);
  r = await call(alice, 'PUT', '/api/auth/settings', { share_locations: true });
  assert.deepStrictEqual(r.json.user.ui_prefs, saved, 'another setting leaves them alone');
  for (const currency of CURRENCIES) assert.strictEqual((await save(alice, { currency })).status, 200, currency);
  await save(alice, { currency: 'EUR' });
  console.log('PASS: ui_prefs saves and merges per key');

  for (const bad of [
    'EUR', [], 5, true,
    { theme: 'dark' },
    { currency: 'CHF' }, { currency: 'eur' },
    { default_game: 'chess' }, { default_game: ['mtg'] },
    { hidden_games: 'mtg' }, { hidden_games: ['chess'] }, { shown_games: [1] },
    { currency: 'GBP', hidden_games: ['chess'] },
    JSON.parse('{"__proto__": 1}'), { constructor: 'x' },
  ]) {
    r = await save(alice, bad);
    assert.strictEqual(r.status, 400, JSON.stringify(bad));
    assert.strictEqual(r.json.code, 'invalid_ui_prefs', JSON.stringify(bad));
    assert.ok(r.json.error);
  }
  r = await call(alice, 'PUT', '/api/auth/settings', { share_enabled: true, ui_prefs: { currency: 'CHF' } });
  assert.strictEqual(r.status, 400);
  assert.strictEqual((await db.get(`SELECT share_enabled FROM users WHERE username = 'alice'`)).share_enabled, 0, 'a refused save writes nothing');
  assert.deepStrictEqual(await me(alice), saved);
  console.log('PASS: bad ui_prefs are refused whole');

  // The tabs turned off, by the menu's own names; Home and Cards are not among them.
  r = await save(alice, { hidden_tabs: ['notes', 'sealed', 'notes'] });
  assert.deepStrictEqual(r.json.user.ui_prefs, { ...saved, hidden_tabs: ['notes', 'sealed'] });
  for (const hidden_tabs of [['collection'], ['dashboard'], ['pokemon'], 'notes', [1]]) assert.strictEqual((await save(alice, { hidden_tabs })).status, 400, JSON.stringify(hidden_tabs));
  assert.deepStrictEqual((await save(alice, { hidden_tabs: [] })).json.user.ui_prefs.hidden_tabs, [], 'none turned off is a choice too');
  await save(alice, { hidden_tabs: null });
  // A name this build does not know (a newer one's) is left out when read.
  await db.run(`UPDATE users SET ui_prefs = ? WHERE username = 'bob'`, [JSON.stringify({ hidden_tabs: ['notes', 'chess'], hidden_games: ['mtg', 'chess'], currency: 'EUR' })]);
  assert.deepStrictEqual(await me(bob), { hidden_games: ['mtg'], hidden_tabs: ['notes'], currency: 'EUR' });
  await save(bob, null);
  console.log('PASS: the tabs left off the menu');

  assert.strictEqual(await me(bob), null, 'one member\'s choices are not another\'s');
  await save(bob, { currency: 'JPY' });
  assert.deepStrictEqual(await me(bob), { currency: 'JPY' });
  assert.deepStrictEqual(await me(alice), saved);
  console.log('PASS: ui_prefs are per user');

  // Saves landing at once keep each other's keys.
  await save(bob, null);
  await Promise.all([save(bob, { currency: 'AUD' }), save(bob, { default_game: 'mtg' }), save(bob, { hidden_games: ['lorcana'] })]);
  assert.deepStrictEqual(await me(bob), { currency: 'AUD', default_game: 'mtg', hidden_games: ['lorcana'] });

  r = await save(alice, { default_game: null });
  assert.strictEqual('default_game' in r.json.user.ui_prefs, false, 'a null key is forgotten');
  r = await save(alice, null);
  assert.strictEqual(r.json.user.ui_prefs, null);
  assert.strictEqual((await db.get(`SELECT ui_prefs FROM users WHERE username = 'alice'`)).ui_prefs, null, 'null resets the column');
  console.log('PASS: ui_prefs reset');

  console.log('PASS: uiprefs.test.js');
}

main()
  .catch(err => {
    console.error('FAIL:', err.stack || err.message);
    process.exitCode = 1;
  })
  .finally(cleanup);
