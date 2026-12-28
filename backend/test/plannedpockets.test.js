// Cards planned into pockets of a binder arranged by hand (#257, routes/plannedPockets,
// utils/plannedPockets): filing keeps the pocket for its card and puts the card there,
// moves and swaps carry plans along, nothing removes a plan by itself, and plans come
// back from the trash and from a backup.
//
// No framework — plain node + assert, a real temporary database. Run:
// `node test/plannedpockets.test.js`
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-plannedpockets-${process.pid}.db`);
const cleanUp = () => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* not there */ } } };
cleanUp();
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');

let server;
let base;
let ann;
let ben;

async function call(method, url, { as = ann, body } = {}) {
  const res = await fetch(base + url, { method, headers: { 'x-user': String(as), 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function ok(...args) {
  const res = await call(...args);
  assert.ok(res.status < 300, `${args[0]} ${args[1]}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}
const insert = async (sql, params) => (await db.run(sql, params)).lastID;

const copy = (card, place = {}, user = ann) => insert(
  `INSERT INTO collection (card_id, user_id, location_id, compartment_id, position, list_type) VALUES (?, ?, ?, ?, ?, 'collection')`,
  [card, user, place.location_id ?? null, place.compartment_id ?? null, place.position ?? 0]
);
async function binder(name, { pages = 2, capacity = 4, sort = 'custom' } = {}) {
  const id = await insert(`INSERT INTO locations (name, type, sort_order, user_id) VALUES (?, 'Binder', ?, ?)`, [name, sort, ann]);
  await db.createCompartments(id, pages, capacity);
  return { id, pages: (await db.all(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx`, [id])).map(c => c.id) };
}
const at = (b, page, pocket) => ({ location_id: b.id, compartment_id: b.pages[page], position: pocket * 1000 });
const where = async (entry) => {
  const r = await db.get(`SELECT compartment_id, position FROM collection WHERE id = ?`, [entry]);
  return r.compartment_id == null ? null : [r.compartment_id, r.position / 1000];
};
const plans = async (b) => (await ok('GET', `/api/planned-pockets?location_id=${b.id}`)).plans
  .map(p => [p.card_id, b.pages.indexOf(p.compartment_id), p.pocket]);
const plan = (b, page, pocket, card, as) => call('PUT', '/api/planned-pockets', { as, body: { compartment_id: b.pages[page], pocket, card_id: card } });
const putAway = (b, ids) => ok('POST', `/api/locations/${b.id}/apply-all`, { body: { entry_ids: ids } });
const clear = async () => {
  for (const table of ['planned_pockets', 'collection', 'locations', 'card_lists', 'trash_items']) await db.run(`DELETE FROM ${table}`);
};

async function testFiling() {
  const b = await binder('Doctors');
  assert.strictEqual((await plan(b, 0, 1, 'c1')).status, 200);
  assert.strictEqual((await plan(b, 0, 3, 'c2')).status, 200);

  // Other cards are filed around the planned pockets; the planned card goes into its own.
  const [other, other2, mine] = [await copy('c3'), await copy('c3'), await copy('c2')];
  await putAway(b, [other, other2, mine]);
  assert.deepStrictEqual(await where(other), [b.pages[0], 2]);
  assert.deepStrictEqual(await where(other2), [b.pages[0], 4], 'pockets 1 and 3 are kept');
  assert.deepStrictEqual(await where(mine), [b.pages[0], 3]);
  assert.strictEqual((await plans(b)).length, 2, 'a filled plan is remembered');

  // A second copy does not take the other card's pocket, and a page of kept pockets is full.
  const second = await copy('c2');
  await putAway(b, [second]);
  assert.deepStrictEqual(await where(second), [b.pages[1], 1]);

  // Adding straight into the binder obeys plans too.
  const { placeCopies } = require('../src/utils/collectionHelpers');
  const { placements } = await placeCopies({ locationId: b.id, userId: ann, copies: [{ card_id: 'c1' }] });
  assert.deepStrictEqual([placements[0].compartment_id, placements[0].position], [b.pages[0], 1000]);

  // Put away across all binders: the planned pocket makes this one the obvious place.
  await binder('Other');
  const loose = await copy('c1');
  const { cards } = await ok('POST', '/api/locations/put-away', { body: { entry_ids: [loose] } });
  assert.strictEqual(cards[0].recommended.location_id, b.id);
  assert.strictEqual(cards[0].recommended.position, 1000);

  // Changing a copy's page by hand takes the first pocket nothing is planned for.
  await db.run(`DELETE FROM collection`);
  const elsewhere = await copy('c3', at(b, 1, 1));
  await ok('PUT', `/api/collection/${elsewhere}`, { body: { compartment_id: b.pages[0] } });
  assert.deepStrictEqual(await where(elsewhere), [b.pages[0], 2]);

  // A binder that sorts itself keeps its plans, and files without them.
  await db.run(`UPDATE locations SET sort_order = 'name-asc' WHERE id = ?`, [b.id]);
  await db.run(`DELETE FROM collection`);
  const sorted = await copy('c3');
  await putAway(b, [sorted]);
  assert.deepStrictEqual(await where(sorted), [b.pages[0], 1]);
  assert.strictEqual((await plans(b)).length, 2);
  await clear();
}

async function testPlanning() {
  const b = await binder('A');
  const x = await copy('c3', at(b, 0, 2));
  assert.strictEqual((await plan(b, 0, 2, 'c1')).status, 409, 'not on a pocket with a card');
  assert.strictEqual((await plan(b, 0, 5, 'c1')).status, 400, 'not past the page');
  assert.strictEqual((await plan(b, 0, 1, 'nope')).status, 404);
  assert.strictEqual((await plan(b, 0, 1, 'c1', ben)).status, 404, "not on somebody else's binder");
  assert.strictEqual((await call('GET', `/api/planned-pockets?location_id=${b.id}`, { as: ben })).status, 404);
  const sorted = await binder('S', { sort: 'name-asc' });
  assert.strictEqual((await plan(sorted, 0, 1, 'c1')).body.code, 'plan_not_by_hand');

  const first = (await plan(b, 0, 1, 'c1')).body;
  assert.strictEqual((await call('DELETE', `/api/planned-pockets/${first.id}`, { as: ben })).status, 404);
  await plan(b, 0, 1, 'c2');
  assert.deepStrictEqual(await plans(b), [['c2', 0, 1]], 'replaced');

  // The choices: wishlist cards, with where each is held and planned.
  const list = await insert(`INSERT INTO card_lists (user_id, name, kind) VALUES (?, 'Wants', 'wishlist')`, [ann]);
  await db.run(`INSERT INTO card_list_items (list_id, card_id) VALUES (?, 'c2'), (?, 'c3')`, [list, list]);
  const { cards } = await ok('GET', `/api/planned-pockets/choices?location_id=${b.id}`);
  assert.deepStrictEqual(cards.map(c => [c.card_id, c.in, c.planned]).sort(), [['c2', [], ['A']], ['c3', ['A'], []]]);

  // Off the wishlist, the plan stays.
  await db.run(`DELETE FROM card_list_items`);
  assert.deepStrictEqual(await plans(b), [['c2', 0, 1]]);
  await db.run(`DELETE FROM collection WHERE id = ?`, [x]);
  await clear();
}

async function testMoves() {
  let b = await binder('M');
  const planId = async (card) => (await db.get(`SELECT id FROM planned_pockets WHERE card_id = ?`, [card])).id;
  const move = (card, page, pocket) => planId(card).then(id => call('POST', `/api/planned-pockets/${id}/move`, { body: { compartment_id: b.pages[page], pocket } }));
  const place = (entry, page, pocket, body = {}) => ok('POST', `/api/collection/${entry}/place`, { body: { compartment_id: b.pages[page], slot: pocket, ...body } });

  await plan(b, 0, 1, 'c1');
  await plan(b, 0, 2, 'c2');
  await move('c1', 1, 4);
  assert.deepStrictEqual(await plans(b), [['c2', 0, 2], ['c1', 1, 4]]);
  await move('c1', 0, 2);
  assert.deepStrictEqual(await plans(b), [['c2', 1, 4], ['c1', 0, 2]].sort((a, z) => a[1] - z[1]), 'two plans swap');

  // A plan dropped on a card: they trade places.
  const x = await copy('c3', at(b, 0, 1));
  await move('c1', 0, 1);
  assert.deepStrictEqual(await where(x), [b.pages[0], 2]);
  assert.deepStrictEqual(await plans(b), [['c1', 0, 1], ['c2', 1, 4]]);
  // And a card dropped on a plan, the same.
  await place(x, 0, 1);
  assert.deepStrictEqual(await where(x), [b.pages[0], 1]);
  assert.deepStrictEqual(await plans(b), [['c1', 0, 2], ['c2', 1, 4]]);

  // A card moved into the pocket planned for it fills it.
  const mine = await copy('c1', at(b, 0, 3));
  await place(mine, 0, 2);
  assert.deepStrictEqual(await plans(b), [['c1', 0, 2], ['c2', 1, 4]]);
  // Then the plan goes where the card goes.
  await place(mine, 0, 4);
  assert.deepStrictEqual(await plans(b), [['c1', 0, 4], ['c2', 1, 4]]);
  await place(mine, 0, 1, { swap_with: x });
  assert.deepStrictEqual(await plans(b), [['c1', 0, 1], ['c2', 1, 4]]);
  await ok('PUT', `/api/collection/${mine}`, { body: { compartment_id: b.pages[1] } });
  assert.deepStrictEqual(await plans(b), [['c1', 1, 1], ['c2', 1, 4]]);

  await clear();

  // Another card put on a planned pocket covers the plan, which waits under it.
  b = await binder('N');
  await plan(b, 0, 1, 'c2');
  const cover = await copy('c3');
  await place(cover, 0, 1);
  assert.deepStrictEqual(await plans(b), [['c2', 0, 1]], 'a card from Unsorted covers it');
  await place(cover, 0, 3);
  assert.deepStrictEqual(await plans(b), [['c2', 0, 1]], 'and it stays where it was planned');
  // Moved there from a pocket, the two trade places instead.
  await place(cover, 0, 1);
  assert.deepStrictEqual(await plans(b), [['c2', 0, 3]]);
  // A plan cannot move onto a pocket that hides another.
  await plan(b, 1, 1, 'c2');
  await place(await copy('c3'), 1, 1);
  await plan(b, 0, 2, 'c1');
  assert.strictEqual((await move('c1', 1, 1)).body.code, 'pocket_planned');
  await clear();

  // Between binders, a card goes only where its game is allowed, both ways.
  const near = await binder('Near');
  const far = await binder('Far');
  const { game } = await db.get(`SELECT game FROM card_cache WHERE id = 'c1'`);
  await plan(near, 0, 1, 'c1');
  await db.run(`UPDATE locations SET game = 'lorcana' WHERE id = ?`, [far.id]);
  const across = async () => call('POST', `/api/planned-pockets/${await planId('c1')}/move`, { body: { compartment_id: far.pages[0], pocket: 1 } });
  assert.strictEqual((await across()).body.code, 'plan_not_allowed');
  await db.run(`UPDATE locations SET game = ? WHERE id = ?`, [game, far.id]);
  assert.strictEqual((await across()).status, 200);
  await clear();
}

async function testTrashAndBackup() {
  const b = await binder('T');
  await plan(b, 0, 1, 'c1');
  await plan(b, 1, 2, 'c2');
  const both = [['c1', 0, 1], ['c2', 1, 2]];

  const { trash_batch: page } = await ok('POST', `/api/locations/${b.id}/shrink`, { body: { count: 1 } });
  assert.deepStrictEqual(await plans(b), [['c1', 0, 1]]);
  await ok('POST', `/api/collection/trash/${page}/restore`);
  assert.deepStrictEqual(await plans(b), both);

  const { trash_batch: batch } = await ok('DELETE', `/api/locations/${b.id}`);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM planned_pockets`)).n, 0);
  await ok('POST', `/api/collection/trash/${batch}/restore`);
  assert.deepStrictEqual(await plans(b), both);

  const backup = await ok('GET', '/api/backup');
  assert.strictEqual(backup.data.planned_pockets.length, 2);
  assert.ok(backup.data.card_cache.some(c => c.id === 'c1'), 'the planned cards travel along');
  await db.run(`DELETE FROM planned_pockets`);
  await ok('POST', '/api/backup/restore', { body: { backup } });
  const restored = await db.all(
    `SELECT p.card_id, p.pocket, p.user_id, l.name FROM planned_pockets p
       JOIN compartments cp ON cp.id = p.compartment_id JOIN locations l ON l.id = cp.location_id ORDER BY p.pocket`);
  assert.deepStrictEqual(restored, [{ card_id: 'c1', pocket: 1, user_id: ann, name: 'T' }, { card_id: 'c2', pocket: 2, user_id: ann, name: 'T' }]);

  // An account's plans go with it.
  await db.run(`DELETE FROM users WHERE id = ?`, [ann]);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM planned_pockets`)).n, 0);
}

(async () => {
  await db.initDb();
  ann = await insert(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('ann', 'x', 'admin', 'a')`, []);
  ben = await insert(`INSERT INTO users (username, password_hash, share_token) VALUES ('ben', 'x', 'b')`, []);
  for (const id of ['c1', 'c2', 'c3']) await db.run(`INSERT INTO card_cache (id, name, game) VALUES (?, ?, 'mtg')`, [id, `Card ${id}`]);

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => {
    const id = Number(req.headers['x-user']);
    req.user = { id, role: id === ann ? 'admin' : 'user' };
    next();
  });
  app.use('/api/collection/trash', require('../src/routes/trash'));
  for (const name of ['collection', 'storage', 'plannedPockets', 'backup']) app.use('/api', require(`../src/routes/${name}`));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;

  await testFiling();
  await testPlanning();
  await testMoves();
  await testTrashAndBackup();
  console.log('plannedpockets.test.js: all passed');
})().catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => {
    server?.close();
    await new Promise(resolve => db.dbConnection.close(() => resolve()));
    cleanUp();
  });
