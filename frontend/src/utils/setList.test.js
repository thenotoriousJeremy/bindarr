import test from 'node:test';
import assert from 'node:assert/strict';
import { codeOf, collecting, emptySetsKey, matchSets, picturesOf, setsShown } from './setList.js';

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

test('the Sets page: all of them with what is owned, and the user\'s own the list lacks', () => {
  const started = [
    { setId: 'sv10', setName: 'Destined Rivals', lang: 'en', ownedUnique: 10, totalCards: 10, percent: 100, pictures: [] },
    { setId: 'sv03.5', setName: '151', lang: 'en', ownedUnique: 123, totalCards: 207, percent: 59.4, pictures: ['a.png'] },
    { setId: 'sv2a', setName: 'ポケモンカード151', lang: 'ja', ownedUnique: 2, totalCards: 210, percent: 1, pictures: [] },
  ];
  assert.deepEqual(ids(collecting(started, sets)), ['sv03.5', 'sv2a'], 'not the complete one');
  assert.equal(collecting(started, sets)[0].year, '2023');
  const url = 'https://assets.tcgdex.net/univ/base/base1/symbol';
  assert.deepEqual(setsShown({ sets: [{ ...sets[0], symbol_url: url }] })[0].symbols, [`${url}.webp`], 'TCGdex wants a file type');
  assert.deepEqual(setsShown({ sets: [{ ...sets[0], symbol_url: url, logo_url: 'logo.png', card_url: 'card.png' }] })[0].symbols, [`${url}.webp`, 'logo.png', 'card.png'], 'what to try next');
  const mew = setsShown({ sets: [{ ...sets[0], card_url: 'mew.webp', card_spare_url: 'mew.jpg' }] })[0];
  assert.deepEqual([mew.symbols, mew.cards], [['mew.webp', 'mew.jpg'], ['mew.webp', 'mew.jpg']], 'the same card, from the other source');
  const page = (rest) => ids(setsShown({ mine: started, sets, ...rest }));
  assert.deepEqual(page({}), ['sv10', 'sv03.5', 'sv01', 'base1', 'sv2a'], 'newest first, the undated last');
  assert.deepEqual(page({ sort: 'oldest' }), ['base1', 'sv01', 'sv03.5', 'sv10', 'sv2a']);
  assert.deepEqual(page({ sort: 'percent' }).slice(0, 3), ['sv10', 'sv03.5', 'sv2a']);
  assert.deepEqual(page({ startedOnly: true }), ['sv10', 'sv03.5', 'sv2a']);
  assert.deepEqual(page({ typed: 'mew' }), ['sv03.5'], 'by the code printed on the cards');
});

test('an empty list says whether nothing matches or the game has no sets at all', () => {
  assert.equal(emptySetsKey({ sets, typed: 'zzz' }), 'sets.noSetMatches');
  assert.equal(emptySetsKey({ mine, typed: 'zzz' }), 'sets.noSetMatches');
  assert.equal(emptySetsKey({}), 'sets.noList');
  assert.equal(emptySetsKey({ typed: 'zzz' }), 'sets.noList', 'whatever was typed');
  assert.equal(emptySetsKey({ sets, startedOnly: true }), 'sets.noOwnedSets');
});

test('a set\'s pictures: its images, then art added here for cards with none', () => {
  const set = { pictures: ['a.png'], artless: ['custom-1', 'custom-2', 'custom-3'] };
  assert.deepEqual(picturesOf(set, new Set(['custom-2', 'custom-3'])), ['a.png', '/api/card-art/custom-2.png', '/api/card-art/custom-3.png']);
  assert.deepEqual(picturesOf(set, new Set()), ['a.png'], 'only cards that have art');
  assert.deepEqual(picturesOf({ pictures: [] }, null), []);
});
