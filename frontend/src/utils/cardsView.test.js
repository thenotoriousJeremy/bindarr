import test from 'node:test';
import assert from 'node:assert/strict';
import { DISPLAY, FILTERS, copiesIn, describeCopies, filterCopies, filtersOn, inScope, parseScope, readView, sameView, showsCopies, sortCopies, stackOptionsOf, viewToSave } from './cardsView.js';

const copy = (entry_id, more) => ({ entry_id, card_id: `c${entry_id}`, name: `Card ${entry_id}`, game: 'pokemon', quantity: 1, condition: 'Near Mint', printing: 'Normal', language: 'English', added_at: `2026-12-0${entry_id} 10:00:00`, ...more });
const ROWS = [
  copy(1, { name: 'Pikachu', price_trend: 2, purchase_price: 1, tag_ids: [3], location_id: 5, set_name: 'Base', favorite: 1 }),
  copy(2, { name: 'Mew', price_trend: 9, is_trade: 1, quantity: 2, condition: 'Lightly Played', added_at: '2026-12-02 23:59:59' }),
  copy(3, { name: 'Eevee', price_trend: null, purchase_price: 4, grader: 'PSA', notes: 'from Ana', checked_out_qty: 1, deck_count: 1 }),
];
const all = describeCopies(ROWS, { tagById: new Map([[3, { name: 'Grail' }]]), placeNames: new Map([[5, 'Kanto binder']]) });
const left = (change) => filterCopies(all, readView(change)).map(r => r.entry_id);

test('a part of the address says what the page shows, and which copies are in it', () => {
  assert.deepEqual(parseScope(null), { kind: 'all', id: null });
  assert.deepEqual(parseScope('for-trade'), { kind: 'trade', id: null });
  assert.deepEqual(parseScope('tags/3'), { kind: 'tag', id: 3 });
  assert.deepEqual(parseScope('lists/7'), { kind: 'list', id: 7 });
  assert.equal(showsCopies(parseScope('views/2')), true);
  for (const page of ['wishlist', 'lists/7', 'trash']) assert.equal(showsCopies(parseScope(page)), false, page);

  const ids = (page) => inScope(all, parseScope(page)).map(r => r.entry_id);
  assert.deepEqual(ids(null), [1, 2, 3]);
  assert.deepEqual(ids('unsorted'), [2, 3]);
  assert.deepEqual(ids('for-trade'), [2]);
  assert.deepEqual(ids('favorites'), [1]);
  assert.deepEqual(ids('tags/3'), [1]);
  assert.equal(copiesIn(all), 4, 'copies, not rows');
});

test('each filter leaves the copies it should', () => {
  assert.deepEqual(left({}), [1, 2, 3]);
  assert.deepEqual(left({ searchFilter: 'mew' }), [2]);
  assert.deepEqual(left({ searchFilter: 'ana' }), [3], 'also in a note');
  assert.deepEqual(left({ searchFilter: 'tag:Grail' }), [1]);
  assert.deepEqual(left({ locationFilter: ['unassigned'] }), [2, 3]);
  assert.deepEqual(left({ locationFilter: [5], conditionFilter: ['Near Mint'] }), [1]);
  assert.deepEqual(left({ graderFilter: ['__graded'] }), [3]);
  assert.deepEqual(left({ graderFilter: ['Raw'] }), [1, 2], 'none written means raw');
  assert.deepEqual(left({ minPriceFilter: '2', maxPriceFilter: '5' }), [1]);
  assert.deepEqual(left({ gainMin: '0' }), [1], 'nothing paid, nothing gained');
  assert.deepEqual(left({ gainMax: '0' }), [3]);
  assert.deepEqual(left({ addedFrom: '2026-12-02', addedTo: '2026-12-02' }), [2], 'the whole of the last day');
  assert.deepEqual(left({ deckFilter: 'in' }), [3]);
  assert.deepEqual(left({ deckFilter: 'none', tradeOnly: true }), [2]);
  assert.deepEqual(left({ notCheckedOutOnly: true, favoriteOnly: true }), [1]);
});

test('the order: what is not known comes last both ways', () => {
  const order = (sortBy) => sortCopies([...all], sortBy, []).map(r => r.entry_id);
  assert.deepEqual(order('added-newest'), [3, 2, 1]);
  assert.deepEqual(order('name-asc'), [3, 2, 1]);
  assert.deepEqual(order('paid-desc'), [3, 1, 2]);
  assert.deepEqual(order('paid-asc'), [1, 3, 2]);
  assert.deepEqual(order('condition-asc').at(-1), 2);
});

test('quantity orders by the copies each stack holds, each row being one copy', () => {
  const rows = [
    copy(1, { card_id: 'pika', name: 'Pikachu' }),
    copy(2, { card_id: 'mew', name: 'Mew' }),
    copy(3, { card_id: 'eevee', name: 'Eevee', printing: 'Holofoil' }),
    copy(4, { card_id: 'mew', name: 'Mew' }),
    copy(5, { card_id: 'eevee', name: 'Eevee' }),
    copy(6, { card_id: 'mew', name: 'Mew', condition: 'Damaged' }),
    copy(7, { card_id: 'eevee', name: 'Eevee' }),
  ];
  const names = (stacks) => [...new Set(sortCopies([...rows], 'qty-desc', [], stacks).map(r => r.name))];
  assert.deepEqual(names({}), ['Mew', 'Eevee', 'Pikachu'], 'three Mews, three Eevees, one Pikachu');
  // Split by finish: the two plain Eevees are one stack and the holo another.
  const byFinish = sortCopies([...rows], 'qty-desc', [], { byPrinting: true }).map(r => r.entry_id);
  assert.deepEqual(byFinish.slice(0, 3).sort(), [2, 4, 6], 'the three Mews first');
  assert.deepEqual(byFinish.at(-1) === 1 || byFinish.at(-1) === 3, true, 'a stack of one last');
});

test('quantity keeps the copies of a card together when their counts tie', () => {
  const rows = [
    copy(1, { card_id: 'mew', name: 'Mew' }),
    copy(2, { card_id: 'abra', name: 'Abra' }),
    copy(3, { card_id: 'mew', name: 'Mew' }),
    copy(4, { card_id: 'abra', name: 'Abra' }),
  ];
  assert.deepEqual(sortCopies(rows, 'qty-desc', []).map(r => r.name), ['Mew', 'Mew', 'Abra', 'Abra']);
});

test('a saved view reads whole, however old or odd it is', () => {
  assert.deepEqual({ ...readView(null), columns: null }, { ...FILTERS, ...DISPLAY });
  const view = readView({ sortBy: 'gone', viewMode: 'cube', tagFilter: 'x', setFilter: ['Base'], other: 1 });
  assert.equal(view.sortBy, DISPLAY.sortBy);
  assert.equal(view.viewMode, DISPLAY.viewMode);
  assert.deepEqual(view.tagFilter, []);
  assert.deepEqual(view.setFilter, ['Base']);
  assert.equal('other' in view, false);
  assert.equal(filtersOn(view), 1);
  assert.equal(sameView({ setFilter: ['Base'] }, view), true);
  assert.equal(sameView({ setFilter: ['Fossil'] }, view), false);
  assert.deepEqual(stackOptionsOf(readView({ stackCards: false, stackByCondition: true })), {});
});

test('a view saved on the page of a tag, or of what is for trade, shows that page', () => {
  const same = (page) => assert.deepEqual(left(viewToSave(readView({}), parseScope(page))), inScope(all, parseScope(page)).map(r => r.entry_id), page);
  for (const page of ['unsorted', 'for-trade', 'favorites', 'tags/3']) same(page);
});
