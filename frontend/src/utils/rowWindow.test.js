import test from 'node:test';
import assert from 'node:assert/strict';
import { rowOffsets, rowPieces, visibleRows } from './rowWindow.js';

test('rows of different heights start where the ones above end', () => {
  const heights = [100, 0, 140];
  assert.deepEqual(rowOffsets(3, row => heights[row], 120), [0, 100, 220, 360]);
  assert.deepEqual(rowOffsets(0, () => 0, 120), [0]);
});

test('only the rows near the viewport are drawn', () => {
  const offsets = rowOffsets(1000, row => (row % 2 ? 150 : 100), 0);
  assert.deepEqual(visibleRows(offsets, 0, 400, 3), { first: 0, end: 7 });
  assert.deepEqual(visibleRows(offsets, offsets[500] + 10, 200, 2), { first: 498, end: 504 });
  assert.deepEqual(visibleRows(offsets, 1e9, 400, 3), { first: 996, end: 1000 });
  assert.deepEqual(visibleRows([0], 0, 400), { first: 0, end: 0 });
});

const offsets = rowOffsets(100, () => 10, 0);
const height = pieces => pieces.reduce((sum, p) => sum + (p.row == null ? p.space : 10), 0);
const drawn = pieces => pieces.filter(p => p.row != null).map(p => p.row);

test('the space around the drawn rows keeps the list its full height', () => {
  const pieces = rowPieces(offsets, { first: 20, end: 23 });
  assert.deepEqual(drawn(pieces), [20, 21, 22]);
  assert.equal(height(pieces), 1000);
});

test('the row with keyboard focus stays drawn when scrolled away, with its neighbours', () => {
  const above = rowPieces(offsets, { first: 60, end: 62 }, 5);
  assert.deepEqual(drawn(above), [4, 5, 6, 60, 61]);
  assert.equal(height(above), 1000);
  const below = rowPieces(offsets, { first: 0, end: 2 }, 99);
  assert.deepEqual(drawn(below), [0, 1, 98, 99]);
  assert.equal(height(below), 1000);
  assert.deepEqual(drawn(rowPieces(offsets, { first: 0, end: 3 }, 1)), [0, 1, 2]);
});
