import test from 'node:test';
import assert from 'node:assert/strict';
import { sortRows, eachGain, eachValue, eachPaid, readColumns, DEFAULT_COLUMNS } from './collectionTable.js';
import { stackCollectionRows } from './stackTiles.js';

const row = (entry_id, extra = {}) => ({
  entry_id, card_id: `c${entry_id}`, name: `Card ${entry_id}`, quantity: 1, condition: 'Near Mint', printing: 'Normal',
  language: 'English', price_trend: 1, purchase_price: 0, ...extra,
});

test('a stack shows what one of its copies comes to; a gain needs a price paid', () => {
  const [stack] = stackCollectionRows([
    row(1, { card_id: 'x', price_trend: 6, purchase_price: 1 }), row(2, { card_id: 'x', price_trend: 4, purchase_price: 0 }),
    row(3, { card_id: 'x', price_trend: 2, purchase_price: 3 }),
  ]);
  assert.equal(eachValue(stack), 4);
  assert.equal(eachPaid(stack), 2, 'of the two with a price paid');
  assert.equal(eachGain(stack), 2, 'the copy with none counts for nothing');
  assert.equal(eachPaid(row(3)), null);
  assert.equal(eachGain(row(3, { price_trend: 5 })), null, 'nothing paid on record: no gain to show');
  assert.equal(eachGain(row(4, { price_trend: 5, purchase_price: 6 })), -1);
});

test('sorting by a column puts rows without a value last, both ways', () => {
  const rows = [row(1, { number: '12' }), row(2, { number: '3' }), row(3, { number: '' }), row(4, { number: '100a' })];
  assert.deepEqual(sortRows(rows, { key: 'number' }).map(r => r.entry_id), [2, 1, 4, 3]);
  assert.deepEqual(sortRows(rows, { key: 'number', dir: 'desc' }).map(r => r.entry_id), [4, 1, 2, 3]);
  const conditions = [row(1, { condition: 'Damaged' }), row(2), row(3, { condition: 'Lightly Played' })];
  assert.deepEqual(sortRows(conditions, { key: 'condition' }).map(r => r.entry_id), [2, 3, 1], 'best condition first');
  const gains = [row(1, { price_trend: 5, purchase_price: 1 }), row(2, { price_trend: 9 }), row(3, { price_trend: 2, purchase_price: 3 })];
  assert.deepEqual(sortRows(gains, { key: 'gain', dir: 'desc' }).map(r => r.entry_id), [1, 3, 2]);
  assert.equal(sortRows(rows, { key: 'nope' }), rows, 'an unknown column leaves the order alone');
});

test('saved columns keep the known ones, in one order, the card first', () => {
  assert.deepEqual(readColumns(['tags', 'qty', 'bogus', 'card']), ['card', 'qty', 'tags']);
  assert.deepEqual(readColumns(null), DEFAULT_COLUMNS);
});
