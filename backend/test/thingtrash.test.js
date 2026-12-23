// Deleting anything that is not a copy is recoverable too (utils/thingTrash.js): it
// goes to the trash with all that hung on it, and comes back under its own id with
// the same things hanging on it, less what has gone or moved meanwhile.
//
// No framework — plain node + assert, a real temporary database. Run:
// `node test/thingtrash.test.js`
const path = require('path');
const os = require('os');
const fs = require('fs');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-thingtrash-${process.pid}.db`);
const cleanUp = () => { for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* not there */ } } };
cleanUp();
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const trash = require('../src/utils/trash');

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
const restore = (batch, as) => call('POST', `/api/collection/trash/${batch}/restore`, { as });
const row = (table, id) => db.get(`SELECT * FROM ${table} WHERE id = ?`, [id]);

const copy = (user, place = {}) => insert(
  `INSERT INTO collection (card_id, user_id, location_id, compartment_id, position) VALUES ('c1', ?, ?, ?, ?)`,
  [user, place.location_id ?? null, place.compartment_id ?? null, place.position ?? 0]
);
async function container(name, pages = 3, type = 'Box') {
  const id = await insert(`INSERT INTO locations (name, type, sort_order, user_id) VALUES (?, ?, 'custom', ?)`, [name, type, ann]);
  await db.createCompartments(id, pages, 9);
  return { id, pages: (await db.all(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx`, [id])).map(c => c.id) };
}

async function testDeck() {
  const deck = await insert(`INSERT INTO decks (user_id, name, game, checked_out) VALUES (?, 'Burn', 'mtg', 1)`, [ann]);
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity, board) VALUES (?, 'c1', 2, 'main'), (?, 'c2', 1, 'side')`, [deck, deck]);
  const [held, lent] = [await copy(ann), await copy(ann)];
  await db.run(`INSERT INTO deck_allocations (entry_id, deck_id, card_id) VALUES (?, ?, 'c1'), (?, ?, 'c1')`, [held, deck, lent, deck]);
  const list = await insert(`INSERT INTO card_lists (user_id, name, kind, deck_id) VALUES (?, 'Missing', 'missing', ?)`, [ann, deck]);

  const { trash_batch: batch } = await ok('DELETE', `/api/decks/${deck}`);
  assert.strictEqual(await row('decks', deck), undefined);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM deck_cards WHERE deck_id = ?`, [deck])).n, 0);
  assert.strictEqual((await row('card_lists', list)).deck_id, null, 'the list stays, without its deck');
  const { items, batches } = await ok('GET', '/api/collection/trash');
  assert.deepStrictEqual(batches, [], 'an older app reads only the copies');
  assert.deepStrictEqual(items.map(i => [i.kind, i.item_id, i.name, i.game, i.card_count]), [['deck', deck, 'Burn', 'mtg', 3]]);
  assert.ok(items[0].expires_at > items[0].deleted_at);
  assert.strictEqual(items[0].rows_json, undefined);

  // One of its copies went out with another deck meanwhile.
  const other = await insert(`INSERT INTO decks (user_id, name, game, checked_out) VALUES (?, 'Other', 'mtg', 1)`, [ann]);
  await db.run(`INSERT INTO deck_allocations (entry_id, deck_id, card_id) VALUES (?, ?, 'c1')`, [lent, other]);

  assert.strictEqual((await restore(batch, ben)).status, 404, "somebody else's batch is not there");
  const back = await restore(batch);
  assert.deepStrictEqual(back.body.item, { kind: 'deck', id: deck, name: 'Burn' });
  assert.strictEqual((await row('decks', deck)).checked_out, 1);
  assert.deepStrictEqual(await db.all(`SELECT card_id, quantity, board FROM deck_cards WHERE deck_id = ? ORDER BY card_id`, [deck]),
    [{ card_id: 'c1', quantity: 2, board: 'main' }, { card_id: 'c2', quantity: 1, board: 'side' }]);
  assert.strictEqual((await db.get(`SELECT deck_id FROM deck_allocations WHERE entry_id = ?`, [held])).deck_id, deck);
  assert.strictEqual((await db.get(`SELECT deck_id FROM deck_allocations WHERE entry_id = ?`, [lent])).deck_id, other, 'a copy out with another deck stays there');
  assert.strictEqual((await row('card_lists', list)).deck_id, deck, 'the list has its deck again');
  assert.strictEqual((await restore(batch)).status, 404, 'once');
  await db.run(`DELETE FROM decks`);
}

async function testSmallThings() {
  const list = await insert(`INSERT INTO card_lists (user_id, name) VALUES (?, 'Wants')`, [ann]);
  await db.run(`INSERT INTO card_list_items (list_id, card_id, quantity_wanted, notes) VALUES (?, 'c1', 3, 'nm')`, [list]);
  const note = await insert(`INSERT INTO notes (user_id, title, body, pinned) VALUES (?, '', ?, 1)`, [ann, 'First line\nsecond']);
  const tag = await insert(`INSERT INTO tags (user_id, name) VALUES (?, 'Grail')`, [ann]);
  const [tagged, sold] = [await copy(ann), await copy(ann)];
  await db.run(`INSERT INTO collection_tags (collection_id, tag_id) VALUES (?, ?), (?, ?)`, [tagged, tag, sold, tag]);
  const view = await insert(`INSERT INTO saved_views (user_id, name, config) VALUES (?, 'Rares', '{}')`, [ann]);
  const person = await insert(`INSERT INTO external_contacts (user_id, name) VALUES (?, 'Dana')`, [ann]);
  const deal = await insert(`INSERT INTO external_transactions (user_id, contact_id, contact_name_snapshot, transaction_type) VALUES (?, ?, 'Dana', 'trade')`, [ann, person]);
  const channel = await insert(`INSERT INTO notification_channels (user_id, type, url, token) VALUES (?, 'ntfy', 'https://example.test', 'secret')`, [ann]);
  const purchase = await insert(`INSERT INTO sealed_purchases (user_id, product_name, quantity) VALUES (?, 'Booster box', 1)`, [ann]);
  const unit = await insert(`INSERT INTO sealed_units (purchase_id, claimed_by_user_id) VALUES (?, ?)`, [purchase, ann]);
  await db.run(`UPDATE collection SET sealed_unit_id = ? WHERE id = ?`, [unit, tagged]);

  const urls = [`/api/lists/${list}`, `/api/notes/${note}`, `/api/tags/${tag}`, `/api/views/${view}`,
    `/api/transfers/external/contacts/${person}`, `/api/notifications/channels/${channel}`, `/api/sealed/purchases/${purchase}`];
  for (const url of urls) assert.strictEqual((await call('DELETE', url, { as: ben })).status, 404, `${url} is not Ben's`);
  const gone = [];
  for (const url of urls) gone.push((await ok('DELETE', url)).trash_batch);
  for (const url of urls) assert.strictEqual((await call('DELETE', url)).status, 404, `${url} is gone`);
  assert.strictEqual((await row('external_transactions', deal)).contact_id, null);
  assert.strictEqual((await row('collection', tagged)).sealed_unit_id, null);

  const { items } = await ok('GET', '/api/collection/trash');
  assert.deepStrictEqual(items.map(i => `${i.kind}:${i.name}:${i.card_count}`).sort(), [
    'channel:ntfy:null', 'list:Wants:1', 'note:First line:null', 'person:Dana:null', 'purchase:Booster box:null', 'tag:Grail:2', 'view:Rares:null',
  ]);
  assert.ok(!JSON.stringify(items).includes('secret'));

  // Meanwhile: a tag, a view and a person of the same name, and one tagged copy is gone.
  await db.run(`INSERT INTO tags (user_id, name) VALUES (?, 'grail')`, [ann]);
  await db.run(`INSERT INTO saved_views (user_id, name, config) VALUES (?, 'Rares', '{}')`, [ann]);
  await db.run(`INSERT INTO external_contacts (user_id, name) VALUES (?, 'dana')`, [ann]);
  await db.run(`DELETE FROM collection WHERE id = ?`, [sold]);

  for (const batch of gone) assert.strictEqual((await restore(batch)).status, 200);
  assert.strictEqual((await db.get(`SELECT quantity_wanted, notes FROM card_list_items WHERE list_id = ?`, [list])).notes, 'nm');
  assert.strictEqual((await row('notes', note)).pinned, 1);
  assert.strictEqual((await row('tags', tag)).name, 'Grail 2');
  assert.deepStrictEqual((await db.all(`SELECT collection_id FROM collection_tags WHERE tag_id = ?`, [tag])).map(r => r.collection_id), [tagged]);
  assert.strictEqual((await row('saved_views', view)).name, 'Rares 2');
  assert.strictEqual((await row('external_contacts', person)).name, 'Dana 2');
  assert.strictEqual((await row('external_transactions', deal)).contact_id, person);
  assert.strictEqual((await row('notification_channels', channel)).token, 'secret');
  assert.strictEqual((await row('sealed_units', unit)).purchase_id, purchase);
  assert.strictEqual((await row('collection', tagged)).sealed_unit_id, unit);
}

async function testContainer() {
  const box = await container('Bulk box');
  await db.run(`INSERT INTO compartment_assignments (compartment_id, filter_value) VALUES (?, 'Fire')`, [box.pages[1]]);
  const stays = await copy(ann, { location_id: box.id, compartment_id: box.pages[1], position: 2000 });
  const moved = await copy(ann, { location_id: box.id, compartment_id: box.pages[1], position: 3000 });
  const elsewhere = await container('Elsewhere');

  const { trash_batch: batch } = await ok('DELETE', `/api/locations/${box.id}`);
  assert.strictEqual((await row('collection', stays)).location_id, null);
  await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = 1000 WHERE id = ?`, [elsewhere.id, elsewhere.pages[0], moved]);
  await container('Bulk box');

  assert.strictEqual((await restore(batch)).body.item.name, 'Bulk box 2');
  assert.deepStrictEqual((await db.all(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx`, [box.id])).map(c => c.id), box.pages);
  assert.strictEqual((await db.get(`SELECT filter_value FROM compartment_assignments WHERE compartment_id = ?`, [box.pages[1]])).filter_value, 'Fire');
  const back = await row('collection', stays);
  assert.deepStrictEqual([back.location_id, back.compartment_id, back.position], [box.id, box.pages[1], 2000]);
  assert.strictEqual((await row('collection', moved)).location_id, elsewhere.id, 'a copy filed since stays where it was put');
}

async function testPages() {
  const binder = await container('Binder', 4, 'Binder');
  const inside = await copy(ann, { location_id: binder.id, compartment_id: binder.pages[1], position: 4000 });
  const { trash_batch: second } = await ok('DELETE', `/api/compartments/${binder.pages[1]}`);
  assert.strictEqual((await row('collection', inside)).location_id, null);
  // A page added since has taken its number.
  await ok('POST', `/api/locations/${binder.id}/compartments`, { body: { after_id: binder.pages[0] } });
  await restore(second);
  const order = await db.all(`SELECT id, idx FROM compartments WHERE location_id = ? ORDER BY idx`, [binder.id]);
  assert.deepStrictEqual(order.map(c => c.id).filter(id => binder.pages.includes(id)), binder.pages, 'between the pages it was between');
  assert.strictEqual(new Set(order.map(c => c.idx)).size, 5);
  assert.strictEqual((await row('collection', inside)).position, 4000);

  // Cut to one page: the rest go and come back as one.
  const { items: before } = await ok('GET', '/api/collection/trash');
  const cut = await ok('POST', `/api/locations/${binder.id}/shrink`, { body: { count: 1 } });
  assert.deepStrictEqual([cut.removed, cut.moved], [4, 1]);
  assert.strictEqual((await ok('GET', '/api/collection/trash')).items.length, before.length + 1);
  assert.strictEqual((await call('DELETE', `/api/compartments/${binder.pages[0]}`)).body.code, 'last_compartment');
  assert.strictEqual((await call('POST', `/api/locations/${binder.id}/shrink`, { body: { count: 0 } })).status, 400);
  assert.strictEqual((await call('POST', `/api/locations/${binder.id}/shrink`, { as: ben, body: { count: 1 } })).status, 404);
  await restore(cut.trash_batch);
  assert.deepStrictEqual((await db.all(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx`, [binder.id])).map(c => c.id), order.map(c => c.id));
  assert.strictEqual((await row('collection', inside)).compartment_id, binder.pages[1]);

  // Its container went after it: that has to come back first.
  const { trash_batch: page } = await ok('DELETE', `/api/locations/${binder.id}/compartments/${binder.pages[3]}`);
  const { trash_batch: whole } = await ok('DELETE', `/api/locations/${binder.id}`);
  const refused = await restore(page);
  assert.deepStrictEqual([refused.status, refused.body.code], [409, 'trash_place_gone']);
  await restore(whole);
  assert.strictEqual((await restore(page)).status, 200, 'the refused batch was kept');
}

// A re-sort moves every card in a container, and can be taken back while they lie as it
// left them.
async function testResort() {
  const { id, pages } = await container('Sorted box', 2);
  await db.run(`UPDATE locations SET sort_order = '[{"by":"name","dir":"desc"}]' WHERE id = ?`, [id]);
  for (const [i, card] of ['c2', 'c1', 'c2', 'c1'].entries()) {
    await db.run(`INSERT INTO collection (card_id, user_id, location_id, compartment_id, position) VALUES (?, ?, ?, ?, ?)`, [card, ann, id, pages[i % 2], (i + 1) * 1000]);
  }
  const places = () => db.all(`SELECT id, compartment_id, position FROM collection WHERE location_id = ? ORDER BY id`, [id]);
  const before = await places();
  const placed = await ok('POST', `/api/locations/${id}/resort`);
  assert.notDeepStrictEqual(await places(), before);
  const copies = placed.map(p => ({ id: p.entry.entry_id, was: p.was, now: { compartment_id: p.recommended.compartment_id, position: p.recommended.position } }));
  assert.strictEqual((await call('POST', `/api/locations/${id}/resort/undo`, { as: ben, body: { copies } })).status, 404);
  assert.strictEqual((await call('POST', `/api/locations/${id}/resort/undo`, { body: { copies: copies.slice(1) } })).body.code, 'resort_changed', 'a copy it knows nothing of is there');
  assert.strictEqual((await ok('POST', `/api/locations/${id}/resort/undo`, { body: { copies } })).restored, 4);
  assert.deepStrictEqual(await places(), before);
  assert.strictEqual((await call('POST', `/api/locations/${id}/resort/undo`, { body: { copies } })).body.code, 'resort_changed', 'once');
}

// A picture is a file: it stays while something in the trash needs it.
async function testArtwork() {
  const { onArtworkGone } = require('../src/utils/thingTrash');
  const store = require('../src/utils/binderArtStore');
  const dropped = [];
  onArtworkGone(async (user, id) => { dropped.push([user, id]); });
  const binder = await container('Art binder', 2, 'Binder');
  const picture = await insert(`INSERT INTO binder_artwork (user_id, mime, width, height, bytes) VALUES (?, 'image/webp', 1, 1, 1)`, [ann]);
  const layer = () => insert(`INSERT INTO binder_art_layers (user_id, compartment_id, artwork_id, x_mm, y_mm, width_mm) VALUES (?, ?, ?, 0, 0, 10)`, [ann, binder.pages[0], picture]);
  await layer();
  const { trash_batch: batch } = await ok('DELETE', `/api/compartments/${binder.pages[0]}/binder-art`);
  await store.dropIfUnused(ann, picture);
  assert.ok(await row('binder_artwork', picture), 'kept for the trash');
  const other = await layer();
  assert.strictEqual((await restore(batch)).body.code, 'trash_art_taken');
  await db.run(`DELETE FROM binder_art_layers WHERE id = ?`, [other]);
  assert.strictEqual((await restore(batch)).status, 200);
  const { trash_batch: again } = await ok('DELETE', `/api/locations/${binder.id}`);
  assert.strictEqual((await call('DELETE', `/api/collection/trash/${again}`)).status, 200);
  assert.deepStrictEqual(dropped, [[ann, picture]], 'gone for good, the picture goes too');
}

async function testForGood() {
  const doomed = async (user, days) => {
    const note = await insert(`INSERT INTO notes (user_id, title) VALUES (?, 'x')`, [user]);
    const { trash_batch: batch } = await ok('DELETE', `/api/notes/${note}`, { as: user });
    await db.run(`UPDATE trash_items SET deleted_at = DATETIME('now', ?) WHERE batch_id = ?`, [`-${days} days`, batch]);
    return batch;
  };
  await db.run(`DELETE FROM trash_items`);
  const [old, recent, his] = [await doomed(ann, 31), await doomed(ann, 29), await doomed(ben, 0)];
  assert.strictEqual(await trash.purgeExpired(), 1);
  assert.strictEqual((await restore(old)).status, 404);
  assert.strictEqual((await call('DELETE', `/api/collection/trash/${his}`)).status, 404, "not Ann's to delete");
  assert.strictEqual((await ok('DELETE', '/api/collection/trash')).removed, 1);
  assert.strictEqual((await restore(recent)).status, 404);
  assert.strictEqual((await restore(his, ben)).status, 200, "Ben's trash is his own");
  assert.strictEqual((await restore('not-a-batch')).status, 404);
}

async function main() {
  await db.initDb();
  ann = await insert(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('ann', 'x', 'member', 'ann')`);
  ben = await insert(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('ben', 'x', 'member', 'ben')`);
  for (const id of ['c1', 'c2']) await db.run(`INSERT INTO card_cache (id, name, game) VALUES (?, ?, 'mtg')`, [id, id]);

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: Number(req.headers['x-user']), role: 'member' }; next(); });
  app.use('/api/collection/trash', require('../src/routes/trash'));
  app.use('/api/decks', require('../src/routes/decks'));
  app.use('/api/tags', require('../src/routes/tags'));
  app.use('/api/views', require('../src/routes/views'));
  app.use('/api/notifications', require('../src/routes/notifications'));
  for (const name of ['storage', 'notes', 'lists', 'sealed', 'externalTransfers', 'binderArt']) app.use('/api', require(`../src/routes/${name}`));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;

  await testDeck();
  await testSmallThings();
  await testContainer();
  await testPages();
  await testResort();
  await testArtwork();
  await testForGood();
  console.log('Everything but copies: trash and back passed');
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
    cleanUp();
    process.exit();
  });
