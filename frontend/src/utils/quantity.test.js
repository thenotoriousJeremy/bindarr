import test from 'node:test';
import assert from 'node:assert/strict';
import { quantityFrom } from './quantity.js';

test('a typed count: retyping 5 over 1 gives 5, and only the result is held in range', () => {
  // Backspace leaves the box empty, which is 1 to whoever saves then, and 5 is 5.
  assert.equal(quantityFrom('', 20), 1);
  assert.equal(quantityFrom('5', 20), 5);
  assert.equal(quantityFrom('25', 20), 20);
  assert.equal(quantityFrom('0', 20), 1);
  assert.equal(quantityFrom('2.7', 20), 2);
  assert.equal(quantityFrom('abc', undefined), 1);
});
