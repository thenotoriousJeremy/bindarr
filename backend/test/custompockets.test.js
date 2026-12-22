// A binder that keeps each card in its pocket (sort_order 'custom', what new
// binders start as). The rule under test: a card already in a pocket never moves
// because another one was added or removed. Through the real storage and
// collection routes on a temp SQLite: gaps, several cards at once, quantity
// changes, filing in bulk and one at a time, page rules, category pages, locked
// pages, stacking, fixed slots, a full binder, and both kinds of binder.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

// A folder of its own: the upgrade case below leaves a pre-upgrade snapshot in it.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-custompockets-'));
process.env.DB_PATH = path.join(scratch, 'pockets.db');
delete process.env.BACKUP_DIR;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const scryfallApi = require('../src/scryfallApi');

let server;
let base;
let userId;

async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  fs.rmSync(scratch, { recursive: true, force: true });
}

function startApp() {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: userId, role: 'admin' }; next(); });
  app.use('/api', require('../src/routes/storage'));
  app.use('/api', require('../src/routes/collection'));
  return new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`));
  });
}

const api = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const ok = async (method, url, body) => {
  const res = await api(method, url, body);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

let n = 0;
async function card(name = `Card ${++n}`, extra = {}) {
  const id = `mtg-p${++n}`;
  await db.run(`INSERT INTO card_cache (id, name, game, language, price_trend, set_id, set_name, number, types) VALUES (?, ?, 'mtg', 'English', 1, ?, ?, ?, ?)`,
    [id, name, extra.set_id || 'abc', extra.set_name || 'Abc', extra.number || '1', JSON.stringify(extra.types || [])]);
  return id;
}

// A binder made through the API, as the app makes one: no sort_order sent.
async function binder(name, { type = 'Binder', pages = 2, capacity = 9, ...fields } = {}) {
  const { id } = await ok('POST', '/locations', { name, type, compartmentPlan: { count: pages, capacity }, ...fields });
  const ids = (await db.all(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx`, [id])).map(c => c.id);
  return { id, pages: ids };
}

// A copy put straight into a pocket (null: Unsorted).
async function copy(cardId, at = null, pocket = 0) {
  const locationId = at ? (await db.get(`SELECT location_id FROM compartments WHERE id = ?`, [at])).location_id : null;
  return (await db.run(`INSERT INTO collection (card_id, user_id, location_id, compartment_id, position, game) VALUES (?, ?, ?, ?, ?, 'mtg')`,
    [cardId, userId, locationId, at, pocket * 1000])).lastID;
}

// Where every copy in a container is, as { id: 'page:pocket' }.
async function layout(container) {
  const rows = await db.all(`SELECT id, compartment_id, position FROM collection WHERE location_id = ?`, [container.id]);
  return Object.fromEntries(rows.map(r => [r.id, `${container.pages.indexOf(r.compartment_id) + 1}:${r.position / 1000}`]));
}
const at = async (id) => {
  const r = await db.get(`SELECT compartment_id, position, location_id FROM collection WHERE id = ?`, [id]);
  return { compartment_id: r.compartment_id, location_id: r.location_id, pocket: r.position / 1000 };
};
// Every copy that was there before is exactly where it was.
function unmoved(before, after, message) {
  for (const [id, where] of Object.entries(before)) {
    if (id in after) assert.strictEqual(after[id], where, `${message}: copy ${id} moved from ${where} to ${after[id]}`);
  }
}
// No two different cards share a pocket.
async function onePerPocket(container, message) {
  const rows = await db.all(`SELECT compartment_id, position, COUNT(DISTINCT card_id) AS n FROM collection WHERE location_id = ? GROUP BY compartment_id, position`, [container.id]);
  assert.ok(rows.every(r => r.n === 1), `${message}: two cards in one pocket ${JSON.stringify(rows.filter(r => r.n > 1))}`);
}
async function reset() {
  await db.run(`DELETE FROM collection`);
  await db.run(`DELETE FROM locations`);
}

async function gapsAndAdds(type) {
  await reset();
  const b = await binder(`Gaps ${type}`, { type, capacity: 4 });
  const [p1, p2] = b.pages;
  const first = await copy(await card('Zulu'), p1, 1);
  const third = await copy(await card('Alpha'), p1, 3);
  const far = await copy(await card('Mike'), p2, 2);
  let before = await layout(b);

  const added = await ok('POST', '/collection', { card_id: await card('Bravo'), location_id: b.id });
  assert.deepStrictEqual(await at(added.id), { compartment_id: p1, location_id: b.id, pocket: 2 }, `${type}: a new card takes the first empty pocket`);
  unmoved(before, await layout(b), `${type}: adding one`);

  // Several at once, spilling over the gaps onto the next page.
  before = await layout(b);
  await ok('POST', '/collection', { card_id: await card('Charlie'), location_id: b.id, quantity: 3 });
  const after = await layout(b);
  unmoved(before, after, `${type}: adding three`);
  const fresh = Object.keys(after).filter(id => !(id in before)).map(id => after[id]).sort();
  assert.deepStrictEqual(fresh, ['1:4', '2:1', '2:3'], `${type}: three copies take the three next empty pockets`);
  await onePerPocket(b, type);

  // Removing leaves the gap; the next add fills it.
  before = await layout(b);
  await ok('DELETE', `/collection/${first}`);
  unmoved(before, await layout(b), `${type}: removing one`);
  await ok('PUT', `/collection/${third}`, { location_id: null });
  unmoved(before, await layout(b), `${type}: taking one out to Unsorted`);
  const again = await ok('POST', '/collection', { card_id: await card('Delta'), location_id: b.id });
  assert.strictEqual((await at(again.id)).pocket, 1, `${type}: the freed pocket is handed out again`);
  assert.strictEqual((await at(far)).pocket, 2);
  // Both kinds of binder have pages, and a first page is the kind's own size.
  const rows = (await ok('GET', `/collection?location_id=${b.id}`)).filter(r => r.entry_id === far);
  assert.deepStrictEqual(rows.map(r => [r.sub_location, r.compartment_display_label]), [['Page 2', 'Page 2']], `${type}: pages, not rows`);
  const bare = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Bare', ?, ?)`, [type, userId])).lastID;
  assert.strictEqual((await ok('POST', `/locations/${bare}/compartments`, {})).capacity, type === 'Binder' ? 9 : 4, `${type}: a first page`);
  console.log(`PASS: ${type}: gaps stay, new cards take empty pockets, nothing already filed moves`);
}

async function quantityChanges() {
  await reset();
  const b = await binder('Quantity');
  const [p1] = b.pages;
  const id = await copy(await card('Echo'), p1, 2);
  const other = await copy(await card('Foxtrot'), p1, 3);
  let before = await layout(b);
  await ok('PUT', `/collection/${id}`, { quantity: 3 });
  unmoved(before, await layout(b), 'raising a quantity');
  await onePerPocket(b, 'raising a quantity');
  before = await layout(b);
  await ok('PUT', `/collection/${id}`, { quantity: 1 });
  unmoved(before, await layout(b), 'lowering a quantity');
  assert.strictEqual((await at(other)).pocket, 3);
  console.log('PASS: changing a quantity fills empty pockets and moves nothing');
}

async function filingInBulk() {
  await reset();
  const b = await binder('Bulk', { capacity: 4 });
  const [p1, p2] = b.pages;
  await copy(await card('Kept A'), p1, 2);
  await copy(await card('Kept B'), p2, 4);
  const loose = [];
  for (let i = 0; i < 4; i++) loose.push(await copy(await card()));

  // Sort & File: what the walkthrough proposes is what filing all of them does.
  const recs = await ok('POST', `/locations/${b.id}/recommend-batch`, { entry_ids: loose });
  assert.deepStrictEqual(recs.map(r => [r.recommended.compartment_id, r.recommended.position / 1000]),
    [[p1, 1], [p1, 3], [p1, 4], [p2, 1]], 'each card is offered the next empty pocket');

  let before = await layout(b);
  await ok('POST', `/locations/${b.id}/apply-all`, { entry_ids: loose });
  unmoved(before, await layout(b), 'filing all');
  assert.deepStrictEqual(await Promise.all(loose.map(async id => (await at(id)).pocket)), [1, 3, 4, 1]);
  await onePerPocket(b, 'filing all');

  // A bulk move and a bulk edit's move use the same pockets.
  const more = [await copy(await card()), await copy(await card())];
  before = await layout(b);
  await ok('POST', '/collection/bulk', { entry_ids: more, action: 'move', value: b.id });
  unmoved(before, await layout(b), 'bulk move');
  await onePerPocket(b, 'bulk move');
  before = await layout(b);
  await ok('POST', '/collection/bulk', { entry_ids: more, action: 'move', value: null });
  unmoved(before, await layout(b), 'bulk move to Unsorted');
  console.log('PASS: filing a batch fills empty pockets only');
}

// The walkthrough says which pocket; a skipped card must not shift the ones after.
async function placingWhereShown() {
  await reset();
  const b = await binder('Placing');
  const [p1] = b.pages;
  const skipped = await copy(await card());
  const second = await copy(await card());
  const recs = await ok('POST', `/locations/${b.id}/recommend-batch`, { entry_ids: [skipped, second] });
  const rec = recs[1].recommended;
  await ok('POST', `/collection/${second}/place`, { compartment_id: rec.compartment_id, slot: rec.position / 1000 });
  assert.deepStrictEqual(await at(second), { compartment_id: p1, location_id: b.id, pocket: 2 }, 'it goes where the guide said');

  const res = await api('POST', `/collection/${skipped}/place`, { compartment_id: p1, slot: 2 });
  assert.strictEqual(res.status, 409, 'a pocket in use is refused without a swap');
  assert.strictEqual((await at(skipped)).compartment_id, null);
  await ok('POST', `/collection/${second}/place`, { compartment_id: p1, slot: 2 });
  assert.strictEqual((await at(second)).pocket, 2, 'placing a card where it already is is fine');
  console.log('PASS: a card is placed in the pocket asked for, and never on top of another');
}

// Moved to a page by name, with no pocket given: the old pocket number may be
// another card's there.
async function movingToAPage() {
  await reset();
  const b = await binder('Pages', { pages: 3, capacity: 3 });
  const [p1, p2, p3] = b.pages;
  const golf = await card('Golf');
  const twin = await copy(golf, p1, 1);
  const moved = await copy(await card(), p1, 2);
  await copy(golf, p2, 1);
  await copy(await card(), p2, 2);
  for (const pocket of [1, 2, 3]) await copy(await card(), p3, pocket);
  let before = await layout(b);
  const went = await ok('PUT', `/collection/${moved}`, { compartment_id: p2 });
  assert.deepStrictEqual([went.container_full, await at(moved)], [false, { compartment_id: p2, location_id: b.id, pocket: 3 }], 'the first empty pocket, not its old number');
  delete before[moved];
  unmoved(before, await layout(b), 'moving to a page');
  await onePerPocket(b, 'moving to a page');

  before = await layout(b);
  const full = await ok('PUT', `/collection/${moved}`, { compartment_id: p3, notes: 'kept' });
  assert.strictEqual(full.container_full, true, 'a full page says so');
  assert.deepStrictEqual(await layout(b), before, 'and the card stays where it was');
  assert.strictEqual((await db.get(`SELECT notes FROM collection WHERE id = ?`, [moved])).notes, 'kept', 'the rest of the edit is saved');
  await ok('PUT', `/collection/${moved}`, { compartment_id: p2 });
  assert.deepStrictEqual(await layout(b), before, 'a page it is already on moves nothing');

  await ok('PUT', `/locations/${b.id}`, { allow_stacking: true });
  await ok('PUT', `/collection/${twin}`, { compartment_id: p2 });
  assert.strictEqual((await at(twin)).pocket, 1, 'a duplicate joins its stack, full page or not');
  console.log('PASS: moving to a page takes an empty pocket there');
}

async function rulesCategoriesAndLocks() {
  await reset();
  const b = await binder('Rules', { pages: 4, capacity: 4 });
  const [p1, p2, p3, p4] = b.pages;
  await ok('PUT', `/locations/${b.id}/compartments/${p1}`, { locked: true });
  await ok('PATCH', `/compartments/${p2}`, { rule_config: { rules: [{ action: 'include', field: 'name', operator: 'contains', value: 'dragon' }] } });
  // A page kept for a category: Custom order has no category, so it takes nothing by itself.
  await ok('PUT', `/locations/${b.id}/compartments/${p3}`, { assignedFilters: ['Red'] });
  const onLocked = await copy(await card('Old Friend'), p1, 3);
  const before = await layout(b);

  const goblin = await ok('POST', '/collection', { card_id: await card('Goblin'), location_id: b.id });
  assert.strictEqual((await at(goblin.id)).compartment_id, p4, 'a locked page, a page whose rules refuse it and a category page are passed over');
  const dragon = await ok('POST', '/collection', { card_id: await card('A Dragon'), location_id: b.id });
  assert.strictEqual((await at(dragon.id)).compartment_id, p2, 'the page that accepts it takes it');
  unmoved(before, await layout(b), 'rules');
  assert.strictEqual((await at(onLocked)).pocket, 3);
  console.log('PASS: page rules, category pages and locked pages hold, and nothing moves');
}

async function stacking() {
  await reset();
  const b = await binder('Stacks', { pages: 1, capacity: 3 });
  await ok('PUT', `/locations/${b.id}`, { allow_stacking: true });
  const [p1] = b.pages;
  const golfId = await card('Golf');
  const golf = await copy(golfId, p1, 2);
  await copy(await card('Hotel'), p1, 3);
  let before = await layout(b);
  const twin = await ok('POST', '/collection', { card_id: golfId, location_id: b.id });
  assert.strictEqual((await at(twin.id)).pocket, 2, 'a duplicate shares its stack\'s pocket');
  const india = await ok('POST', '/collection', { card_id: await card('India'), location_id: b.id });
  assert.strictEqual((await at(india.id)).pocket, 1, 'and takes no pocket of its own');
  unmoved(before, await layout(b), 'stacking');

  // Every pocket is used; a loose duplicate can still be placed onto its stack.
  const loose = await copy(golfId);
  before = await layout(b);
  await ok('POST', `/collection/${loose}/place`, { compartment_id: p1, slot: 2 });
  assert.strictEqual((await at(loose)).pocket, 2);
  unmoved(before, await layout(b), 'placing onto a stack');
  await ok('DELETE', `/collection/${golf}`);
  unmoved(before, await layout(b), 'removing one of a stack');
  console.log('PASS: stacked copies share their pocket and leave the others alone');
}

async function fixedSlots() {
  await reset();
  const b = await binder('Fixed', { pages: 2, capacity: 4, fixed_slots: [{ set_id: 'fix', max_number: 4 }] });
  const [p1, p2] = b.pages;
  // Moved by hand out of its own slot (#1), and another card standing in #2's.
  const moved = await copy(await card('Number one', { set_id: 'fix', number: '1' }), p1, 4);
  const squatter = await copy(await card('Squatter'), p1, 2);
  const before = await layout(b);
  const three = await ok('POST', '/collection', { card_id: await card('Number three', { set_id: 'fix', number: '3' }), location_id: b.id });
  assert.strictEqual((await at(three.id)).pocket, 3, 'a pinned card takes its own slot');
  const two = await ok('POST', '/collection', { card_id: await card('Number two', { set_id: 'fix', number: '2' }), location_id: b.id });
  assert.strictEqual((await at(two.id)).compartment_id, p2, 'its slot is taken, so it goes past the reserved pages');
  unmoved(before, await layout(b), 'fixed slots');
  assert.deepStrictEqual([(await at(moved)).pocket, (await at(squatter)).pocket], [4, 2]);
  console.log('PASS: fixed slots file new cards and never pull a placed card back');
}

async function fullBinder() {
  await reset();
  const b = await binder('Full', { pages: 1, capacity: 2 });
  await copy(await card(), b.pages[0], 1);
  await copy(await card(), b.pages[0], 2);
  let before = await layout(b);
  const alone = await ok('POST', '/collection', { card_id: await card(), location_id: b.id });
  assert.strictEqual(alone.container_full, true, 'nowhere to go: the card stays in Unsorted');
  unmoved(before, await layout(b), 'a full binder');

  const overflow = await binder('Overflow', { pages: 1, capacity: 2 });
  before = await layout(b);
  const over = await ok('POST', '/collection', { card_id: await card(), location_id: b.id });
  assert.deepStrictEqual(await at(over.id), { compartment_id: overflow.pages[0], location_id: overflow.id, pocket: 1 });
  unmoved(before, await layout(b), 'overflow');
  console.log('PASS: a full binder overflows without moving anything in it');
}

// What a new container starts with, and what an existing one keeps through an update.
async function defaults() {
  await reset();
  const sortOf = async (id) => (await db.get(`SELECT sort_order FROM locations WHERE id = ?`, [id])).sort_order;
  const made = async (type, fields = {}) => sortOf((await ok('POST', '/locations', { name: `New ${type} ${++n}`, type, ...fields })).id);
  assert.strictEqual(await made('Binder'), 'custom');
  assert.strictEqual(await made('Toploader Binder'), 'custom');
  for (const type of ['Box', 'Toploader Box', 'Deck Box', 'Tin / Case', 'Other']) assert.strictEqual(await made(type), 'name-asc', type);
  assert.strictEqual(await made('Binder', { sort_order: 'name-asc' }), 'name-asc', 'sorting is still there to ask for');

  await reset();
  await db.seedStarterLocations(userId);
  const starter = await db.all(`SELECT name, sort_order FROM locations WHERE user_id = ? ORDER BY type`, [userId]);
  assert.strictEqual(starter[0].sort_order, 'custom', 'the starter binder keeps pockets');
  assert.match(starter[1].sort_order, /"by":"name"/, 'the starter box sorts by name');

  // An install from before: its starter binder took the column's default, and a
  // Toploader Binder could be in either order. A restart changes none of them.
  await reset();
  const old = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Main Binder', 'Binder', ?)`, [userId])).lastID;
  const oldTop = (await db.run(`INSERT INTO locations (name, type, sort_order, user_id) VALUES ('Toploaders', 'Toploader Binder', 'custom', ?)`, [userId])).lastID;
  for (const id of [old, oldTop]) {
    const page = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)`, [id])).lastID;
    await copy(await card(), page, 2);
    await copy(await card(), page, 7);
  }
  const state = async () => ({
    locations: await db.all(`SELECT id, type, sort_order FROM locations ORDER BY id`),
    copies: await db.all(`SELECT id, location_id, compartment_id, position FROM collection ORDER BY id`),
  });
  const before = await state();
  await db.run(`PRAGMA user_version = 0`);
  await db.initDb();
  assert.deepStrictEqual(await state(), before, 'existing containers and pockets are left as they were');
  console.log('PASS: new binders keep pockets, boxes sort by name, existing containers are untouched');
}

async function main() {
  scryfallApi.client.get = async (url) => { throw new Error(`no network in this test (${url})`); };
  await db.initDb();
  userId = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('keeper', 'x', 'admin', 'tok')`)).lastID;
  base = await startApp();
  await gapsAndAdds('Binder');
  await gapsAndAdds('Toploader Binder');
  await quantityChanges();
  await filingInBulk();
  await placingWhereShown();
  await movingToAPage();
  await rulesCategoriesAndLocks();
  await stacking();
  await fixedSlots();
  await fullBinder();
  await defaults();
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
