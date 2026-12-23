import test from 'node:test';
import assert from 'node:assert/strict';
import { pickedBatches } from './pickedCards.js';

test('picked cards go in by finish, condition and language, so many at a time', () => {
  const copy = (id, printing = 'Normal', language = 'English') => ({ card_id: id, condition: 'Near Mint', printing, language });
  assert.deepEqual(pickedBatches([]), []);
  assert.deepEqual(pickedBatches([copy('a'), copy('b', 'Holofoil'), copy('c'), copy('d'), copy('e', 'Normal', 'Japanese')], 2), [
    { condition: 'Near Mint', printing: 'Normal', language: 'English', card_ids: ['a', 'c'] },
    { condition: 'Near Mint', printing: 'Normal', language: 'English', card_ids: ['d'] },
    { condition: 'Near Mint', printing: 'Holofoil', language: 'English', card_ids: ['b'] },
    { condition: 'Near Mint', printing: 'Normal', language: 'Japanese', card_ids: ['e'] },
  ]);
});
