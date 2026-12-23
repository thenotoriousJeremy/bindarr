import test from 'node:test';
import assert from 'node:assert/strict';
import { undoFor, placementUndo, deckCardUndo, addedUndo, looseUndo, runUndo, undoResult, undoToast, parseSqliteUtc, daysLeft, resortUndo, trashCount, trashUndo, undoSaid } from './undo.js';

test('a delete offers its trash batch back, other bulk actions offer nothing', () => {
  assert.deepEqual(undoFor('delete', null, { trash_batch: 'b-1' }), { kind: 'trash', batch: 'b-1' });
  assert.equal(undoFor('delete', null, { affected: 0, trash_batch: null }), null, 'nothing was deleted');
  assert.equal(undoFor('trade', null, { affected: 2 }), null);
  assert.equal(undoFor('condition', 'Near Mint', { affected: 2 }), null);
  assert.equal(undoFor('delete', null, null), null);
});

test('a move to Unsorted offers its old placements; a move into a container does not', () => {
  const previous = [{ entry_id: 1, location_id: 2, compartment_id: 3, position: 4000 }];
  assert.deepEqual(undoFor('move', null, { previous }), { kind: 'placement', placements: previous });
  assert.equal(undoFor('move', null, { previous: [] }), null, 'every copy was already unsorted');
  assert.equal(undoFor('move', '7', { previous }), null);
});

test('cards put away all at once are taken out again', async () => {
  assert.equal(looseUndo([]), null);
  let sent;
  await runUndo(looseUndo([4, 5]), async (url, options) => { sent = [url, JSON.parse(options.body)]; return { ok: true, json: async () => ({}) }; });
  assert.deepEqual(sent, ['/api/collection/bulk', { entry_ids: [4, 5], action: 'move', value: null }]);
});

test('single-copy unfile and deck removal build their own undo', () => {
  assert.deepEqual(placementUndo({ entry_id: 9, location_id: 1, compartment_id: 2, position: 3000 }), {
    kind: 'placement', placements: [{ entry_id: 9, location_id: 1, compartment_id: 2, position: 3000 }]
  });
  assert.equal(placementUndo({ entry_id: 9, location_id: null, compartment_id: null }), null);
  assert.deepEqual(deckCardUndo(5, { id: 'mtg-x', quantity: 3 }), { kind: 'deckCard', deckId: 5, cardId: 'mtg-x', quantity: 3 });
  assert.deepEqual(deckCardUndo(5, { id: 'mtg-x', quantity: 2, board: 'side' }),
    { kind: 'deckCard', deckId: 5, cardId: 'mtg-x', quantity: 2, board: 'side' }, 'a sideboard card goes back to the sideboard');
  assert.equal(deckCardUndo(5, { id: 'mtg-x', quantity: 0 }), null);
  assert.equal(deckCardUndo(null, { id: 'mtg-x', quantity: 1 }), null);
});

test('runUndo calls the inverse endpoint and never throws', async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push([url, init.method, init.body]);
    return { ok: true, json: async () => ({ restored: 2 }) };
  };
  assert.deepEqual(await runUndo({ kind: 'trash', batch: 'a/b' }, fake), { ok: true, data: { restored: 2 } });
  await runUndo({ kind: 'placement', placements: [{ entry_id: 1 }] }, fake);
  await runUndo({ kind: 'deckCard', deckId: 4, cardId: 'c', quantity: 2 }, fake);
  await runUndo({ kind: 'deckCard', deckId: 4, cardId: 'c', quantity: 1, board: 'side' }, fake);
  assert.deepEqual(calls, [
    ['/api/collection/trash/a%2Fb/restore', 'POST', undefined],
    ['/api/collection/restore-placement', 'POST', JSON.stringify({ placements: [{ entry_id: 1 }] })],
    ['/api/decks/4/cards', 'POST', JSON.stringify({ card_id: 'c', quantity: 2 })],
    ['/api/decks/4/cards', 'POST', JSON.stringify({ card_id: 'c', quantity: 1, board: 'side' })],
  ]);
  const down = async () => { throw new Error('offline'); };
  assert.deepEqual(await runUndo({ kind: 'trash', batch: 'x' }, down), { ok: false, data: {} });
});

test('undoResult says when copies could not go back to their slot', () => {
  const trash = { kind: 'trash', batch: 'b' };
  assert.deepEqual(undoResult(trash, { ok: true, data: { restored: 3, unsorted: 0 } }), { key: 'undo.restored', values: { count: 3 } });
  assert.deepEqual(undoResult(trash, { ok: true, data: { restored: 3, unsorted: 1 } }), { key: 'undo.restoredSomeUnsorted', values: { count: 3, unsorted: 1 } });
  assert.deepEqual(undoResult(trash, { ok: false, data: {} }), { key: 'undo.failed', values: {} });
  const placement = { kind: 'placement', placements: [] };
  assert.deepEqual(undoResult(placement, { ok: true, data: { restored: 1, unplaced: 1 } }), { key: 'undo.placedSomeUnsorted', values: { count: 1 } });
  assert.deepEqual(undoResult(placement, { ok: true, data: { restored: 1, unplaced: 0 } }), { key: 'undo.done', values: {} });
});

test('undoResult says when a restored wishlist row went back on the Wishlist', () => {
  const trash = { kind: 'trash', batch: 'b' };
  assert.deepEqual(undoResult(trash, { ok: true, data: { restored: 0, unsorted: 0, wishlisted: 2 } }),
    { key: 'undo.wishlisted', values: { count: 2 } }, 'not "Restored 0 cards"');
  assert.deepEqual(undoResult(trash, { ok: true, data: { restored: 3, unsorted: 0, wishlisted: 1 } }),
    { key: 'undo.restoredSomeWishlisted', values: { count: 3, wishlisted: 1 } });
});

test('an add is undone by deleting its copies for good, then putting the list item back', async () => {
  assert.equal(addedUndo([]), null, 'nothing added, nothing to undo');
  assert.equal(addedUndo(null), null);
  assert.deepEqual(addedUndo([4, 5]), { kind: 'added', ids: [4, 5], listItem: null });
  const item = { card_id: 'sv1-1', quantity_wanted: 2, any_printing: 0, condition_min: null, language: null, notes: '' };
  const undo = addedUndo([4, 5, 6], { listId: 9, item });
  assert.deepEqual(undo.listItem, { listId: 9, item });

  const calls = [];
  const fake = (status = {}) => async (url, init) => {
    calls.push([url, init.method, init.body]);
    const code = status[url] ?? 200;
    return { ok: code < 300, status: code, json: async () => ({}) };
  };
  const result = await runUndo(undo, fake({ '/api/collection/5?trash=0': 404 }));
  assert.deepEqual(result, { ok: true, data: { removed: 3, relisted: true } }, 'a copy already gone counts as deleted');
  assert.deepEqual(calls, [
    ['/api/collection/4?trash=0', 'DELETE', undefined],
    ['/api/collection/5?trash=0', 'DELETE', undefined],
    ['/api/collection/6?trash=0', 'DELETE', undefined],
    ['/api/lists/9/items', 'POST', JSON.stringify(item)],
  ]);

  calls.length = 0;
  const failed = await runUndo(undo, fake({ '/api/collection/4?trash=0': 500 }));
  assert.equal(failed.ok, false);
  assert.ok(!calls.some(([url]) => url.startsWith('/api/lists')), 'the item stays off the list while copies remain');

  assert.deepEqual(undoResult(undo, { ok: true, data: { removed: 3, relisted: true } }), { key: 'addFlow.undoneGotIt', values: { count: 3 } });
  assert.deepEqual(undoResult(addedUndo([1]), { ok: true, data: { removed: 1, relisted: false } }), { key: 'addFlow.undoneAdd', values: { count: 1 } });
  assert.deepEqual(undoResult(undo, failed), { key: 'undo.failed', values: {} });
});

test('undoToast gives no button without an undo', () => {
  assert.equal(undoToast(null, { showToast: () => {}, t: k => k }), undefined);
  assert.equal(typeof undoToast({ kind: 'trash', batch: 'b' }, { showToast: () => {}, t: k => k }).onAction, 'function');
});

test('trash timestamps are UTC and count down in whole days', () => {
  assert.equal(parseSqliteUtc('2026-11-07 12:00:00').toISOString(), '2026-11-07T12:00:00.000Z');
  assert.equal(parseSqliteUtc('garbage'), null);
  const now = Date.parse('2026-11-07T12:00:00Z');
  assert.equal(daysLeft('2026-12-07 12:00:00', now), 30);
  assert.equal(daysLeft('2026-11-08 06:00:00', now), 1, 'part of a day left is a day');
  assert.equal(daysLeft('2026-11-01 00:00:00', now), 0, 'never negative');
  assert.equal(daysLeft(null, now), 0);
});

test('a deck or a list from the trash is named, and a refusal says why', () => {
  const t = (key, values) => `${key}${values ? ` ${JSON.stringify(values)}` : ''}`;
  const undo = trashUndo({ trash_batch: 'b1' });
  assert.deepEqual(undo, { kind: 'trash', batch: 'b1' });
  assert.equal(trashUndo({}), null);
  assert.deepEqual(undoSaid(t, undo, { ok: true, data: { restored: 1, item: { kind: 'deck', id: 3, name: 'Burn' } } }), ['undo.itemBack {"name":"Burn"}']);
  const [why, options] = undoSaid(t, undo, { ok: false, data: { code: 'trash_place_gone', error: 'x' } });
  assert.match(why, /^apiError\.trashPlaceGone/);
  assert.equal(options.error, true);
  assert.match(undoSaid(t, undo, { ok: false, data: { error: 'Internal' } })[0], /^undo\.failed/, "a server's own words are not for a person");
});

test('a re-sort goes back with every copy it moved', () => {
  const placed = [
    { entry: { entry_id: 5 }, was: { compartment_id: 1, position: 2000 }, recommended: { compartment_id: 2, position: 1000 } },
    { entry: { entry_id: 6 }, was: { compartment_id: 1, position: 1000 }, recommended: null },
  ];
  assert.deepEqual(resortUndo(9, placed), { kind: 'resort', location: 9, copies: [
    { id: 5, was: { compartment_id: 1, position: 2000 }, now: { compartment_id: 2, position: 1000 } },
    { id: 6, was: { compartment_id: 1, position: 1000 }, now: { compartment_id: null, position: 0 } },
  ] });
  assert.equal(resortUndo(9, [{ entry: { entry_id: 5 }, recommended: null }]), null, 'an older server does not say where they were');
});

test('the trash counts copies one by one and the rest as things', () => {
  assert.equal(trashCount({ batches: [{ count: 3 }, { count: 1 }], items: [{}, {}] }), 6);
  assert.equal(trashCount(null), null);
});
