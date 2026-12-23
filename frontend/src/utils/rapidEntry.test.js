import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRapidEntry, rapidSuffixHints, RAPID_SUFFIXES, SUFFIX_NAMES } from './rapidEntry.js';
import { getPrintings } from './cardOptions.js';

const read = (line, game = 'pokemon') => parseRapidEntry(line, game);

test('a plain number leaves the finish and the count to the bar', () => {
  assert.deepEqual(read('123'), { number: '123', printing: null, quantity: null });
  assert.deepEqual(read('  45  '), { number: '45', printing: null, quantity: null });
  assert.deepEqual(read(''), { error: 'empty' });
  assert.deepEqual(read('   '), { error: 'empty' });
  assert.deepEqual(read(null), { error: 'empty' });
});

test('a letter after the number names its finish', () => {
  assert.deepEqual(read('123r'), { number: '123', printing: 'Reverse Holofoil', literal: '123r', quantity: null });
  assert.deepEqual(read('123h'), { number: '123', printing: 'Holofoil', literal: '123h', quantity: null });
  assert.deepEqual(read('123p'), { number: '123', printing: 'Promo', literal: '123p', quantity: null });
  assert.deepEqual(read('123R'), { number: '123', printing: 'Reverse Holofoil', literal: '123R', quantity: null }, 'either case');
  assert.deepEqual(read('123 r'), { number: '123', printing: 'Reverse Holofoil', literal: '123r', quantity: null });
  assert.deepEqual(read('123f', 'mtg'), { number: '123', printing: 'Holofoil', literal: '123f', quantity: null }, "Magic's foil is stored as Holofoil");
  assert.deepEqual(read('123e', 'mtg'), { number: '123', printing: 'Etched', literal: '123e', quantity: null });
  assert.deepEqual(read('7f', 'lorcana'), { number: '7', printing: 'Holofoil', literal: '7f', quantity: null });
  assert.deepEqual(read('123f'), { number: '123', printing: 'Holofoil', literal: '123f', quantity: null }, 'f is the foil on Pokémon too');
});

test('a letter that is part of the collector number stays in it', () => {
  assert.deepEqual(read('TG05'), { number: 'TG05', printing: null, quantity: null }, 'case kept');
  assert.deepEqual(read('SWSH001'), { number: 'SWSH001', printing: null, quantity: null });
  assert.deepEqual(read('12a', 'mtg'), { number: '12a', printing: null, quantity: null }, 'a is no finish');
  assert.deepEqual(read('XY01'), { number: 'XY01', printing: null, quantity: null }, 'an x that is part of the number is no count');
  assert.deepEqual(read('EX10', 'digimon'), { number: 'EX10', printing: null, quantity: null });
  assert.deepEqual(read('TG05h'), { number: 'TG05', printing: 'Holofoil', literal: 'TG05h', quantity: null });
});

test('a finish the game does not have is refused, keeping what was typed', () => {
  assert.deepEqual(read('123r', 'mtg'), { error: 'finish', number: '123', printing: 'Reverse Holofoil', suffix: 'r', literal: '123r', quantity: null });
  assert.deepEqual(read('123e'), { error: 'finish', number: '123', printing: 'Etched', suffix: 'e', literal: '123e', quantity: null });
  assert.equal(read('123p', 'mtg').error, 'finish', 'Magic has no promo finish');
  assert.equal(read('123p', 'mtg').literal, '123p', "kept whole: Magic's promo-pack cards are numbered 123p");
  assert.equal(read('5f', 'yugioh').error, 'finish', 'Yu-Gi-Oh! prints by edition, not foil');
  assert.equal(read('3x123r', 'mtg').quantity, 3, 'the count survives the refusal');
});

test('x and a count, on either side', () => {
  assert.deepEqual(read('123x3'), { number: '123', printing: null, quantity: 3 });
  assert.deepEqual(read('3x123'), { number: '123', printing: null, quantity: 3 });
  assert.deepEqual(read('123 x 3'), { number: '123', printing: null, quantity: 3 });
  assert.deepEqual(read('3X123'), { number: '123', printing: null, quantity: 3 });
  assert.deepEqual(read('3×123'), { number: '123', printing: null, quantity: 3 });
  assert.deepEqual(read('3*123'), { number: '123', printing: null, quantity: 3 });
  assert.deepEqual(read('123rx2'), { number: '123', printing: 'Reverse Holofoil', literal: '123r', quantity: 2 });
  assert.deepEqual(read('123r x2'), { number: '123', printing: 'Reverse Holofoil', literal: '123r', quantity: 2 });
  assert.deepEqual(read('2x123r'), { number: '123', printing: 'Reverse Holofoil', literal: '123r', quantity: 2 });
  assert.deepEqual(read('4xTG05'), { number: 'TG05', printing: null, quantity: 4 });
  assert.deepEqual(read('TG05x4'), { number: 'TG05', printing: null, quantity: 4 });
});

test('with plain numbers on both sides of the x, the smaller is the count', () => {
  assert.deepEqual(read('3x12'), { number: '12', printing: null, quantity: 3 });
  assert.deepEqual(read('12x3'), { number: '12', printing: null, quantity: 3 });
  assert.deepEqual(read('4x4'), { number: '4', printing: null, quantity: 4 });
});

test('a count of 0 or past what one add may make is refused', () => {
  assert.equal(read('0x123').error, 'quantity');
  assert.equal(read('123x0').error, 'quantity');
  assert.equal(read('TG05x10000').error, 'quantity');
  assert.deepEqual(read('TG05x9999'), { number: 'TG05', printing: null, quantity: 9999 });
});

test('every letter maps to a stored finish and has a name to say it by', () => {
  const stored = ['Normal', 'Holofoil', 'Reverse Holofoil', '1st Edition', 'Promo', 'Etched'];
  for (const [letter, printing] of Object.entries(RAPID_SUFFIXES)) {
    assert.ok(stored.includes(printing), `${letter} -> ${printing}`);
    assert.ok(SUFFIX_NAMES[letter], `${letter} has a name`);
  }
});

test('the hint shows one letter per finish the game has, the one its name starts with', () => {
  const hints = (game) => rapidSuffixHints(game, (p) => getPrintings(game).find(f => f.value === p)?.label);
  assert.deepEqual(hints('mtg'), [{ letter: 'f', printing: 'Holofoil' }, { letter: 'e', printing: 'Etched' }]);
  assert.deepEqual(hints('pokemon'), [
    { letter: 'h', printing: 'Holofoil' },
    { letter: 'r', printing: 'Reverse Holofoil' },
    { letter: 'p', printing: 'Promo' },
  ]);
  assert.deepEqual(hints('lorcana'), [{ letter: 'f', printing: 'Holofoil' }]);
  assert.deepEqual(hints('yugioh'), [], 'nothing to type for an edition');
});
