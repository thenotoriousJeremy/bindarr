// Cards of several games kept in one list or box: how many there are of each
// (utils/mixedGames.js), and what a list adds up to when only some of it is shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { countGames } from './mixedGames.js';
import { summaryOf } from './listText.js';

const { evaluateItems, summarize } = createRequire(import.meta.url)('../../../backend/src/utils/listOwnership.js');

const cards = [{ game: 'mtg', n: 2 }, { game: 'pokemon', n: 1 }, { game: 'mtg', n: 3 }, { game: 'digimon', n: 9 }];

test('each game shown is counted, in the games\' order, and one that is switched off is not', () => {
  const counts = countGames(cards, c => c.game, ['pokemon', 'mtg', 'lorcana']);
  assert.deepEqual(Object.entries(counts), [['pokemon', 1], ['mtg', 2]]);
  assert.deepEqual(countGames(cards, c => c.game, ['pokemon', 'mtg'], c => c.n), { pokemon: 1, mtg: 5 }, 'copies, where one entry is several');
  assert.deepEqual(countGames([], c => c.game, ['pokemon']), {});
});

test('part of a list is summed up the way the server sums up all of it', () => {
  const items = [
    { quantity_wanted: 4, owned: 1, missing: 3, missing_value: 4.35, price_currency: 'USD' },
    { quantity_wanted: 1, owned: 2, missing: 0, missing_value: 0, price_currency: 'USD' },
    { quantity_wanted: 2, owned: 0, missing: 2, missing_value: null, price_currency: null },
    { quantity_wanted: 1, owned: 0, missing: 1, missing_value: 0.1, price_currency: 'USD' },
    { quantity_wanted: 3, owned: 0, missing: 3, missing_value: 7.2, price_currency: 'EUR' },
  ];
  assert.deepEqual(summaryOf(items), summarize(items));
  assert.deepEqual(summaryOf(items), { items: 5, complete: 1, wanted: 11, owned: 2, missing: 9, missing_value: { USD: 4.45, EUR: 7.2 }, unpriced: 1 });
  assert.deepEqual(summaryOf([]), summarize([]));
  assert.equal(typeof evaluateItems, 'function');
});
