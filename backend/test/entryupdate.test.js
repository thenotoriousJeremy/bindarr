// PUT /api/collection/:id, branch by branch: the exact answer and status, the
// rows and history it writes, the order it refuses things in, and what is rolled
// back when a write fails part way.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-entryupdate-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const cardApi = require('../src/utils/cardApi');
const tcgdexApi = require('../src/tcgdexApi');

// No provider in this test: what each lookup answers is set by the case using it.
let providerCard = () => null;
let inLanguage = () => null;
cardApi.hydrate = async () => {};
cardApi.getCardById = async (id) => providerCard(id);
cardApi.printingInLanguage = async (card, language) => inLanguage(card, language);
tcgdexApi.learnEnglishName = async (card) => card;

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

const put = async (id, body) => {
  const res = await fetch(`${base}/api/collection/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

const row = (id) => db.get(`SELECT * FROM collection WHERE id = ?`, [id]);
const pick = async (id, fields) => {
  const r = await row(id);
  return Object.fromEntries(fields.map(f => [f, r[f]]));
};
const where = (id) => pick(id, ['location_id', 'compartment_id', 'position']);

let eventMark = 0;
const newEvents = async () => {
  const rows = await db.all(`SELECT * FROM collection_events WHERE id > ? ORDER BY id`, [eventMark]);
  if (rows.length) eventMark = rows[rows.length - 1].id;
  return rows.map(r => ({ user_id: r.user_id, entry_id: r.entry_id, card_id: r.card_id, event: r.event, changes: r.changes && JSON.parse(r.changes), batch_id: r.batch_id }));
};

// The answer of an edit that changed nothing about stacks or placement.
const saved = (extra = {}) => ({
  history_batch: null,
  message: 'Card saved',
  placement: null,
  container_full: false,
  rule_rejected: false,
  unplaced_copies: 0,
  trash_batch: null,
  added_batch: null,
  ...extra,
});

async function ok(id, body, extra = {}) {
  const res = await put(id, body);
  assert.strictEqual(res.status, 200, `${JSON.stringify(body)}: ${JSON.stringify(res.body)}`);
  const expected = saved(extra);
  if (extra.history_batch === true) {
    assert.match(res.body.history_batch, /^[0-9a-f-]{36}$/);
    expected.history_batch = res.body.history_batch;
  }
  assert.deepStrictEqual(res.body, expected, JSON.stringify(body));
  return res.body;
}

async function refused(id, body, status, answer) {
  const before = await db.all(`SELECT * FROM collection ORDER BY id`);
  const res = await put(id, body);
  assert.deepStrictEqual(res, { status, body: answer }, JSON.stringify(body));
  assert.deepStrictEqual(await db.all(`SELECT * FROM collection ORDER BY id`), before, `${JSON.stringify(body)} wrote nothing`);
  assert.deepStrictEqual(await newEvents(), [], `${JSON.stringify(body)} recorded nothing`);
}

const card = (id, name, game = 'mtg', extra = {}) => db.run(
  `INSERT INTO card_cache (id, name, printed_name, game, language, price_trend) VALUES (?, ?, ?, ?, ?, ?)`,
  [id, name, extra.printed_name || null, game, extra.language || 'English', extra.price ?? 1]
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
const order = async (page) => (await db.all(`SELECT id FROM collection WHERE compartment_id = ? ORDER BY position`, [page])).map(r => r.id);

async function requestIsChecked() {
  const entry = await copy('mtg-a');
  const theirs = await copy('mtg-a', { user_id: bob });
  const notFound = { error: "That card isn't in your collection anymore", code: 'entry_not_found' };
  await refused(999999, { notes: 'x' }, 404, notFound);
  await refused(theirs, { notes: 'x' }, 404, notFound);
  // Not found is said before anything about the body.
  await refused(theirs, { condition: 'Mint' }, 404, notFound);

  const quantity = { error: 'quantity must be a whole number from 1 to 9999' };
  for (const bad of [0, -1, 2.5, 'two', null, 10000]) await refused(entry, { quantity: bad }, 400, quantity);
  await refused(entry, { quantity: 0, condition: 'Mint' }, 400, quantity);
  await refused(entry, { condition: 'Mint', printing: 'Shiny' }, 400, { error: 'Invalid condition' });
  await refused(entry, { printing: 'Shiny' }, 400, { error: 'Invalid printing' });
  await refused(entry, { printing: 'Reverse Holofoil', list_type: 'nope' }, 400,
    { error: "mtg cards don't come in Reverse Holofoil", code: 'printing_not_in_game', params: { printing: 'Reverse Holofoil', game: 'mtg' } });
  await refused(entry, { list_type: 'nope', game: 'chess' }, 400, { error: 'Invalid list_type. One of: collection, wishlist' });
  await refused(entry, { game: 'chess', purchase_price: -1 }, 400, { error: 'Invalid game' });
  await refused(entry, { purchase_price: -1, added_at: 'x' }, 400, { error: 'Enter a price of 0 or more' });
  await refused(entry, { added_at: 'x', grader: 'ACME' }, 400, { error: 'added_at must be a date and time that is not in the future', code: 'invalid_added_at' });
  await refused(entry, { grader: 'ACME', market_value: -1 }, 400, { error: 'Invalid grader. One of: Raw, PSA, BGS, CGC, SGC, TAG, AGS' });
  for (const grade of [0, 11, 'ten']) await refused(entry, { grader: 'PSA', grade }, 400, { error: 'Enter a grade from 1 to 10' });
  for (const value of [-1, 'lots']) {
    await refused(entry, { market_value: value, sealed_unit_id: 'x' }, 400, { error: 'Enter a value of 0 or more', code: 'invalid_market_value' });
  }
  for (const unit of ['x', 0, -2, 1.5]) await refused(entry, { sealed_unit_id: unit }, 404, { error: "Couldn't find that sealed product" });

  await refused(entry, { language: 'Klingon', list_type: 'nope' }, 400, { error: 'Invalid language', code: 'invalid_language' });
  // A value the copy already has can be saved as it is, whatever it is.
  const foreign = await copy('mtg-a', { language: 'Klingon' });
  await ok(foreign, { language: 'Klingon' });

  // A finish the game lacks that the copy already has can be saved as it is.
  const odd = await copy('mtg-a', { printing: 'Reverse Holofoil' });
  await ok(odd, { printing: 'Reverse Holofoil' });
}

async function plainFields() {
  const entry = await copy('mtg-a', { notes: 'old' });
  // Nothing asked: nothing written, no history.
  await ok(entry, {});
  assert.deepStrictEqual(await newEvents(), []);

  const body = await ok(entry, {
    condition: 'Damaged', printing: 'Holofoil', purchase_price: '2.50', is_trade: 'yes', favorite: true,
    signed: 1, altered: true, misprint: false, proxy: 0, notes: 'new', added_at: '2020-01-02T03:04:05Z',
  }, { history_batch: true });
  const fields = ['condition', 'printing', 'purchase_price', 'is_trade', 'favorite', 'signed', 'altered', 'misprint', 'proxy', 'notes', 'added_at'];
  assert.deepStrictEqual(await pick(entry, fields), {
    condition: 'Damaged', printing: 'Holofoil', purchase_price: 2.5, is_trade: 1, favorite: 1,
    signed: 1, altered: 1, misprint: 0, proxy: 0, notes: 'new', added_at: '2020-01-02 03:04:05',
  });
  const [event, ...rest] = await newEvents();
  assert.deepStrictEqual(rest, []);
  assert.deepStrictEqual([event.user_id, event.entry_id, event.card_id, event.event, event.batch_id], [alice, entry, 'mtg-a', 'edited', body.history_batch]);
  assert.deepStrictEqual(Object.keys(event.changes), ['condition', 'printing', 'purchase_price', 'notes', 'is_trade', 'favorite', 'added_at', 'signed', 'altered']);
  assert.deepStrictEqual(event.changes.purchase_price, [null, 2.5]);
  assert.deepStrictEqual(event.changes.notes, ['old', 'new']);

  await ok(entry, { purchase_price: null }, { history_batch: true });
  assert.strictEqual((await row(entry)).purchase_price, null);
  await ok(entry, { purchase_price: '' });
  await newEvents();

  // game and list_type are written but are not part of the history.
  await ok(entry, { game: 'pokemon', list_type: 'collection' });
  assert.strictEqual((await row(entry)).game, 'pokemon');
  assert.deepStrictEqual(await newEvents(), []);
}

async function gradingAndValue() {
  const entry = await copy('mtg-a');
  await ok(entry, { grader: 'PSA', grade: '9.5', cert_number: '  123  ' }, { history_batch: true });
  assert.deepStrictEqual(await pick(entry, ['grader', 'grade', 'cert_number']), { grader: 'PSA', grade: 9.5, cert_number: '123' });
  // The same cert on the same copy is not a duplicate.
  await ok(entry, { grader: 'PSA', grade: 9.5, cert_number: '123' });
  const other = await copy('mtg-a');
  await newEvents();
  await refused(other, { grader: 'PSA', grade: 9, cert_number: '123', notes: 'x' }, 409,
    { error: 'PSA cert 123 is already in your collection', code: 'cert_in_use', params: { grader: 'PSA', cert: '123' } });
  await ok(other, { grader: 'AGS', grade: 1.5, cert_number: '00142853' }, { history_batch: true });
  await ok(other, { grader: 'BGS', cert_number: '123' }, { history_batch: true });
  await ok(entry, { grader: 'Raw', grade: 10, cert_number: '999' }, { history_batch: true });
  assert.deepStrictEqual(await pick(entry, ['grader', 'grade', 'cert_number']), { grader: 'Raw', grade: null, cert_number: null });
  await newEvents();

  await ok(entry, { market_value: '12' }, { history_batch: true });
  const typed = await pick(entry, ['market_value', 'market_value_source', 'market_value_at']);
  assert.deepStrictEqual([typed.market_value, typed.market_value_source], [12, 'manual']);
  assert.match(typed.market_value_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  // Saving the same value again stamps the time again.
  await db.run(`UPDATE collection SET market_value_at = '2000-01-01 00:00:00' WHERE id = ?`, [entry]);
  await ok(entry, { market_value: 12 }, { history_batch: true });
  assert.notStrictEqual((await row(entry)).market_value_at, '2000-01-01 00:00:00');
  await ok(entry, { market_value: '' }, { history_batch: true });
  assert.deepStrictEqual(await pick(entry, ['market_value', 'market_value_source', 'market_value_at']),
    { market_value: null, market_value_source: null, market_value_at: null });
  await ok(entry, { market_value: null });
  await newEvents();
}

async function languageAndPrinting() {
  inLanguage = (c, language) => (language === 'Japanese' && c.id === 'mtg-a' ? { id: 'mtg-a-ja' } : null);
  const entry = await copy('mtg-a');
  await ok(entry, { language: 'Japanese' }, { history_batch: true });
  assert.deepStrictEqual(await pick(entry, ['card_id', 'language']), { card_id: 'mtg-a-ja', language: 'Japanese' });
  const [event] = await newEvents();
  assert.deepStrictEqual(event.changes, { language: ['English', 'Japanese'], card_id: ['mtg-a', 'mtg-a-ja'] });
  assert.strictEqual(event.card_id, 'mtg-a-ja', 'the event names the card the copy is now');

  // No printing in that language: the card stays.
  const french = await copy('mtg-a');
  await ok(french, { language: 'French' }, { history_batch: true });
  assert.deepStrictEqual(await pick(french, ['card_id', 'language']), { card_id: 'mtg-a', language: 'French' });
  await newEvents();

  // A provider that fails stops the edit.
  inLanguage = () => { throw new Error('provider down'); };
  const broken = await copy('mtg-a');
  await refused(broken, { language: 'German', notes: 'x' }, 500, { error: "Couldn't save the card", code: 'update_failed' });
  inLanguage = () => ({ id: 'mtg-a-ja' });

  // Another printing of the same card, which wins over the language's printing.
  const moved = await copy('mtg-a');
  await ok(moved, { language: 'Japanese', card_id: 'mtg-a2' }, { history_batch: true });
  assert.deepStrictEqual(await pick(moved, ['card_id', 'language']), { card_id: 'mtg-a2', language: 'Japanese' });
  assert.strictEqual((await db.get(`SELECT price FROM price_history WHERE card_id = 'mtg-a2'`)).price, 3, 'the new printing is priced');
  await ok(moved, { card_id: 'mtg-a2' });
  await newEvents();
  inLanguage = () => null;

  const target = await copy('mtg-a');
  await refused(target, { card_id: 'mtg-none' }, 404, { error: "Couldn't find card mtg-none", code: 'card_not_found' });
  await refused(target, { card_id: null }, 404, { error: "Couldn't find card ", code: 'card_not_found' });
  await refused(target, { card_id: 'pk-1' }, 400, { error: 'Pick a printing from the same game', code: 'printing_other_game' });
  await refused(target, { card_id: 'mtg-b' }, 400, { error: "That's Lightning Bolt. Pick a printing of Sol Ring." });
  // The printed name counts as a name of the card.
  await ok(target, { card_id: 'mtg-printed' }, { history_batch: true });

  // Not cached yet: asked of the provider.
  providerCard = (id) => (id === 'mtg-new' ? { id, name: 'Sol Ring', game: 'mtg', price_trend: 0 } : null);
  await card('mtg-new-row', 'unused');
  const fetched = await copy('mtg-a');
  await db.run(`PRAGMA foreign_keys = OFF`);
  await ok(fetched, { card_id: 'mtg-new' }, { history_batch: true });
  await db.run(`PRAGMA foreign_keys = ON`);
  assert.strictEqual((await row(fetched)).card_id, 'mtg-new');
  providerCard = () => null;
  await db.run(`DELETE FROM collection WHERE id = ?`, [fetched]);
  await newEvents();

  // A copy deleted while the provider was asked is not found inside the write.
  const gone = await copy('mtg-a');
  cardApi.hydrate = async () => { await db.run(`DELETE FROM collection WHERE id = ?`, [gone]); };
  const res = await put(gone, { card_id: 'mtg-a2' });
  cardApi.hydrate = async () => {};
  assert.deepStrictEqual(res, { status: 404, body: { error: "That card isn't in your collection anymore", code: 'entry_not_found' } });
  assert.deepStrictEqual(await newEvents(), []);
}

async function moving() {
  const home = await container('Home', 'Box');
  const away = await container('Away', 'Box');
  const zed = await copy('mtg-z', { location_id: away.id, compartment_id: away.page, position: 1000 });
  const entry = await copy('mtg-a', { location_id: home.id, compartment_id: home.page, position: 1000 });
  const stays = await copy('mtg-b', { location_id: home.id, compartment_id: home.page, position: 2000 });

  let body = await put(entry, { location_id: away.id });
  assert.strictEqual(body.status, 200, JSON.stringify(body.body));
  assert.deepStrictEqual(body.body, saved({ history_batch: body.body.history_batch, placement: body.body.placement }));
  assert.deepStrictEqual(Object.keys(body.body.placement), ['location_id', 'compartment_id', 'position', 'label']);
  assert.deepStrictEqual([body.body.placement.location_id, body.body.placement.compartment_id], [away.id, away.page]);
  assert.match(body.body.placement.label, /Pos 1 \(in Away\)$/);
  assert.deepStrictEqual(await order(away.page), [entry, zed], 'sorted into the new container');
  assert.deepStrictEqual(await where(stays), { location_id: home.id, compartment_id: home.page, position: 1000 }, 'the old one closed up');
  let [event] = await newEvents();
  assert.strictEqual(event.event, 'moved');
  assert.deepStrictEqual(Object.keys(event.changes), ['location_id']
    .concat(event.changes.compartment_id ? ['compartment_id'] : []).concat(event.changes.position ? ['position'] : []));

  // The id sent as text is filed again, as a move to another container is.
  const again = await put(entry, { location_id: String(away.id) });
  assert.deepStrictEqual([again.status, again.body.placement.compartment_id], [200, away.page]);
  await newEvents();

  // A move with another change is an edit.
  await put(entry, { location_id: home.id, notes: 'moved back' });
  [event] = await newEvents();
  assert.strictEqual(event.event, 'edited');

  for (const unsorted of [null, '']) {
    await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = 500 WHERE id = ?`, [home.id, home.page, entry]);
    await ok(entry, { location_id: unsorted }, { history_batch: true });
    assert.deepStrictEqual(await where(entry), { location_id: null, compartment_id: null, position: 0 });
    await newEvents();
  }

  await refused(entry, { location_id: 999999 }, 404, { error: "Couldn't find that binder or box" });
  const bobs = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Bob box', 'Box', ?)`, [bob])).lastID;
  const bobsPage = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 5)`, [bobs])).lastID;
  await refused(entry, { location_id: bobs }, 404, { error: "Couldn't find that binder or box" });

  // compartment_id on its own brings that compartment's container with it.
  await ok(entry, { compartment_id: away.page }, { history_batch: true });
  assert.deepStrictEqual(await where(entry), { location_id: away.id, compartment_id: away.page, position: 0 });
  await ok(entry, { compartment_id: null }, { history_batch: true });
  assert.deepStrictEqual(await where(entry), { location_id: away.id, compartment_id: null, position: 0 });
  await newEvents();
  await refused(entry, { compartment_id: bobsPage }, 404, { error: "Couldn't find that page or row" });
  await refused(entry, { compartment_id: 999999 }, 404, { error: "Couldn't find that page or row" });

  // Rules that refuse the card.
  const picky = await container('Pokemon only', 'Box', { game: 'pokemon' });
  const loose = await copy('mtg-a');
  await ok(loose, { location_id: picky.id }, { rule_rejected: true });
  assert.deepStrictEqual(await where(loose), { location_id: null, compartment_id: null, position: 0 });
  await newEvents();

  // A filed copy the container refuses keeps its slot; the rest of the edit saves.
  const filedMtg = await copy('mtg-a', { location_id: home.id, compartment_id: home.page, position: 9000 });
  await ok(filedMtg, { location_id: picky.id, condition: 'Damaged' }, { history_batch: true, rule_rejected: true });
  assert.deepStrictEqual(await where(filedMtg), { location_id: home.id, compartment_id: home.page, position: 9000 });
  [event] = await newEvents();
  assert.deepStrictEqual([event.event, Object.keys(event.changes)], ['edited', ['condition']]);

  // No room: the copy stays, the rest of the edit saves, a compartment_id is ignored.
  const locked = await container('Locked', 'Box', { locked: 1 });
  await db.run(`UPDATE locations SET locked = 1 WHERE user_id = ? AND id != ?`, [alice, locked.id]);
  const full = await container('Full', 'Binder', { capacity: 1 });
  await copy('mtg-z', { location_id: full.id, compartment_id: full.page, position: 1000 });
  const kept = await copy('mtg-a', { location_id: locked.id, compartment_id: locked.page, position: 3000 });
  await ok(kept, { location_id: full.id, condition: 'Damaged', compartment_id: away.page }, { history_batch: true, container_full: true });
  assert.deepStrictEqual(await where(kept), { location_id: locked.id, compartment_id: locked.page, position: 3000 });
  [event] = await newEvents();
  assert.deepStrictEqual([event.event, Object.keys(event.changes)], ['edited', ['condition']]);
  await ok(kept, { location_id: full.id }, { container_full: true });
  assert.deepStrictEqual(await newEvents(), []);
  await db.run(`UPDATE locations SET locked = 0`);
}

async function resortInPlace() {
  const dated = await container('By date', 'Box', { sort_order: '[{"id":"1","by":"added_at","dir":"desc"}]' });
  const first = await copy('mtg-a', { location_id: dated.id, compartment_id: dated.page, position: 1000, added_at: '2022-01-02 00:00:00' });
  const last = await copy('mtg-a', { location_id: dated.id, compartment_id: dated.page, position: 2000, added_at: '2022-01-01 00:00:00' });
  await ok(last, { added_at: '2022-01-03T00:00:00Z' }, { history_batch: true });
  assert.deepStrictEqual(await order(dated.page), [last, first]);

  // Each field a container can sort by puts the whole compartment back in order,
  // here one that had drifted out of it.
  const drifted = async () => {
    const box = await container('Resort', 'Box');
    const a = await copy('mtg-a', { location_id: box.id, compartment_id: box.page, position: 1000 });
    const b = await copy('mtg-b', { location_id: box.id, compartment_id: box.page, position: 2000 });
    return { box, a, b };
  };
  for (const change of [{ printing: 'Holofoil' }, { language: 'French' }, { favorite: true }, { card_id: 'mtg-a2' }]) {
    const { box, a, b } = await drifted();
    await ok(a, change, { history_batch: true });
    assert.deepStrictEqual(await order(box.page), [b, a], JSON.stringify(change));
  }
  // Other fields leave the order alone.
  const { box, a, b } = await drifted();
  await ok(a, { notes: 'x', condition: 'Damaged', market_value: 50, favorite: false }, { history_batch: true });
  assert.deepStrictEqual(await order(box.page), [a, b]);
  await newEvents();
}

async function quantities() {
  await db.run(`DELETE FROM collection WHERE card_id = 'mtg-z'`);
  const box = await container('Stacks', 'Box', { capacity: 2 });
  const entry = await copy('mtg-z', { location_id: box.id, compartment_id: box.page, position: 1000 });
  const raised = await put(entry, { quantity: 3 });
  assert.strictEqual(raised.status, 200, JSON.stringify(raised.body));
  assert.match(raised.body.added_batch, /^[0-9a-f-]{36}$/);
  assert.deepStrictEqual(raised.body, saved({ added_batch: raised.body.added_batch, unplaced_copies: 1 }));
  let events = await newEvents();
  assert.deepStrictEqual(events.map(e => [e.event, e.batch_id]), [['added', raised.body.added_batch], ['added', raised.body.added_batch]]);

  const lowered = await put(entry, { quantity: '1' });
  assert.match(lowered.body.trash_batch, /^[0-9a-f-]{36}$/);
  assert.deepStrictEqual(lowered.body, saved({ trash_batch: lowered.body.trash_batch }));
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM collection WHERE card_id = 'mtg-z' AND user_id = ? AND location_id = ?`, [alice, box.id])).n, 1);
  await newEvents();
  await db.run(`DELETE FROM collection WHERE card_id = 'mtg-z'`);

  // A named tile is answered with the rows it holds now.
  const one = await copy('mtg-z', { condition: 'Damaged' });
  const two = await copy('mtg-z');
  await ok(one, { quantity: 2, stack_entry_ids: [one, two, 999999] }, { stack_entry_ids: [one, two] });
  await ok(one, { stack_entry_ids: 'nonsense' });
  await refused(one, { quantity: 2, stack_entry_ids: 'x', condition: 'Near Mint' }, 400, { error: 'stack_entry_ids must be a list of collection entry ids' });
  // The new copies are the edited one as it is after the edit.
  const more = await put(one, { quantity: 3, stack_entry_ids: [one, two], condition: 'Heavily Played' });
  assert.strictEqual((await row(more.body.stack_entry_ids.find(id => id !== one && id !== two))).condition, 'Heavily Played');
  await newEvents();
}

async function wishlist() {
  const entry = await copy('mtg-a');
  // The rest of the request is not applied, checked or not.
  const res = await put(entry, { list_type: 'wishlist', game: 'chess', notes: 'x' });
  assert.strictEqual(res.status, 200);
  assert.match(res.body.trash_batch, /^[0-9a-f-]{36}$/);
  assert.deepStrictEqual(res.body, { message: 'Card moved to your wishlist', wishlisted: 1, trash_batch: res.body.trash_batch });
  assert.strictEqual(await row(entry), undefined);
  await newEvents();

  await db.run(`PRAGMA foreign_keys = OFF`);
  const orphan = await copy('mtg-lost');
  await db.run(`PRAGMA foreign_keys = ON`);
  await refused(orphan, { list_type: 'wishlist' }, 422, { error: "Couldn't add this card to your wishlist", code: 'wishlist_failed' });
  await db.run(`DELETE FROM collection WHERE id = ?`, [orphan]);
}

async function sealedLinks() {
  const purchase = async (owner, name) => {
    const id = (await db.run(`INSERT INTO sealed_purchases (user_id, product_name, game) VALUES (?, ?, 'mtg')`, [owner, name])).lastID;
    return (await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [id])).lastID;
  };
  const mine = await purchase(alice, 'Box A');
  const second = await purchase(alice, 'Box B');
  const theirs = await purchase(bob, 'Box C');
  const entry = await copy('mtg-a');
  await refused(entry, { sealed_unit_id: theirs, notes: 'x' }, 404, { error: "Couldn't find that sealed product" });
  await ok(entry, { sealed_unit_id: String(mine) }, { history_batch: true });
  assert.strictEqual((await row(entry)).sealed_unit_id, mine);
  await ok(entry, { sealed_unit_id: mine });
  await newEvents();
  await refused(entry, { sealed_unit_id: second, grader: 'PSA', cert_number: '123' }, 409,
    { error: 'This card came out of another product (Box A). Unlink it first.' });
  for (const unlink of [null, '']) {
    await db.run(`UPDATE collection SET sealed_unit_id = ? WHERE id = ?`, [mine, entry]);
    await ok(entry, { sealed_unit_id: unlink }, { history_batch: true });
    assert.strictEqual((await row(entry)).sealed_unit_id, null);
  }
  await newEvents();
}

async function failureRollsBack() {
  const home = await container('Before', 'Box');
  const away = await container('After', 'Box');
  await card('mtg-roll', 'Rollback');
  const entry = await copy('mtg-roll', { location_id: home.id, compartment_id: home.page, position: 1000 });
  await db.run(`CREATE TRIGGER fail_copy BEFORE INSERT ON collection WHEN NEW.card_id = 'mtg-roll'
                BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  await refused(entry, { location_id: away.id, condition: 'Damaged', quantity: 3 }, 500, { error: "Couldn't save the card", code: 'update_failed' });
  await db.run(`DROP TRIGGER fail_copy`);
}

async function main() {
  await db.initDb();
  alice = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('alice', 'x', 'admin', 'a')`)).lastID;
  bob = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('bob', 'x', 'member', 'b')`)).lastID;
  await card('mtg-a', 'Sol Ring', 'mtg', { price: 2 });
  await card('mtg-a2', 'Sol Ring', 'mtg', { price: 3 });
  await card('mtg-a-ja', 'Sol Ring', 'mtg', { language: 'Japanese' });
  await card('mtg-printed', 'Anneau', 'mtg', { printed_name: 'Sol Ring' });
  await card('mtg-b', 'Lightning Bolt');
  await card('mtg-z', 'Zebra');
  await card('pk-1', 'Pikachu', 'pokemon');

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: alice, role: 'admin' }; next(); });
  app.use('/api', require('../src/routes/collection'));
  base = await new Promise(resolve => { server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });

  for (const part of [requestIsChecked, plainFields, gradingAndValue, languageAndPrinting, moving, resortInPlace, quantities, wishlist, sealedLinks, failureRollsBack]) {
    await part();
    console.log(`PASS: ${part.name}`);
  }
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
