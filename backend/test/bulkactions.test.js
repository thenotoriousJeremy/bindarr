// POST /api/collection/bulk, action by action: the exact answer and status, the
// rows and history it writes, and what is rolled back when a write fails part way.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-bulkactions-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const cardApi = require('../src/utils/cardApi');

cardApi.printingInLanguage = async () => null;

let server;
async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

let base;
let alice;
let bob;

const post = async (body) => {
  const res = await fetch(`${base}/api/collection/bulk`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const bulk = (ids, action, value) => post({ entry_ids: ids, action, value });

const row = (id) => db.get(`SELECT * FROM collection WHERE id = ?`, [id]);
const column = async (ids, name) => Promise.all(ids.map(async id => (await row(id))[name]));
const where = async (id) => {
  const r = await row(id);
  return [r.location_id, r.compartment_id, r.position];
};
const everything = async () => ({
  collection: await db.all(`SELECT * FROM collection ORDER BY id`),
  deck_cards: await db.all(`SELECT * FROM deck_cards ORDER BY deck_id, card_id`),
  purchases: await db.all(`SELECT * FROM sealed_purchases ORDER BY id`),
});

// An answer whose history batch is new each time: checks the rest, resolves the batch.
async function answersWithBatch(res, body) {
  const got = await res;
  const { history_batch: batch, ...rest } = got.body;
  assert.deepStrictEqual({ status: got.status, body: rest }, { status: 200, body });
  assert.match(batch, /^[0-9a-f-]{36}$/);
  return batch;
}

const undo = async (batch) => {
  const res = await fetch(`${base}/api/collection/history/${batch}/undo`, { method: 'POST' });
  return { status: res.status, body: await res.json() };
};

let eventMark = 0;
const newEvents = async () => {
  const rows = await db.all(`SELECT * FROM collection_events WHERE id > ? ORDER BY id`, [eventMark]);
  if (rows.length) eventMark = rows[rows.length - 1].id;
  return rows.map(r => ({ entry_id: r.entry_id, card_id: r.card_id, event: r.event, changes: r.changes && JSON.parse(r.changes), batch_id: r.batch_id }));
};

async function answers(res, status, body) {
  const got = await res;
  assert.deepStrictEqual(got, { status, body });
}

async function refused(body, status, answer) {
  const before = await everything();
  assert.deepStrictEqual(await post(body), { status, body: answer }, JSON.stringify(body));
  assert.deepStrictEqual(await everything(), before, `${JSON.stringify(body)} wrote nothing`);
  assert.deepStrictEqual(await newEvents(), [], `${JSON.stringify(body)} recorded nothing`);
}

// A write that fails under `trigger`: a 500, and nothing kept.
async function rollsBack(trigger, body) {
  await db.run(`CREATE TRIGGER fail_write ${trigger} BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  await refused(body, 500, { error: 'Bulk action failed' });
  await db.run(`DROP TRIGGER fail_write`);
}

const UUID = /^[0-9a-f-]{36}$/;

const card = (id, name, game = 'mtg', price = 1) => db.run(
  `INSERT INTO card_cache (id, name, game, language, price_trend) VALUES (?, ?, ?, 'English', ?)`, [id, name, game, price]
);
const copy = async (cardId, extra = {}) => {
  const fields = { card_id: cardId, user_id: alice, quantity: 1, game: cardId.startsWith('pk') ? 'pokemon' : 'mtg', ...extra };
  const names = Object.keys(fields);
  return (await db.run(`INSERT INTO collection (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, names.map(n => fields[n]))).lastID;
};
const container = async (name, type, { capacity = 100, ...extra } = {}) => {
  const fields = { name, type, user_id: alice, sort_order: 'name-asc', ...extra };
  const names = Object.keys(fields);
  const id = (await db.run(`INSERT INTO locations (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, names.map(n => fields[n]))).lastID;
  const page = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, ?)`, [id, capacity])).lastID;
  return { id, page };
};

async function requestIsChecked() {
  for (const body of [{}, { entry_ids: [] }, { entry_ids: 5, action: 'delete' }]) {
    await refused(body, 400, { error: 'entry_ids is required' });
  }
  await refused({ entry_ids: [1], action: 'burn' }, 400, { error: 'Invalid action' });
  await refused({ entry_ids: ['x', null], action: 'delete' }, 400, { error: "Those cards aren't in your collection anymore" });
}

async function fieldActions() {
  const a = await copy('mtg-a');
  const b = await copy('mtg-a', { is_trade: 1 });
  const pika = await copy('pk-1');
  const theirs = await copy('mtg-a', { user_id: bob });
  const ids = [a, `${b}`, b, pika, theirs];

  let res = await bulk(ids, 'trade');
  assert.match(res.body.history_batch, UUID);
  assert.deepStrictEqual(res, { status: 200, body: { message: 'Updated 3', affected: 3, changed: 2, skipped: {}, history_batch: res.body.history_batch } });
  assert.deepStrictEqual(await column([a, b, pika, theirs], 'is_trade'), [1, 1, 1, 0]);
  assert.deepStrictEqual((await newEvents()).map(e => [e.entry_id, e.event, e.changes, e.batch_id]),
    [a, pika].map(id => [id, 'edited', { is_trade: [0, 1] }, res.body.history_batch]));

  res = await bulk(ids, 'untrade');
  assert.deepStrictEqual([res.body.message, res.body.changed], ['Updated 3', 3]);
  await answers(bulk(ids, 'untrade'), 200, { message: 'Updated 3', affected: 3, changed: 0, skipped: {}, history_batch: null });
  await newEvents();

  await answers(bulk([theirs], 'trade'), 200, { message: 'Updated 0', affected: 0, changed: 0, skipped: {}, history_batch: null });

  res = await bulk(ids, 'printing', 'Reverse Holofoil');
  assert.deepStrictEqual(res.body, {
    message: 'Set printing on 1, skipped 2', affected: 1, changed: 1, skipped: { printing_not_in_game: 2 }, history_batch: res.body.history_batch,
  });
  res = await bulk([a], 'condition', 'Damaged');
  assert.strictEqual(res.body.message, 'Set condition on 1');
  res = await bulk([a], 'language', 'German');
  assert.strictEqual(res.body.message, 'Set language on 1');
  res = await bulk([a], 'added_at', '2020-01-02');
  assert.strictEqual(res.body.message, 'Set the date added on 1');
  assert.deepStrictEqual(await column([a], 'added_at'), ['2020-01-02 00:00:00']);
  await newEvents();

  await refused({ entry_ids: [a], action: 'condition', value: 'Mint' }, 400, { error: 'Invalid condition' });
  await refused({ entry_ids: [a], action: 'printing', value: 'Shiny' }, 400, { error: 'Invalid printing' });
  await refused({ entry_ids: [a], action: 'language', value: 'Klingon' }, 400, { error: 'Invalid language', code: 'invalid_language' });
  await refused({ entry_ids: [a], action: 'added_at', value: 'x' }, 400, { error: 'added_at must be a date and time that is not in the future', code: 'invalid_added_at' });
  await refused({ entry_ids: ['-4'], action: 'trade' }, 400, { error: 'entry_ids is required', code: 'no_entries' });
}

async function deleting() {
  const a = await copy('mtg-a');
  const theirs = await copy('mtg-a', { user_id: bob });
  const res = await bulk([a, theirs], 'delete');
  assert.match(res.body.trash_batch, UUID);
  assert.deepStrictEqual(res, { status: 200, body: { message: '1 deleted', affected: 1, trash_batch: res.body.trash_batch } });
  assert.strictEqual(await row(a), undefined);
  assert.ok(await row(theirs));
  assert.deepStrictEqual((await newEvents()).map(e => [e.entry_id, e.event]), [[a, 'deleted']]);
  await answers(bulk([theirs], 'delete'), 200, { message: '0 deleted', affected: 0, trash_batch: null });
}

async function listType() {
  const a = await copy('mtg-a');
  const b = await copy('mtg-a');
  await db.run(`PRAGMA foreign_keys = OFF`);
  const orphan = await copy('mtg-lost');
  await db.run(`PRAGMA foreign_keys = ON`);
  await refused({ entry_ids: [a], action: 'list_type', value: 'binder' }, 400, { error: 'Invalid list_type' });
  await answers(bulk([a, b], 'list_type', 'collection'), 200, { message: '2 moved to collection', affected: 2 });
  assert.deepStrictEqual(await newEvents(), []);

  let res = await bulk([a, orphan], 'list_type', 'wishlist');
  assert.deepStrictEqual(res.body, { message: '1 added to your wishlist, 1 moved to the trash', affected: 1, wishlisted: 1, trash_batch: res.body.trash_batch });
  res = await bulk([b, await copy('mtg-b')], 'list_type', 'wishlist');
  assert.strictEqual(res.body.message, '2 added to your wishlist, 2 moved to the trash');
  assert.ok(await row(orphan));
  await db.run(`DELETE FROM collection WHERE id = ?`, [orphan]);
  await newEvents();
}

async function purchaseSplit() {
  const cheap = await copy('mtg-a');
  const dear = await copy('mtg-dear');
  const theirs = await copy('mtg-a', { user_id: bob });
  for (const value of [undefined, {}, { total: -1 }, { total: 'x' }]) {
    await refused({ entry_ids: [cheap], action: 'purchase_split', value }, 400, { error: 'total must be a non-negative number' });
  }
  await refused({ entry_ids: [theirs], action: 'purchase_split', value: { total: 1 } }, 400, { error: "Those cards aren't in your collection anymore" });

  let res = await bulk([cheap, dear, theirs], 'purchase_split', { total: '8' });
  assert.match(res.body.history_batch, UUID);
  assert.deepStrictEqual(res.body, { message: '$8.00 split across 2 (by value)', affected: 2, history_batch: res.body.history_batch });
  assert.deepStrictEqual(await column([cheap, dear, theirs], 'purchase_price'), [2, 6, null]);
  assert.deepStrictEqual((await newEvents()).map(e => [e.entry_id, e.event, e.changes, e.batch_id]), [
    [cheap, 'edited', { purchase_price: [null, 2] }, res.body.history_batch],
    [dear, 'edited', { purchase_price: [null, 6] }, res.body.history_batch],
  ]);

  res = await bulk([cheap, dear], 'purchase_split', { total: 8, method: 'equal' });
  assert.strictEqual(res.body.message, '$8.00 split across 2 (evenly)');
  assert.deepStrictEqual(await column([cheap, dear], 'purchase_price'), [4, 4]);
  await newEvents();
  // A batch is named even when no price changed.
  res = await bulk([cheap, dear], 'purchase_split', { total: 8, method: 'equal' });
  assert.match(res.body.history_batch, UUID);
  assert.deepStrictEqual(await newEvents(), []);

  const unpriced = await copy('mtg-free');
  res = await bulk([unpriced], 'purchase_split', { total: 3 });
  assert.strictEqual(res.body.message, '$3.00 split across 1 (evenly)');
  await newEvents();

  const many = [];
  for (let i = 0; i < 101; i++) many.push(await copy('mtg-a'));
  await rollsBack(`BEFORE UPDATE OF purchase_price ON collection WHEN NEW.id = ${many[100]}`,
    { entry_ids: many, action: 'purchase_split', value: { total: 101 } });
}

async function decks() {
  await card('mtg-d1', 'Deck One');
  await card('mtg-d2', 'Deck Two');
  const deck = async (owner, out = 0) => (await db.run(`INSERT INTO decks (user_id, name, game, checked_out) VALUES (?, 'd', 'mtg', ?)`, [owner, out])).lastID;
  const mine = await deck(alice);
  const theirs = await deck(bob);
  const ids = [await copy('mtg-d1'), await copy('mtg-d1'), await copy('mtg-d2')];
  const inDeck = async (id) => (await db.all(`SELECT card_id, quantity, board FROM deck_cards WHERE deck_id = ? ORDER BY card_id`, [id])).map(r => [r.card_id, r.quantity, r.board]);

  for (const value of [null, 'x', 0]) await refused({ entry_ids: ids, action: 'add_to_deck', value }, 400, { error: "Couldn't find that deck" });
  await refused({ entry_ids: ids, action: 'add_to_deck', value: theirs }, 404, { error: "Couldn't find that deck" });
  await rollsBack(`BEFORE INSERT ON deck_cards WHEN NEW.card_id = 'mtg-d2'`, { entry_ids: ids, action: 'add_to_deck', value: mine });

  await answers(bulk(ids, 'add_to_deck', `${mine}`), 200, { message: '3 added to the deck', affected: 3, rejected: 0 });
  assert.deepStrictEqual(await inDeck(mine), [['mtg-d1', 2, 'main'], ['mtg-d2', 1, 'main']]);
  // All refused, then some.
  await answers(bulk(ids, 'add_to_deck', mine), 200, { message: 'You only own 2 copies of Deck One', affected: 0, rejected: 2 });
  await card('mtg-d3', 'Deck Three');
  await answers(bulk([...ids, await copy('mtg-d3')], 'add_to_deck', mine), 200,
    { message: '1 added. You only own 2 copies of Deck One', affected: 1, rejected: 2 });

  // A deck that is out takes the copies it was given.
  const out = await deck(alice, 1);
  await bulk(ids, 'add_to_deck', out);
  assert.deepStrictEqual((await db.all(`SELECT entry_id FROM deck_allocations WHERE deck_id = ? ORDER BY entry_id`, [out])).map(r => r.entry_id), ids);
  await db.run(`DELETE FROM decks WHERE id = ?`, [out]);
  assert.deepStrictEqual(await newEvents(), []);
}

async function sealedUnits() {
  const purchase = async (owner, name, { price = null, expected = null } = {}) => {
    const id = (await db.run(`INSERT INTO sealed_purchases (user_id, product_name, game, unit_price, expected_cards) VALUES (?, ?, 'mtg', ?, ?)`, [owner, name, price, expected])).lastID;
    return (await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [id])).lastID;
  };
  const priced = await purchase(alice, 'Priced', { price: 8 });
  const free = await purchase(alice, 'Free');
  const small = await purchase(alice, 'Small', { expected: 1 });
  const theirs = await purchase(bob, 'Theirs');
  const a = await copy('mtg-a');
  const d = await copy('mtg-dear', { quantity: 2 });
  const bobs = await copy('mtg-a', { user_id: bob });
  const links = () => column([a, d, bobs], 'sealed_unit_id');

  for (const action of ['set_sealed_unit', 'link_sealed_unit']) {
    const value = (unit) => (action === 'set_sealed_unit' ? unit : { unit_id: unit, total: 8 });
    await refused({ entry_ids: [a], action, value: value(theirs) }, 400, { error: "Couldn't find that sealed product" });
    await refused({ entry_ids: [a], action, value: value(999999) }, 400, { error: "Couldn't find that sealed product" });
    await refused({ entry_ids: [a, d], action, value: value(small) }, 400, { error: 'This pack only has 1 card' });
  }
  for (const value of [undefined, {}, { unit_id: priced }, { unit_id: priced, total: -1 }, { total: 1 }]) {
    await refused({ entry_ids: [a], action: 'link_sealed_unit', value }, 400, { error: 'Invalid sealed unit or total' });
  }

  await rollsBack(`BEFORE UPDATE OF purchase_price ON collection WHEN NEW.id = ${d}`, { entry_ids: [a, d], action: 'set_sealed_unit', value: priced });
  await rollsBack(`BEFORE UPDATE OF purchase_price ON collection WHEN NEW.id = ${d}`, { entry_ids: [a, d], action: 'link_sealed_unit', value: { unit_id: free, total: 4 } });

  await db.run(`UPDATE collection SET purchase_price = 81.07 WHERE id = ?`, [a]);
  const linked = await answersWithBatch(bulk([a, d, bobs], 'set_sealed_unit', `${priced}`),
    { message: '3 linked, $8.00 split across the pack', affected: 2 });
  assert.deepStrictEqual(await links(), [priced, priced, null]);
  assert.deepStrictEqual((await column([a, d], 'purchase_price')).map(p => p.toFixed(3)), ['1.140', '3.430']); // by value, 8.00 in all
  const [ofA, ofD] = await newEvents();
  assert.deepStrictEqual([ofA.entry_id, ofA.event, ofA.batch_id, ofA.changes.sealed_unit_id, ofA.changes.purchase_price[0]],
    [a, 'edited', linked, [null, priced], 81.07], 'the price paid before is in the history');
  assert.deepStrictEqual([ofD.entry_id, ofD.changes.sealed_unit_id], [d, [null, priced]]);

  for (const action of ['set_sealed_unit', 'link_sealed_unit']) {
    await refused({ entry_ids: [a], action, value: action === 'set_sealed_unit' ? free : { unit_id: free, total: 1 } }, 409,
      { error: 'Some of these cards came out of another product (Priced). Unlink them first.' });
  }

  // A value that is no id is a mistake, not "unlink".
  for (const value of ['box', {}, true]) {
    await refused({ entry_ids: [a], action: 'set_sealed_unit', value }, 400, { error: "Couldn't find that sealed product" });
  }

  for (const value of [null, '', 0]) {
    await db.run(`UPDATE collection SET sealed_unit_id = ? WHERE id = ?`, [free, a]);
    await answersWithBatch(bulk([a], 'set_sealed_unit', value), { message: '1 unlinked', affected: 1 });
    assert.deepStrictEqual(await column([a], 'sealed_unit_id'), [null]);
  }

  // A copy already in the unit does not count twice against what it may hold.
  const only = await copy('mtg-a');
  const once = { message: '1 linked, $0.00 split across the pack', affected: 1 };
  await answersWithBatch(bulk([only], 'set_sealed_unit', small), once);
  // Linked again: nothing changed, so nothing to undo.
  await answers(bulk([only], 'set_sealed_unit', small), 200, { ...once, history_batch: null });

  // No price on the unit: linked, nothing allocated.
  await answersWithBatch(bulk([a], 'set_sealed_unit', free),
    { message: '1 linked, $0.00 split across the pack', affected: 1 });

  const e = await copy('mtg-a');
  const f = await copy('mtg-a');
  const unit = await purchase(alice, 'Paid');
  await answersWithBatch(bulk([e, f], 'link_sealed_unit', { unit_id: `${unit}`, total: '6', method: 'equal' }),
    { message: '2 linked, $6.00 split across 2', affected: 2 });
  assert.deepStrictEqual(await column([e, f], 'purchase_price'), [3, 3]);
  // Nothing of the caller's selected: the unit's cards are priced again.
  await newEvents();
  await answersWithBatch(bulk([bobs], 'link_sealed_unit', { unit_id: unit, total: 10, method: 'equal' }),
    { message: '2 linked, $10.00 split across 2', affected: 0 });
  assert.deepStrictEqual(await column([e, f, bobs], 'purchase_price'), [5, 5, null]);
  assert.deepStrictEqual((await newEvents()).map(ev => [ev.entry_id, ev.changes]),
    [[e, {
      purchase_price: [3, 5], box_share: [3, 5],
      sealed_splits: { [unit]: [{ split_method: 'equal', split_total: 6 }, { split_method: 'equal', split_total: 10 }] },
    }], [f, { purchase_price: [3, 5], box_share: [3, 5] }]]);
}

// Undoing a link puts back every price it replaced: the copies linked, the ones
// linked before them, and the boxes that came out of the same unit.
async function sealedLinksUndone() {
  const purchase = async (name, price, source = null) => {
    const id = (await db.run(`INSERT INTO sealed_purchases (user_id, product_name, game, unit_price, expected_cards, source_unit_id) VALUES (?, ?, 'mtg', ?, 2, ?)`, [alice, name, price, source])).lastID;
    return { id, unit: (await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [id])).lastID };
  };
  const state = async (ids, box) => ({
    paid: await column(ids, 'purchase_price'), unit: await column(ids, 'sealed_unit_id'),
    box: (await db.get(`SELECT unit_price FROM sealed_purchases WHERE id = ?`, [box.id])).unit_price,
  });
  const outer = await purchase('Outer', 12);
  const inner = await purchase('Inner', 7.5, outer.unit);
  const ids = [await copy('mtg-a', { purchase_price: 81.07 }), await copy('mtg-b', { purchase_price: 63.11 })];
  const start = await state(ids, inner);
  const link = async (id) => (await bulk([id], 'set_sealed_unit', outer.unit)).body.history_batch;

  const first = await link(ids[0]);
  const between = await state(ids, inner);
  assert.notStrictEqual(between.paid[0], 81.07);
  assert.notStrictEqual(between.box, 7.5, "the box's own price is split again too");
  const second = await link(ids[1]);
  // By value, mtg-a's part of the two happens to be what it was alone; the box's is not.
  assert.notStrictEqual((await state(ids, inner)).box, between.box, 'split again');
  assert.deepStrictEqual((await state(ids, inner)).paid.map(p => p.toFixed(2)), ['4.00', '2.00']);
  assert.deepStrictEqual(await undo(second), { status: 200, body: { restored: 1, kept: 0, missing: 0, found: true } });
  assert.deepStrictEqual(await state(ids, inner), between);
  assert.deepStrictEqual((await undo(first)).body, { restored: 1, kept: 0, missing: 0, found: true });
  assert.deepStrictEqual(await state(ids, inner), start);

  // A price typed in since the link stays.
  const again = await link(ids[0]);
  await db.run(`UPDATE collection SET purchase_price = 5 WHERE id = ?`, [ids[0]]);
  await undo(again);
  assert.deepStrictEqual([(await row(ids[0])).purchase_price, (await row(ids[0])).sealed_unit_id], [5, null]);

  // Unlinking is undone, unless the unit is gone.
  await link(ids[0]);
  let off = (await bulk([ids[0]], 'set_sealed_unit', null)).body.history_batch;
  await undo(off);
  assert.strictEqual((await row(ids[0])).sealed_unit_id, outer.unit);
  off = (await bulk([ids[0]], 'set_sealed_unit', null)).body.history_batch;
  await db.run(`DELETE FROM sealed_purchases WHERE id IN (?, ?)`, [inner.id, outer.id]);
  assert.strictEqual((await undo(off)).status, 200);
  assert.strictEqual((await row(ids[0])).sealed_unit_id, null);
  await newEvents();
}

// A container that sorts itself closes the gaps a bulk move leaves; a Custom one
// keeps them. Either way an Undo puts the cards back.
async function movesCloseGaps() {
  const names = ['Ant', 'Bee', 'Cat', 'Dog', 'Elk'];
  for (const name of names) await card(`mtg-gap-${name}`, name);
  const fill = async (type, sort) => {
    const box = await container(`${sort} ${type}`, type, { sort_order: sort, capacity: 9 });
    const ids = [];
    for (const [i, name] of names.entries()) ids.push(await copy(`mtg-gap-${name}`, { location_id: box.id, compartment_id: box.page, position: (i + 1) * 1000 }));
    return { box, ids };
  };
  const slots = async ({ box }) => (await db.all(
    `SELECT cc.name || CAST(c.position / 1000 AS INTEGER) AS slot FROM collection c JOIN card_cache cc ON cc.id = c.card_id WHERE c.compartment_id = ? ORDER BY c.position`, [box.page]
  )).map(r => r.slot).join(' ');
  const full = 'Ant1 Bee2 Cat3 Dog4 Elk5';

  for (const [type, sort, left] of [
    ['Binder', 'name-asc', 'Bee1 Dog2 Elk3'], ['Box', 'name-asc', 'Bee1 Dog2 Elk3'],
    ['Binder', 'custom', 'Bee2 Dog4 Elk5'], ['Box', 'custom', 'Bee2 Dog4 Elk5'],
  ]) {
    const what = `${type}, ${sort}`;
    const from = await fill(type, sort);
    const taken = [from.ids[0], from.ids[2]];
    let res = await bulk(taken, 'move', null);
    assert.strictEqual(await slots(from), left, `${what}, to Unsorted`);
    const back = await fetch(`${base}/api/collection/restore-placement`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ placements: res.body.previous }),
    });
    assert.deepStrictEqual(await back.json(), { restored: 2, unplaced: 0 }, what);
    assert.strictEqual(await slots(from), full, `${what}, undone`);

    const to = await container(`To ${what}`, 'Binder', { capacity: 9 });
    await copy('mtg-gap-Bee', { location_id: to.id, compartment_id: to.page, position: 1000 });
    res = await bulk(taken, 'move', to.id);
    assert.strictEqual(await slots(from), left, `${what}, to a container`);
    assert.strictEqual(await slots({ box: to }), 'Ant1 Bee2 Cat3');
    assert.deepStrictEqual((await undo(res.body.history_batch)).body, { restored: 2, kept: 0, missing: 0, found: true }, what);
    assert.strictEqual(await slots(from), full, `${what}, undone from a container`);
    assert.strictEqual(await slots({ box: to }), 'Bee1');
  }
  await newEvents();
}

async function moveToUnsorted() {
  const box = await container('From', 'Box');
  const a = await copy('mtg-a', { location_id: box.id, compartment_id: box.page, position: 1000 });
  const loose = await copy('mtg-a');
  const theirs = await copy('mtg-a', { user_id: bob });
  for (const value of [null, '', 0]) {
    await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = 1000 WHERE id = ?`, [box.id, box.page, a]);
    const res = await bulk([loose, a, theirs], 'move', value);
    assert.match(res.body.history_batch, UUID);
    assert.deepStrictEqual(res.body, {
      message: '2 moved', affected: 2, container_full: false, rule_rejected: 0, history_batch: res.body.history_batch,
      previous: [{ entry_id: a, location_id: box.id, compartment_id: box.page, position: 1000 }],
    });
    assert.deepStrictEqual(await where(a), [null, null, 0]);
    assert.deepStrictEqual(await newEvents(), [{
      entry_id: a, card_id: 'mtg-a', event: 'moved', batch_id: res.body.history_batch,
      changes: { location_id: [box.id, null], compartment_id: [box.page, null], position: [1000, 0] },
    }]);
  }
  await answers(bulk([loose], 'move', null), 200,
    { message: '1 moved', affected: 1, container_full: false, rule_rejected: 0, history_batch: null, previous: [] });
}

async function moveToContainer() {
  const from = await container('Source', 'Box');
  const to = await container('Target', 'Box', { game: 'mtg' });
  const bolt = await copy('mtg-b', { location_id: from.id, compartment_id: from.page, position: 1000 });
  const ring = await copy('mtg-a', { location_id: from.id, compartment_id: from.page, position: 2000 });
  const pika = await copy('pk-1', { location_id: from.id, compartment_id: from.page, position: 3000 });
  await refused({ entry_ids: [ring], action: 'move', value: 999999 }, 400, { error: "Couldn't find that binder or box" });
  await refused({ entry_ids: [ring], action: 'move', value: -5 }, 400, { error: "Couldn't find that binder or box" });
  const theirs = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Bob box', 'Box', ?)`, [bob])).lastID;
  await refused({ entry_ids: [ring], action: 'move', value: theirs }, 400, { error: "Couldn't find that binder or box" });
  // A value that is no id is a mistake, not "Unsorted".
  for (const value of ['unassign', 'box', {}, true]) {
    await refused({ entry_ids: [ring], action: 'move', value }, 400, { error: "Couldn't find that binder or box" });
  }
  await rollsBack(`BEFORE UPDATE OF position ON collection WHEN NEW.id = ${bolt}`, { entry_ids: [ring, bolt], action: 'move', value: to.id });

  let res = await bulk([ring, pika, bolt], 'move', `${to.id}`);
  assert.match(res.body.history_batch, UUID);
  assert.deepStrictEqual(res, {
    status: 200,
    body: {
      message: "2 moved, 1 aren't allowed there",
      affected: 2, container_full: false, rule_rejected: 1, history_batch: res.body.history_batch,
    },
  });
  // Sorted by name in the new container, and the source closes up.
  assert.deepStrictEqual(await where(bolt), [to.id, to.page, 1000]);
  assert.deepStrictEqual(await where(ring), [to.id, to.page, 2000]);
  assert.deepStrictEqual(await where(pika), [from.id, from.page, 1000]);
  assert.deepStrictEqual((await newEvents()).map(e => [e.entry_id, e.event, e.changes.location_id, e.batch_id]),
    [ring, bolt].map(id => [id, 'moved', [from.id, to.id], res.body.history_batch]));

  // Already there: placed again, counted, and an event with nothing in it if nothing moved.
  res = await bulk([bolt], 'move', to.id);
  assert.deepStrictEqual([res.body.message, res.body.affected], ['1 moved', 1]);
  assert.strictEqual((await newEvents()).length, 1);

  await db.run(`UPDATE locations SET locked = 1`);
  const full = await container('Full', 'Binder', { capacity: 1 });
  await copy('mtg-a', { location_id: full.id, compartment_id: full.page, position: 1000 });
  const loose = await copy('mtg-a');
  const picky = await copy('mtg-b');
  res = await bulk([loose, picky], 'move', full.id);
  assert.deepStrictEqual(res.body, {
    message: "0 moved, 2 didn't fit",
    affected: 0, container_full: true, rule_rejected: 0, history_batch: null,
  });
  assert.deepStrictEqual(await where(loose), [null, null, 0]);
  assert.deepStrictEqual(await newEvents(), []);
  await db.run(`UPDATE locations SET locked = 0`);
}

async function main() {
  await db.initDb();
  alice = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('alice', 'x', 'admin', 'a')`)).lastID;
  bob = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('bob', 'x', 'member', 'b')`)).lastID;
  await card('mtg-a', 'Sol Ring', 'mtg', 2);
  await card('mtg-b', 'Lightning Bolt');
  await card('mtg-dear', 'Dear', 'mtg', 6);
  await card('mtg-free', 'Free', 'mtg', 0);
  await card('pk-1', 'Pikachu', 'pokemon');

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: alice, role: 'admin' }; next(); });
  app.use('/api', require('../src/routes/collection'));
  base = await new Promise(resolve => { server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });

  for (const part of [requestIsChecked, fieldActions, deleting, listType, purchaseSplit, decks, sealedUnits, sealedLinksUndone, moveToUnsorted, moveToContainer, movesCloseGaps]) {
    await part();
    console.log(`PASS: ${part.name}`);
  }
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
