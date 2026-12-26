import test from 'node:test';
import assert from 'node:assert/strict';
import { byteSize, count, megabytes } from './byteSize.js';

test('sizes and counts follow the app language, not the browser', () => {
  const plain = (text) => text.replace(/\s/g, ' ');
  assert.equal(plain(megabytes(9.6 * 1024 * 1024, 1, 'en')), '9.6 MB');
  assert.equal(plain(megabytes(9.6 * 1024 * 1024, 1, 'de')), '9,6 MB');
  assert.match(byteSize(2048, 'en'), /^2\skB$/);
  assert.equal(count(12345, 'de'), '12.345');
});
