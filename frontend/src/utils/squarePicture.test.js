import test from 'node:test';
import assert from 'node:assert/strict';
import { bestFit, middleSquare } from './squarePicture.js';

test('a profile picture is the middle of the photo', () => {
  assert.deepEqual(middleSquare(400, 300), { x: 50, y: 0, side: 300 });
  assert.deepEqual(middleSquare(300, 500), { x: 0, y: 100, side: 300 });
});

test('it is as good as fits, and none when nothing does', () => {
  const encode = quality => 'x'.repeat(Math.round(quality * 100));
  assert.equal(bestFit(encode, 100).length, 90);
  assert.equal(bestFit(encode, 60).length, 55);
  assert.equal(bestFit(encode, 10), null);
});
