import test from 'node:test';
import assert from 'node:assert/strict';
import { filterItems, listAsText, currencyTotals, inBudget, shownSummary, summaryOf } from './listText.js';

const items = [
  { card_id: 'mtg-a', quantity_wanted: 4, missing: 3, card: { name: 'Lightning Bolt', set_id: 'mtg-m10', number: '146' } },
  { card_id: 'pk-1', quantity_wanted: 1, missing: 0, card: { name: 'Pikachu', set_id: 'sv1', number: '25' } },
  { card_id: 'lorcana-x', quantity_wanted: 2, missing: 2, card: { name: 'Elsa', set_id: '', number: '' } },
];

test('filterItems: missing and owned split on what is still missing', () => {
  assert.deepEqual(filterItems(items, 'missing').map(i => i.card_id), ['mtg-a', 'lorcana-x']);
  assert.deepEqual(filterItems(items, 'owned').map(i => i.card_id), ['pk-1']);
  assert.equal(filterItems(items, 'all').length, 3);
});

test('listAsText: qty name [SET] number, set code without the mtg- prefix', () => {
  assert.equal(listAsText(items), '4 Lightning Bolt [M10] 146\n1 Pikachu [SV1] 25\n2 Elsa');
  assert.equal(listAsText(items, { useMissing: true }), '3 Lightning Bolt [M10] 146\n2 Elsa');
  assert.equal(listAsText([]), '');
});

test('currencyTotals: one row per currency, never summed together', () => {
  assert.deepEqual(currencyTotals({ USD: 5, EUR: 20, GBP: 0 }), [
    { currency: 'EUR', amount: 20 },
    { currency: 'USD', amount: 5 },
  ]);
  assert.deepEqual(currencyTotals(undefined), []);
});

test('shownSummary: what a list has of the games shown', () => {
  const of = (wanted, owned, missing_value, unpriced = 0) => ({
    items: 1, complete: wanted === owned ? 1 : 0, wanted, owned, missing: wanted - owned, missing_value, unpriced,
  });
  const list = {
    summary: { wanted: 9 },
    by_game: { pokemon: of(4, 1, { USD: 0.1 }), mtg: of(3, 0, { USD: 0.2, EUR: 5 }), lorcana: of(2, 2, {}, 1) },
  };
  assert.deepEqual(shownSummary(list, game => game === 'pokemon'), list.by_game.pokemon);
  assert.deepEqual(shownSummary(list, () => true), {
    items: 3, complete: 1, wanted: 9, owned: 3, missing: 6, missing_value: { USD: 0.3, EUR: 5 }, unpriced: 1,
  });
  assert.deepEqual(shownSummary(list, () => false), summaryOf([]));
  assert.equal(shownSummary({ summary: list.summary }, () => true), list.summary, 'an older server sends no sums per game');
});

test('inBudget: at or under the most it may cost, in one currency', () => {
  const money = (amount, currency = 'USD') => ({ amount, currency });
  assert.equal(inBudget(money(5), money(5)), true);
  assert.equal(inBudget(money(5.01), money(5)), false);
  assert.equal(inBudget(money(1, 'EUR'), money(5)), false, 'not brought into one currency, not compared');
  assert.equal(inBudget(null, money(5)), false, 'no price known');
  assert.equal(inBudget(money(1), null), false, 'no limit set');
});
