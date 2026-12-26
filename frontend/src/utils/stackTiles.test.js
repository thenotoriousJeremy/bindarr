import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicateRowFilter, mergeAlike, stackCollectionRows, stackPocketCards, stackExtras, groupCopies, mixedFields, spareCopyIds } from './stackTiles.js';

const row = (entry_id, extra = {}) => ({
  entry_id, card_id: 'mtg-a', quantity: 1, condition: 'Near Mint', printing: 'Normal', language: 'English', ...extra,
});

test('a collection tile names every row it stands for, the shown one first', () => {
  const rows = [
    row(5), row(4, { condition: 'Lightly Played' }), row(3), row(2, { condition: 'Lightly Played' }), row(1),
    row(9, { card_id: 'mtg-b' }),
  ];
  const [a, b] = stackCollectionRows(rows);
  assert.equal(a.entry_id, 5, 'the tile is the first row of its group');
  assert.equal(a.quantity, 5);
  assert.deepEqual(a.member_ids, [5, 4, 3, 2, 1], 'the x5 of 3 NM + 2 LP is all five rows');
  assert.deepEqual(b.member_ids, [9]);
});

test('splitting by condition or printing splits the members too', () => {
  const rows = [row(1), row(2, { condition: 'Lightly Played' }), row(3), row(4, { printing: 'Holofoil' })];
  const byCondition = stackCollectionRows(rows, { byCondition: true });
  assert.deepEqual(byCondition.map(t => [t.quantity, t.member_ids]), [[3, [1, 3, 4]], [1, [2]]]);
  const byBoth = stackCollectionRows(rows, { byCondition: true, byPrinting: true });
  assert.deepEqual(byBoth.map(t => t.member_ids), [[1, 3], [2], [4]]);
});

test('tiles keep the order the rows came in, whatever the card ids look like', () => {
  const tiles = stackCollectionRows([row(1, { card_id: 'zzz' }), row(2, { card_id: '42' }), row(3, { card_id: '7' })]);
  assert.deepEqual(tiles.map(t => t.card_id), ['zzz', '42', '7']);
});

test('a stacking pocket names its rows and keeps the filed position', () => {
  const pocket = stackPocketCards([
    row(1, { position: 0 }),
    row(2, { position: 3000, condition: 'Damaged' }),
    row(3, { position: 3000, printing: 'Holofoil' }),
  ]);
  assert.equal(pocket.length, 2, 'a different printing is its own pocket; condition is not');
  assert.equal(pocket[0].quantity, 2);
  assert.deepEqual(pocket[0].member_ids, [1, 2]);
  assert.equal(pocket[0].position, 3000, 'an unplaced copy does not drag the pocket to no position');
  assert.deepEqual(pocket[1].member_ids, [3]);
});

test('the rows themselves are not modified', () => {
  const rows = [row(1), row(2)];
  stackCollectionRows(rows);
  stackPocketCards(rows);
  assert.deepEqual(rows, [row(1), row(2)]);
});

test('duplicates: a card counts when its copies add up to more than one', () => {
  const rows = [
    row(1, { card_id: 'single' }),
    row(2, { card_id: 'pair' }), row(3, { card_id: 'pair', condition: 'Lightly Played' }),
    row(4, { card_id: 'stacked', quantity: 3 }),
    row(5, { card_id: 'foils', printing: 'Foil' }), row(6, { card_id: 'foils' }),
  ];
  const isDup = duplicateRowFilter(rows);
  assert.deepEqual(rows.filter(isDup).map(r => r.entry_id), [2, 3, 4, 5, 6]);

  const byCondition = duplicateRowFilter(rows, { byCondition: true });
  assert.deepEqual(rows.filter(byCondition).map(r => r.entry_id), [4, 5, 6],
    'split by condition: one NM and one LP copy are not duplicates');

  const byPrinting = duplicateRowFilter(rows, { byPrinting: true });
  assert.deepEqual(rows.filter(byPrinting).map(r => r.entry_id), [2, 3, 4],
    'split by printing: a foil and a non-foil are not duplicates');
});

test('a slab never stacks with raw copies, nor one language with another', () => {
  const rows = [
    row(1), row(2, { grader: 'PSA', grade: 10 }), row(3, { grader: 'PSA', grade: 9 }),
    row(4, { language: 'Japanese' }), row(5, { grader: 'Raw' }),
  ];
  const tiles = stackCollectionRows(rows);
  assert.deepEqual(tiles.map(t => t.member_ids), [[1, 5], [2], [3], [4]]);
});

test('a tile counts what its copies are, so a mixed stack can say so', () => {
  const rows = [
    row(1), row(2, { printing: 'Holofoil', is_trade: 1 }), row(3, { condition: 'Lightly Played', favorite: 1 }), row(4, { proxy: 1 }),
  ];
  const [tile] = stackCollectionRows(rows);
  assert.equal(tile.quantity, 4);
  assert.deepEqual(tile.stack.printings, { Normal: 3, Holofoil: 1 });
  assert.equal(tile.stack.mixedPrinting, true);
  assert.equal(tile.stack.mixedCondition, true);
  assert.equal(tile.stack.trade, 1);
  assert.equal(tile.stack.favorite, 1);
  assert.deepEqual(tile.stack.flags, { proxy: 1 });
  assert.deepEqual(stackExtras(tile.stack), [{ printing: 'Holofoil', count: 1 }], 'the odd one out is the badge');
  const [plain] = stackCollectionRows([row(1), row(2)]);
  assert.equal(plain.stack.mixedPrinting, false);
  assert.deepEqual(stackExtras(plain.stack), []);
});

test('the copies of a stack group by everything that tells them apart', () => {
  const copies = [
    row(1), row(2), row(3, { printing: 'Holofoil' }), row(4, { location_id: 7, compartment_id: 70 }), row(5),
  ];
  const groups = groupCopies(copies);
  assert.deepEqual(groups.map(g => [g.count, g.ids]), [[3, [1, 2, 5]], [1, [3]], [1, [4]]]);
  assert.equal(groups[1].sample.printing, 'Holofoil');
  assert.deepEqual(mixedFields(copies, ['printing', 'condition', 'language']), ['printing']);
});

test('spares: the copies past a playset, keeping the best', () => {
  const rows = [
    row(1, { condition: 'Damaged', game: 'mtg', added_at: '2024-01-01' }),
    row(2, { game: 'mtg', added_at: '2024-01-02' }),
    row(3, { game: 'mtg', added_at: '2024-01-03', location_id: 4 }),
    row(4, { game: 'mtg', added_at: '2024-01-04' }),
    row(5, { game: 'mtg', added_at: '2024-01-05', grader: 'PSA', grade: 10 }),
    row(6, { game: 'mtg', card_id: 'mtg-b' }),
  ];
  const spares = spareCopyIds(rows, () => 3);
  assert.deepEqual([...spares].sort(), [1, 4], 'the slab, the filed copy and the oldest NM stay; the damaged and newest NM go');
  assert.equal(spareCopyIds(rows, () => 10).size, 0);
});

test('the shared page orders by quantity once the copies are added up', () => {
  const row = (entry_id, card_id, printing = 'Normal') => ({ entry_id, card_id, printing, quantity: 1 });
  const rows = [row(1, 'pika'), row(2, 'mew'), row(3, 'mew', 'Holofoil'), row(4, 'mew')];
  const tiles = (options) => mergeAlike(rows, options).map(t => [t.card_id, t.quantity]);
  assert.deepEqual(tiles({}), [['pika', 1], ['mew', 3]]);
  assert.deepEqual(tiles({ mostFirst: true }), [['mew', 3], ['pika', 1]]);
  assert.deepEqual(tiles({ byPrinting: true, mostFirst: true }), [['mew', 2], ['pika', 1], ['mew', 1]]);
  assert.equal(rows[1].quantity, 1, 'the rows themselves are left alone');
});
