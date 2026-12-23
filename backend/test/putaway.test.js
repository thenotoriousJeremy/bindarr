// Where the cards that are in no container go, across all of them (utils/putAway),
// through the real storage router on a temp SQLite: which place is obvious, which cards
// are the owner's to choose for, and that filing them all writes what was shown. Also
// what GET /locations says each container holds.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-putaway-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');

let server;
let base;
let me;

async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

const api = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const place = async (name, type, { pages = 1, capacity = 9, sort = 'name-asc', game = 'any', rules = null, locked = 0, owner = me } = {}) => {
  const id = (await db.run(
    `INSERT INTO locations (name, type, sort_order, foil_sorting, game, rule_type, rule_config, locked, user_id) VALUES (?, ?, ?, 'normals_first', ?, ?, ?, ?, ?)`,
    [name, type, sort, game, rules ? 'compound' : 'any', rules && JSON.stringify(rules), locked, owner])).lastID;
  const comps = [];
  for (let i = 1; i <= pages; i++) comps.push((await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, ?, ?)`, [id, i, capacity])).lastID);
  return { id, comps };
};
const card = (id, name, { set = 'a', game = 'pokemon', price = 1, currency = 'USD', rarity = 'Common' } = {}) => db.run(
  `INSERT INTO card_cache (id, name, game, set_id, set_name, number, rarity, types, subtypes, price_trend, price_currency) VALUES (?, ?, ?, ?, ?, '1', ?, '[]', '[]', ?, ?)`,
  [id, name, game, set, `Set ${set}`, rarity, price, currency]);
const copy = async (cardId, { at = null, position = 0, owner = me, quantity = 1, grader = 'Raw', condition = 'Near Mint', list = 'collection' } = {}) => (await db.run(
  `INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, grader, list_type, location_id, compartment_id, position)
   VALUES (?, ?, ?, ?, 'Normal', 'English', ?, ?, ?, ?, ?)`,
  [cardId, owner, quantity, condition, grader, list, at && at.id, at && at.comps[0], position])).lastID;
const empty = async () => { await db.run('DELETE FROM collection'); await db.run('DELETE FROM compartments'); await db.run('DELETE FROM locations'); };
const ask = async (body = {}, query = '') => {
  const { status, body: answer } = await api('POST', `/locations/put-away${query}`, body);
  assert.strictEqual(status, 200, JSON.stringify(answer));
  return { ...answer, of: new Map(answer.cards.map(c => [c.entry.entry_id, c])) };
};

async function main() {
  await db.initDb();
  const user = (name) => db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES (?, ?, 'member', ?)`, [name, db.hashPassword('x'), `share-${name}`]);
  me = (await user('me')).lastID;
  const other = (await user('other')).lastID;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: me, role: 'member' }; next(); });
  app.use('/api', require('../src/routes/storage'));
  base = await new Promise(resolve => { server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`)); });

  await card('a1', 'Abra');
  await card('a2', 'Bulbasaur');
  await card('a3', 'Caterpie');
  await card('b1', 'Dratini', { set: 'b' });
  await card('r1', 'Eevee', { set: 'c', rarity: 'Rare', price: 10 });
  await card('m1', 'Forest', { set: 'z', game: 'mtg', price: 2, currency: 'EUR' });

  // The set decides between two that would both take it, and what is already there is
  // named as its neighbours.
  await empty();
  const first = await place('First', 'Binder');
  const second = await place('Second', 'Box', { capacity: 100 });
  await copy('a1', { at: first, position: 1000 });
  await copy('a3', { at: first, position: 2000 });
  await copy('b1', { at: second, position: 1000 });
  const bulb = await copy('a2');
  const dratini = await copy('b1');
  const eevee = await copy('r1');
  let got = await ask();
  assert.strictEqual(got.obvious, 2);
  assert.strictEqual(got.of.get(bulb).recommended.location_id, first.id);
  assert.strictEqual(got.of.get(bulb).recommended.location_name, 'First');
  assert.strictEqual(got.of.get(bulb).recommended.after.name, 'Abra');
  assert.strictEqual(got.of.get(bulb).recommended.before.name, 'Caterpie');
  assert.strictEqual(got.of.get(dratini).recommended.location_id, second.id);
  assert.strictEqual(got.of.get(eevee).recommended, null, 'a set neither holds is a choice');
  assert.deepStrictEqual(got.of.get(eevee).choices, [first.id, second.id]);
  console.log('PASS: a card goes with its set, and is a choice when nothing says where');

  // Rules beat the set; a full container, a locked one, a deck box and another user's
  // are no obvious place.
  const rares = await place('Rares', 'Toploader Binder', { rules: [{ field: 'rarity', operator: 'equals', value: 'Rare', action: 'include' }] });
  await place('Locked', 'Box', { locked: 1 });
  const deck = await place('Deck', 'Deck Box', { capacity: 60 });
  await place('Not mine', 'Box', { owner: other });
  got = await ask({ entry_ids: [eevee] });
  assert.strictEqual(got.cards.length, 1);
  assert.strictEqual(got.of.get(eevee).recommended.location_id, rares.id);
  assert.deepStrictEqual(got.of.get(eevee).choices, [first.id, second.id, rares.id, deck.id]);
  console.log('PASS: rules decide, and only places that can take the card are offered');

  // Slabs go in the slab box and nothing else does.
  const slabs = await place('Slabs', 'Graded Slab Box', { capacity: 20 });
  const slab = await copy('a1', { grader: 'PSA' });
  got = await ask();
  assert.strictEqual(got.of.get(slab).recommended.location_id, slabs.id);
  assert.ok(!got.of.get(bulb).choices.includes(slabs.id));
  console.log('PASS: graded cards, and only those, go in a slab box');

  // Two cards, one pocket: the second is not promised it.
  await empty();
  const tiny = await place('Tiny', 'Binder', { capacity: 1 });
  const one = await copy('a1');
  const two = await copy('a2');
  got = await ask();
  assert.strictEqual(got.of.get(one).recommended.location_id, tiny.id);
  assert.strictEqual(got.of.get(two).recommended, null);
  assert.deepStrictEqual(got.of.get(two).choices, []);
  console.log('PASS: a place is promised once');

  // Only a pile of the reader's own loose cards, of the games asked for.
  await empty();
  const box = await place('Box', 'Box', { capacity: 100 });
  const pokemon = await copy('a1');
  const magic = await copy('m1');
  const filed = await copy('a2', { at: box, position: 1000 });
  const wanted = await copy('a3', { list: 'wishlist' });
  const theirs = await copy('a1', { owner: other });
  got = await ask({}, '?games=pokemon');
  assert.deepStrictEqual(got.cards.map(c => c.entry.entry_id), [pokemon]);
  got = await ask({ entry_ids: [filed, wanted, theirs, magic, magic] });
  assert.deepStrictEqual(got.cards.map(c => c.entry.entry_id), [magic]);
  assert.strictEqual((await api('POST', '/locations/put-away', { entry_ids: 'x' })).status, 400);
  assert.strictEqual((await api('POST', '/locations/put-away?game=chess', {})).status, 400);
  console.log('PASS: only the loose cards asked for are placed');

  // All at once writes them, densely, and leaves the rest.
  const all = await api('POST', '/locations/put-away/all?games=pokemon', {});
  assert.deepStrictEqual(all.body, { filed: 1, total: 1, entry_ids: [pokemon] });
  const rows = await db.all('SELECT id, position FROM collection WHERE location_id = ? ORDER BY position', [box.id]);
  assert.deepStrictEqual(rows, [{ id: pokemon, position: 1000 }, { id: filed, position: 2000 }]);
  assert.strictEqual((await db.get('SELECT location_id FROM collection WHERE id = ?', [magic])).location_id, null);
  assert.strictEqual((await db.get('SELECT location_id FROM collection WHERE id = ?', [theirs])).location_id, null);
  console.log('PASS: putting them all away writes what was shown');

  // One copy into one container, and nobody else's.
  const spot = await api('POST', `/locations/${box.id}/recommend`, { entry_id: magic });
  assert.strictEqual(spot.body.after.name, 'Bulbasaur');
  assert.strictEqual((await api('POST', `/locations/${box.id}/recommend`, { entry_id: theirs })).status, 404);
  console.log('PASS: a copy can be placed in a container of choice');

  // What each container holds: copies by game, worth by currency and condition.
  await db.run('UPDATE collection SET location_id = ?, compartment_id = ?, position = 3000, quantity = 3 WHERE id = ?', [box.id, box.comps[0], magic]);
  await copy('r1', { at: box, position: 4000, grader: 'PSA' });
  const held = (await api('GET', '/locations')).body.find(l => l.id === box.id);
  assert.deepStrictEqual(held.games, { pokemon: 3, mtg: 3 });
  assert.strictEqual(held.copies, 6);
  assert.deepStrictEqual(held.worth, { USD: 12, EUR: 6 });
  const bare = await place('Bare', 'Box');
  const nothing = (await api('GET', '/locations')).body.find(l => l.id === bare.id);
  assert.deepStrictEqual([nothing.copies, nothing.games, nothing.worth], [0, {}, {}]);
  console.log('PASS: GET /locations tells what each one holds and is worth');
}

main().catch(err => { console.error(err); process.exitCode = 1; }).finally(cleanup);
