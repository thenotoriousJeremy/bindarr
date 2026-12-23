// Run with: node --test src/utils/scanSession.test.js
//
// What the scanner adds by itself, what it asks about, and that no question is asked twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { START, answered, failedAdd, lookedUp, sureScan, swapped, unsureScan } from './scanSession.js';

const card = (id) => ({ id, name: id });
const copy = { printing: null, condition: 'Near Mint', language: 'English' };
const which = (...ids) => ({ cards: ids.map(card), game: 'mtg', lang: 'en' });
const kinds = (s) => s.questions.map(q => `${q.kind} ${(q.card || q.cards[0]).id} x${q.times}`);

test('one card after another is added, also one that was there before', () => {
  let s = START;
  for (const id of ['a', 'b', 'a']) {
    const [next, asked] = sureScan(s, card(id), copy);
    assert.equal(asked, null);
    s = next;
  }
  assert.deepEqual(s.questions, []);
});

test('the same card twice in a row is asked about once, and counted', () => {
  let [s] = sureScan(START, card('a'), copy);
  let asked;
  [s, asked] = sureScan(s, card('a'), copy);
  assert.deepEqual(kinds(s), ['again a x1']);
  let same;
  [s, same] = sureScan(s, card('a'), copy);
  assert.equal(same, asked);
  assert.deepEqual(kinds(s), ['again a x2']);

  // "It was the same card": nothing is added, and a third of it is asked about again.
  let more;
  [s, more] = answered(s, asked, null);
  assert.equal(more, null);
  assert.deepEqual(s.questions, []);
  [s] = sureScan(s, card('a'), copy);
  assert.deepEqual(kinds(s), ['again a x1']);
});

test('an unsure scan asks which card it is, and the same one again counts up', () => {
  let [s, id] = unsureScan(START, which('a1', 'a2'));
  assert.deepEqual(kinds(s), ['which a1 x1']);
  let again;
  [s, again] = unsureScan(s, which('a1', 'a2'));
  assert.equal(again, id);
  assert.deepEqual(kinds(s), ['which a1 x2']);

  // Another card in between: the next like the first is a question of its own.
  [s] = sureScan(s, card('b'), copy);
  [s] = unsureScan(s, which('a1', 'a2'));
  assert.deepEqual(kinds(s), ['which a1 x1', 'which a1 x2']);
});

test('one answer adds one copy, and the other scans are asked about', () => {
  let [s, id] = unsureScan(START, which('a1', 'a2'));
  [s] = unsureScan(s, which('a1', 'a2'));
  [s] = unsureScan(s, which('a1', 'a2'));
  let more;
  [s, more] = answered(s, id, card('a2'), copy);
  assert.deepEqual(kinds(s), ['again a2 x2']);
  assert.equal(s.questions[0].id, more);
  assert.equal(s.questions[0].copy, copy);
  // The card chosen is the last one scanned, so another of it is asked about too.
  [s] = sureScan(s, card('a2'), copy);
  assert.deepEqual(kinds(s), ['again a2 x3']);
});

test('none of them is an answer as well', () => {
  let [s, id] = unsureScan(START, which('a1', 'a2'));
  [s] = answered(s, id, null);
  assert.deepEqual(s, { questions: [], last: null, next: 2 });
  assert.deepEqual(answered(s, 99, card('a'), copy), [s, null]);
});

test('an older question answered does not change what was scanned last', () => {
  let [s, id] = unsureScan(START, which('a1', 'a2'));
  [s] = sureScan(s, card('b'), copy);
  [s] = answered(s, id, card('a2'), copy);
  const [, asked] = sureScan(s, card('b'), copy);
  assert.ok(asked);
});

test('a card that could not be added stays in the list, and is no repeat when scanned again', () => {
  let [s] = sureScan(START, card('a'), copy);
  s = failedAdd(s, { card: card('a'), copy, text: 'No answer', times: 1 });
  assert.deepEqual(kinds(s), ['failed a x1']);
  let asked;
  [s, asked] = sureScan(s, card('a'), copy);
  assert.equal(asked, null);
  [s] = answered(s, s.questions[0].id, card('a'), copy);
  assert.deepEqual(s.questions, []);
});

test('the right card in place of the wrong one is the one scanned last', () => {
  let [s] = sureScan(START, card('a'), copy);
  s = swapped(s, card('a'), card('b'));
  assert.ok(sureScan(s, card('b'), copy)[1]);
  assert.equal(sureScan(s, card('a'), copy)[1], null);
  assert.equal(swapped(s, card('x'), card('y')), s);
});

test('a scan of the card that was just looked up by hand asks whether it is another', () => {
  const s = lookedUp(START, card('a'));
  assert.ok(sureScan(s, card('a'), copy)[1]);
  assert.equal(sureScan(s, card('b'), copy)[1], null);
});
