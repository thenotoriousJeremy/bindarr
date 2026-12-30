import test from 'node:test';
import assert from 'node:assert/strict';
import { canPriceSlab, needsPriceKey, valueFetchKind, valueSource } from './valueFetch.js';
import { readGradedPriceProvider, isGradedPriceProvider, gradedPriceProviderInfo } from '../../../shared/gradedPriceProviders.mjs';

// The card popup's fetch button. A slab always gets it, as before PokeInvest; an
// ungraded copy only when the fetch can work, since every other press would spend
// nothing and say "no" — and most collections are mostly ungraded copies.
const PPT_USER = { graded_price_provider: 'pokemonpricetracker', has_graded_price_api_key: true, has_pokeinvest_api_key: true };
const PI_USER = { graded_price_provider: 'pokeinvest', has_pokeinvest_api_key: true };
const RAW = { grader: 'Raw', savedGrader: 'Raw', game: 'pokemon', tcgplayerProductId: 42382 };

test('a slab gets the graded button whatever the service', () => {
  for (const user of [null, PPT_USER, PI_USER, { graded_price_provider: 'pokeinvest' }]) {
    assert.equal(valueFetchKind({ ...RAW, grader: 'PSA', savedGrader: 'PSA' }, user), 'graded');
  }
  // As it always has, on the grader in the form: the server says what is missing.
  assert.equal(valueFetchKind({ ...RAW, grader: 'BGS', game: 'mtg', tcgplayerProductId: null }, PPT_USER), 'graded');
  for (const user of [PPT_USER, PI_USER]) assert.equal(valueFetchKind({ ...RAW, grader: 'AGS', savedGrader: 'AGS' }, user), null, 'no service has its sales');
});

test('an ungraded copy gets the sold button only when PokeInvest can price it', () => {
  assert.equal(valueFetchKind(RAW, PI_USER), 'sold');
  assert.equal(valueFetchKind({ ...RAW, grader: undefined, savedGrader: null }, PI_USER), 'sold', 'no grader is ungraded');
  // PokemonPriceTracker prices slabs only, and it is the default.
  assert.equal(valueFetchKind(RAW, PPT_USER), null);
  assert.equal(valueFetchKind(RAW, { has_pokeinvest_api_key: true }), null, 'never chose: the default');
  assert.equal(valueFetchKind(RAW, { graded_price_provider: 'unknown', has_pokeinvest_api_key: true }), null);
  assert.equal(valueFetchKind(RAW, null), null);
  // No PokeInvest key saved, a card that is not Pokémon, or no TCGplayer product
  // id to look it up by: the fetch could not work, so there is no button.
  assert.equal(valueFetchKind(RAW, { graded_price_provider: 'pokeinvest', has_graded_price_api_key: true }), null);
  assert.equal(valueFetchKind({ ...RAW, game: 'mtg' }, PI_USER), null);
  assert.equal(valueFetchKind({ ...RAW, tcgplayerProductId: null }, PI_USER), null);
  assert.equal(valueFetchKind({ ...RAW, tcgplayerProductId: undefined }, PI_USER), null, 'a card opened without the column');
});

test('a slab switched to Raw in the form, not yet saved, gets no button', () => {
  // The fetch prices the copy as saved: it would value the slab it still is.
  assert.equal(valueFetchKind({ ...RAW, savedGrader: 'PSA' }, PI_USER), null);
});

test('ungraded copies of several conditions edited together get no sold button', () => {
  // A stack's copies can differ in condition, and a sold price is per condition.
  assert.equal(valueFetchKind({ ...RAW, mixedCondition: true }, PI_USER), null);
  assert.equal(valueFetchKind({ ...RAW, mixedCondition: false }, PI_USER), 'sold');
  // Slabs in a stack share a grade (they stack by it), so theirs stays.
  assert.equal(valueFetchKind({ ...RAW, grader: 'PSA', savedGrader: 'PSA', mixedCondition: true }, PI_USER), 'graded');
});

test("a slab just added is offered its value only if the owner's service can say it", () => {
  const slab = { grader: 'PSA', grade: 9, game: 'pokemon' };
  assert.equal(canPriceSlab(slab, PPT_USER), true);
  assert.equal(canPriceSlab(slab, PI_USER), true);
  assert.equal(canPriceSlab({ ...slab, grader: 'AGS' }, PPT_USER), false, 'no service has its sales');
  assert.equal(canPriceSlab(slab, null), false, 'no key');
  assert.equal(canPriceSlab(slab, { graded_price_provider: 'pokeinvest', has_graded_price_api_key: true }), false, 'the key of the other service');
  assert.equal(canPriceSlab({ ...slab, grade: null }, PPT_USER), false, 'a grade is what is priced');
  assert.equal(canPriceSlab({ ...slab, grader: 'Raw' }, PPT_USER), false);
  assert.equal(canPriceSlab({ ...slab, game: 'mtg' }, PPT_USER), false, 'Pokémon only');
  assert.equal(canPriceSlab(), false);
});

test('a price key is asked for only when it would help', () => {
  const slab = { grader: 'PSA', grade: null, game: 'pokemon' };
  assert.equal(needsPriceKey(slab, null), true);
  assert.equal(needsPriceKey(slab, PPT_USER), false, 'the key is there, the grade is not');
  for (const user of [null, PPT_USER]) {
    assert.equal(needsPriceKey({ ...slab, grader: 'AGS' }, user), false);
    assert.equal(needsPriceKey({ ...slab, game: 'mtg' }, user), false);
  }
  assert.equal(needsPriceKey(), false);
});

test('a fetched value names its service, and anything else is left as it was', () => {
  assert.deepEqual(valueSource('pokeinvest'), { name: 'PokeInvest', url: 'https://www.pokeinvest.io' });
  assert.deepEqual(valueSource('pokemonpricetracker'), { name: 'PokemonPriceTracker', url: 'https://www.pokemonpricetracker.com' });
  for (const other of ['manual', 'tcgplayer', '', null, undefined, '__proto__', 'constructor', 'toString']) {
    assert.equal(valueSource(other), null, String(other));
  }
});

test('a stored choice reads as a service there is', () => {
  assert.equal(readGradedPriceProvider('pokeinvest'), 'pokeinvest');
  assert.equal(readGradedPriceProvider('pokemonpricetracker'), 'pokemonpricetracker');
  for (const stored of [null, undefined, '', 'PokeInvest', 'hasOwnProperty', 7]) {
    assert.equal(readGradedPriceProvider(stored), 'pokemonpricetracker', String(stored));
    assert.equal(isGradedPriceProvider(stored), false, String(stored));
  }
  assert.equal(gradedPriceProviderInfo('pokeinvest').pricesRaw, true);
  assert.equal(gradedPriceProviderInfo('pokemonpricetracker').pricesRaw, false);
  assert.equal(gradedPriceProviderInfo('pokeinvest').keyField, 'pokeinvest_api_key');
});
