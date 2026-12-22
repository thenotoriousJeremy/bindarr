import test from 'node:test';
import assert from 'node:assert';
import { fitText, keyStep, labelIndexes, linear, nearestIndex, niceTicks, ringPath, sliceAt, slices } from '../components/charts/chartMath.js';

test('ticks are round, cover the values and sit near them rather than at zero', () => {
  const ticks = niceTicks(9_800_000.5, 9_999_999.99);
  assert.ok(ticks[0] <= 9_800_000.5 && ticks[0] > 9_000_000, String(ticks[0]));
  assert.ok(ticks.at(-1) >= 9_999_999.99);
  assert.deepStrictEqual(niceTicks(0, 1800), [0, 500, 1000, 1500, 2000]);
});

test('a flat line has room around it, and counts step in whole numbers', () => {
  const flat = niceTicks(100, 100);
  assert.ok(flat[0] < 100 && flat.at(-1) > 100);
  assert.ok(niceTicks(0, 0)[0] === 0);
  assert.deepStrictEqual(niceTicks(0, 2, 5, { whole: true }), [0, 1, 2]);
});

test('scales and nearest point', () => {
  assert.strictEqual(linear(0, 10, 100, 0)(5), 50);
  assert.strictEqual(nearestIndex([0, 10, 20], 14), 1);
  assert.strictEqual(nearestIndex([0, 10, 20], 99), 2);
});

test('labels spread out, the last always shown', () => {
  assert.deepStrictEqual(labelIndexes(31, 300, 60), [2, 9, 16, 23, 30]);
  assert.deepStrictEqual(labelIndexes(2, 30, 60), [1]);
});

test('long names are cut to fit', () => {
  assert.strictEqual(fitText('Base', 200), 'Base');
  assert.match(fitText('Expedition Base Set', 60), /…$/);
});

test('arrow, Home and End step between values and stop at the ends', () => {
  assert.strictEqual(keyStep('ArrowRight', null, 3), 0);
  assert.strictEqual(keyStep('ArrowLeft', null, 3), 2);
  assert.strictEqual(keyStep('ArrowDown', 1, 3), 2);
  assert.strictEqual(keyStep('ArrowRight', 2, 3), 2);
  assert.strictEqual(keyStep('Home', 2, 3), 0);
  assert.strictEqual(keyStep('End', 0, 3), 2);
  assert.strictEqual(keyStep('Enter', 1, 3), null);
  assert.strictEqual(keyStep('ArrowRight', null, 0), null);
});

test('a donut: slices, the one under a finger, and a full ring', () => {
  const angles = slices([1, 3]);
  assert.strictEqual(angles[1].end, Math.PI * 2);
  // 12 o'clock is the start of the first slice; 6 o'clock is in the second.
  assert.strictEqual(sliceAt(angles, 101, 40, 100, 100, 40, 70), 0);
  assert.strictEqual(sliceAt(angles, 100, 160, 100, 100, 40, 70), 1);
  assert.strictEqual(sliceAt(angles, 100, 100, 100, 100, 40, 70), null);
  assert.strictEqual(ringPath(0, 0, 4, 8, 0, Math.PI * 2).match(/M/g).length, 2);
});
