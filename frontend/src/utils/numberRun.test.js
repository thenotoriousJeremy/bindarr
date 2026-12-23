import test from 'node:test';
import assert from 'node:assert/strict';
import { amountsOf, cardsOf, copiesOf, gapsFilled, numberIndex, readNumber, splitRun, withChanged, withCopies, withMore, withoutCopy } from './numberRun.js';

const set = (...numbers) => numberIndex(numbers.map((number, i) => ({ id: `c${i}-${number}`, number })));
const found = (index, number) => cardsOf(index, number).map(c => c.number);

test('a line is cut into its numbers', () => {
  assert.deepEqual(splitRun('151 131r 146h'), ['151', '131r', '146h']);
  assert.deepEqual(splitRun(' 151, 131r;146h,'), ['151', '131r', '146h']);
  assert.deepEqual(splitRun(''), []);
  assert.deepEqual(splitRun(null), []);
});

test('what belongs to a number may stand apart from it', () => {
  assert.deepEqual(splitRun('133 x3'), ['133x3']);
  assert.deepEqual(splitRun('133 x 3 25'), ['133x3', '25']);
  assert.deepEqual(splitRun('3 x 133'), ['3x133']);
  assert.deepEqual(splitRun('3x 133 25'), ['3x133', '25']);
  assert.deepEqual(splitRun('131 r 25'), ['131r', '25']);
  assert.deepEqual(splitRun('131 r x3'), ['131rx3']);
  assert.deepEqual(splitRun('131 x3 r'), ['131rx3'], 'the letter after the count');
  assert.deepEqual(splitRun('131x3r'), ['131rx3']);
  assert.deepEqual(splitRun('3x131r'), ['3x131r'], 'the count first: the letter is already on the number');
  assert.deepEqual(splitRun('TG 05 25'), ['TG05', '25']);
  assert.deepEqual(splitRun('2 x TG05'), ['2xTG05']);
  assert.deepEqual(splitRun('XY01 12a'), ['XY01', '12a'], 'an x or a letter in the number stays');
  assert.deepEqual(splitRun('12 a'), ['12', 'a'], 'a is no finish');
});

test('full-width digits and commas, as a Japanese keyboard types them', () => {
  assert.deepEqual(splitRun('１３３　２５、７'), ['133', '25', '7']);
  assert.deepEqual(splitRun('133×3'), ['133x3']);
});

test('numbers are found as they are printed, or without the padding', () => {
  const s = set('001', '025', '133', 'TG05', '207');
  assert.deepEqual(found(s, '1'), ['001']);
  assert.deepEqual(found(s, '025'), ['025']);
  assert.deepEqual(found(s, '25/207'), ['025']);
  assert.deepEqual(found(s, 'tg5'), ['TG05']);
  assert.deepEqual(found(s, '5'), [], 'never the TG05 for a plain 5');
  assert.deepEqual(found(s, '208'), []);
  assert.deepEqual(found(s, ''), []);
});

test('the set code in a number, and letters every card has, can be left out', () => {
  const lob = set('LOB-EN001', 'LOB-EN002', 'LOB-EN126');
  assert.deepEqual(found(lob, '1'), ['LOB-EN001']);
  assert.deepEqual(found(lob, 'EN002'), ['LOB-EN002']);
  assert.deepEqual(found(lob, 'LOB-EN126'), ['LOB-EN126']);
  assert.deepEqual(found(set('OP01-001', 'OP01-120'), '120'), ['OP01-120']);
  assert.deepEqual(found(set('SWSH001', 'SWSH050', 'SWSH262'), '50'), ['SWSH050']);
});

test('two cards of one number are both offered', () => {
  assert.deepEqual(found(set('OP01-001', 'OP01-001', 'OP01-002'), '1'), ['OP01-001', 'OP01-001']);
  assert.deepEqual(found(set('12a', '12b', '13'), '12'), ['12a', '12b'], 'nothing is numbered plain 12');
  assert.deepEqual(found(set('12', '12a'), '12'), ['12'], 'something is');
  assert.deepEqual(found(set('12a', '12b'), '12b'), ['12b']);
});

const said = (r) => ({ ...r, cards: r.cards?.map(c => c.number) });

test('a number is read against the set', () => {
  const s = set('133', '143', '207');
  assert.deepEqual(said(readNumber(s, '133', 'pokemon')), { typed: '133', number: '133', printing: null, quantity: 1, cards: ['133'] });
  assert.deepEqual(said(readNumber(s, '143rx2', 'pokemon')), { typed: '143r', number: '143', printing: 'Reverse Holofoil', quantity: 2, cards: ['143'] });
});

test('what is wrong with a number', () => {
  const s = set('133', '143', '207');
  assert.deepEqual(said(readNumber(s, '214', 'pokemon')), { typed: '214', number: '214', problem: 'none', last: '207', cards: undefined });
  assert.deepEqual(said(readNumber(s, '134', 'pokemon')), { typed: '134', number: '134', problem: 'none', cards: undefined }, 'a gap: nothing about the end');
  assert.deepEqual(said(readNumber(s, 'abc', 'pokemon')), { typed: 'abc', number: 'abc', problem: 'none', cards: undefined });
  assert.deepEqual(said(readNumber(s, '133x0', 'pokemon')), { typed: '133', number: '133', problem: 'quantity', cards: undefined });
  assert.deepEqual(said(readNumber(s, '133r', 'mtg')), { typed: '133r', number: '133', problem: 'finish', suffix: 'r', cards: undefined }, 'Magic has no reverse holo');
  assert.equal(readNumber(set(), '1', 'pokemon').problem, 'none');
  assert.equal(readNumber(set('LOB-EN001', 'LOB-EN126'), '130', 'yugioh').last, 'LOB-EN126');
});

test('a letter that is part of the number is no finish', () => {
  const promos = set('123', '123p', '200f');
  assert.deepEqual(said(readNumber(promos, '123p', 'mtg')), { typed: '123p', number: '123p', printing: null, quantity: 1, cards: ['123p'] }, 'Magic has no promo finish');
  assert.deepEqual(said(readNumber(promos, '123f', 'mtg')), { typed: '123f', number: '123', printing: 'Holofoil', quantity: 1, cards: ['123'] });
  assert.deepEqual(said(readNumber(promos, '200f', 'mtg')), { typed: '200f', number: '200f', printing: null, quantity: 1, cards: ['200f'] }, 'there is no plain 200');
});

const NM = { printing: 'Normal', condition: 'Near Mint', language: 'English' };
const eevee = { id: 'e', number: '133' };
const mew = { id: 'm', number: '151' };

test('the same card again goes on its line, which becomes the first', () => {
  let rows = withCopies([], { typed: '133', card: eevee, copy: NM, ids: [1, 2] });
  rows = withCopies(rows, { typed: '151', card: mew, copy: NM, ids: [3] });
  rows = withCopies(rows, { typed: '133', card: eevee, copy: NM, ids: [4] });
  assert.deepEqual(rows.map(r => [r.typed, r.ids]), [['133', [1, 2, 4]], ['151', [3]]]);
  rows = withCopies(rows, { typed: '133r', card: eevee, copy: { ...NM, printing: 'Reverse Holofoil' }, ids: [5] });
  assert.equal(rows.length, 3, 'another finish is another line');
  assert.equal(copiesOf(rows), 5);
  rows = withMore(rows, rows[1].key, [6]);
  assert.deepEqual(rows[1].ids, [1, 2, 4, 6], '+ leaves the line where it is');
  rows = withoutCopy(rows, rows[2].key, 3);
  assert.deepEqual(rows.map(r => r.typed), ['133r', '133'], 'the last copy takes its line along');
});

test('a line whose copies were changed is read again', () => {
  const rows = withCopies(withCopies([], { typed: '133', card: eevee, copy: NM, ids: [1, 2, 3] }), { typed: '151', card: mew, copy: NM, ids: [4] });
  const now = (id, condition) => ({ entry_id: id, printing: 'Normal', condition, language: 'English' });
  const after = withChanged(rows, rows[1].key, [now(1, 'Near Mint'), now(3, 'Lightly Played')]);
  assert.deepEqual(after.map(r => [r.typed, r.copy.condition, r.ids]), [['151', 'Near Mint', [4]], ['133', 'Near Mint', [1]], ['133', 'Lightly Played', [3]]]);
  assert.deepEqual(withChanged(rows, rows[1].key, []).map(r => r.typed), ['151'], 'all of them deleted');
});

test('every slab is a line of its own, and stays one when its copy is changed', () => {
  const PSA = { ...NM, grader: 'PSA', grade: 9, cert_number: '100' };
  let rows = withCopies([], { card: mew, copy: PSA, ids: [1] });
  rows = withCopies(rows, { card: mew, copy: { ...PSA, cert_number: '200' }, ids: [2] });
  rows = withCopies(rows, { card: mew, copy: NM, ids: [3] });
  assert.deepEqual(rows.map(r => r.ids), [[3], [2], [1]], 'the same card in the same grade, twice');
  const now = { entry_id: 1, printing: 'Normal', condition: 'Near Mint', language: 'English', grader: 'PSA', grade: 10, cert_number: '101' };
  const after = withChanged(rows, rows[2].key, [now]);
  assert.deepEqual(after.map(r => r.ids), [[3], [2], [1]]);
  assert.deepEqual([after[2].copy.grade, after[2].copy.cert_number, after[2].key], [10, '101', rows[2].key]);
  const cracked = withChanged(rows, rows[2].key, [{ ...now, grader: 'Raw', grade: null, cert_number: null }]);
  assert.deepEqual(cracked.map(r => r.ids).flat().sort(), [1, 2, 3], 'taken out of its case it goes with the others');
});

test('what the run is worth, and the gaps it filled', () => {
  const rows = [...withCopies([], { typed: '151', card: mew, copy: NM, ids: [3] }), ...withCopies([], { typed: '133', card: eevee, copy: NM, ids: [1, 2] })];
  const values = new Map([[1, { amount: 0.5, currency: 'USD' }], [3, { amount: 4, currency: 'EUR' }]]);
  assert.deepEqual(amountsOf(rows, values), [{ amount: 4, currency: 'EUR' }, { amount: 0.5, currency: 'USD' }]);
  assert.deepEqual(gapsFilled(rows, new Set(['e', 'm', 'x'])).map(c => c.id), ['e', 'm'], 'in the order of the set');
  assert.deepEqual(gapsFilled(rows, new Set()), []);
});
