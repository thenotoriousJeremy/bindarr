import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP, changesOf, formOf, pickCopies, reachOf, reaches, sameCard } from './copyForm.js';

const copy = (entry_id, extra) => ({ entry_id, condition: 'Near Mint', printing: 'Holofoil', language: 'English', location_id: 3, purchase_price: 4, ...extra });

test('only what was changed is sent, as the server takes it', () => {
  const form = formOf([copy(1)]);
  assert.deepEqual(changesOf({}, form), {});
  assert.deepEqual(changesOf({ condition: 'Near Mint', purchase_price: '4' }, form), {}, 'changed and put back');
  assert.deepEqual(
    changesOf({ condition: 'Damaged', purchase_price: '', market_value: '61', location_id: '', signed: true, notes: 'Hi' }, form),
    { condition: 'Damaged', signed: true, purchase_price: null, market_value: 61, location_id: null, notes: { mode: 'replace', text: 'Hi' } },
  );
});

test('a slab takes its grade and certificate along, and an ungraded one drops them', () => {
  assert.deepEqual(changesOf({ grader: 'PSA', grade: '10', cert_number: ' 90000001 ' }, formOf([copy(1)])), { grader: 'PSA', grade: 10, cert_number: '90000001' });
  assert.deepEqual(changesOf({ grader: 'Raw' }, formOf([copy(1, { grader: 'PSA', grade: 9, cert_number: '9' })])), { grader: 'Raw', grade: null });
});

test('copies that differ start on "Mixed", which leaves each its own', () => {
  const form = formOf([copy(1), copy(2, { condition: 'Damaged', location_id: null, purchase_price: null, signed: 1 })]);
  assert.deepEqual([...form.mixed].sort(), ['condition', 'location_id', 'purchase_price', 'signed']);
  assert.deepEqual([form.values.condition, form.values.location_id, form.values.signed], ['', KEEP, null]);
  assert.deepEqual(changesOf({ condition: '', location_id: KEEP, purchase_price: '' }, form), {});
  assert.deepEqual(changesOf({ location_id: '', signed: false }, form), { signed: false, location_id: null });
});

test('a copy that became another card leaves the others', () => {
  const [a, b] = [copy(1, { card_id: 'x' }), copy(2, { card_id: 'y' })];
  assert.deepEqual(sameCard([a, b], 'x'), [a]);
  assert.deepEqual(sameCard([b], 'x'), [b], 'every one of them did');
});

test('which copies are meant', () => {
  assert.deepEqual(reaches(1, 1), []);
  assert.deepEqual(reaches(1, 2), ['one', 'all']);
  assert.deepEqual(reaches(2, 2), ['one', 'all']);
  assert.deepEqual(reaches(3, 5), ['one', 'some', 'these', 'all']);
  assert.deepEqual(reachOf({ how: 'one' }, [1], [1, 2]), { ids: [1], count: null });
  assert.deepEqual(reachOf({ how: 'one' }, [1, 2], [1, 2]), { ids: [1, 2], count: 1 });
  assert.deepEqual(reachOf({ how: 'some', n: 9 }, [1, 2, 3], [1, 2, 3]), { ids: [1, 2, 3], count: null });
  assert.deepEqual(reachOf({ how: 'all' }, [1], [1, 2]), { ids: [1, 2], count: null });
  assert.deepEqual(pickCopies([copy(1), copy(2), copy(3, { location_id: null })], 2).map(c => c.entry_id), [3, 2], 'one that is not put away, then the newest');
});
