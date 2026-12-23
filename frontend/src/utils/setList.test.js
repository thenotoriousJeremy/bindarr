import test from 'node:test';
import assert from 'node:assert/strict';
import { codeOf, matchSets } from './setList.js';

const sets = [
  { id: 'base1', name: 'Base Set', release_date: '1999/01/09' },
  { id: 'sv01', name: 'Scarlet & Violet', ptcgo_code: 'SVI', release_date: '2023-03-31' },
  { id: 'sv03.5', name: '151', ptcgo_code: 'MEW', release_date: '2023-09-22' },
  { id: 'sv10', name: 'Destined Rivals', ptcgo_code: 'DRI', release_date: '2025-05-30' },
];
const mine = [{ set_id: 'sv03.5', set_name: '151', lang: 'en', owned: 123 }, { set_id: 'base1', set_name: 'Base Set', lang: 'en', owned: 2 }];
const ids = (list) => list.map(s => s.id);

test('nothing typed: the sets one has cards of, then the rest, newest first', () => {
  const { own, rest } = matchSets('', { mine, sets });
  assert.deepEqual(ids(own), ['sv03.5', 'base1']);
  assert.deepEqual(ids(rest), ['sv10', 'sv01'], 'none of them twice');
  assert.deepEqual(rest[0], { id: 'sv10', code: 'SV10', name: 'Destined Rivals', other: 'DRI', year: '2025' });
  assert.deepEqual(matchSets('', {}), { own: [], rest: [] });
});

test('by name, by code, or by the code printed on the cards', () => {
  assert.deepEqual(ids(matchSets('scarlet violet', { sets }).rest), ['sv01'], 'signs do not matter');
  assert.deepEqual(ids(matchSets('mew', { sets }).rest), ['sv03.5']);
  assert.deepEqual(ids(matchSets('SV', { sets }).rest), ['sv10', 'sv03.5', 'sv01']);
  assert.deepEqual(matchSets('zzz', { mine, sets }), { own: [], rest: [] });
});

test('what is exactly that comes first', () => {
  const promos = [{ id: 'sv1', name: 'First' }, { id: 'sv10', name: 'Tenth' }, { id: 'sv11', name: 'Eleventh' }];
  assert.deepEqual(ids(matchSets('sv1', { sets: promos }).rest), ['sv1', 'sv11', 'sv10']);
});

test("Magic's sets carry the game in one list and not in the other", () => {
  const { own, rest } = matchSets('', { mine: [{ set_id: 'fdn', set_name: 'Foundations', owned: 3 }], sets: [{ id: 'mtg-fdn', name: 'Foundations' }, { id: 'mtg-dsk', name: 'Duskmourn' }] });
  assert.deepEqual(ids(own), ['fdn']);
  assert.deepEqual(ids(rest), ['mtg-dsk']);
  assert.equal(codeOf('mtg-fdn'), 'FDN');
  assert.equal(codeOf('yugioh-lob'), 'LOB');
});

test('a long list is cut, the newest kept', () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, name: `Set ${i}` }));
  const { rest } = matchSets('', { sets: many });
  assert.equal(rest.length, 60);
  assert.equal(rest[0].id, 's199');
});
