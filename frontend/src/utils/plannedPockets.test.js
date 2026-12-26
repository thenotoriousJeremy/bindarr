import test from 'node:test';
import assert from 'node:assert/strict';
import { planView, planCost, matchingChoices, planPickId, planIdOf } from './plannedPockets.js';

const plan = (id, pocket, card_id, more = {}) => ({ id, compartment_id: 7, pocket, card_id, ...more });
const copy = (card_id, pocket, more = {}) => ({ card_id, location_id: 1, compartment_id: 7, position: pocket * 1000, ...more });

test('a plan is filled by its own card only, and what is left is to buy', () => {
  const { pages, toBuy } = planView(
    [plan(1, 1, 'a'), plan(2, 2, 'b'), plan(3, 3, 'c')],
    [copy('a', 1), copy('x', 2)], 1);
  const page = pages.get(7);
  assert.deepEqual([1, 2, 3].map(n => [page.get(n).empty, page.get(n).filled]), [[false, true], [false, false], [true, false]]);
  assert.deepEqual(toBuy.map(p => p.card_id), ['b', 'c']);
});

test('a copy waiting in Unsorted is not bought again, once per copy', () => {
  const { toBuy } = planView(
    [plan(1, 1, 'a'), plan(2, 2, 'a')],
    [{ card_id: 'a', location_id: null, quantity: 1 }], 1);
  assert.equal(toBuy.length, 1);
});

test('the cost adds up by currency and leaves out what has no price', () => {
  assert.deepEqual(planCost([
    plan(1, 1, 'a', { price_trend: 2, price_currency: 'EUR' }),
    plan(2, 2, 'b', { price_trend: 3, price_currency: 'EUR' }),
    plan(3, 3, 'c', { price_trend: 4 }),
    plan(4, 4, 'd', { price_trend: 0 }),
  ]), { EUR: 5, USD: 4 });
});

test('search by name, number and set', () => {
  const cards = [
    { name: 'The Fourth Doctor', number: '2', set_name: 'Doctor Who', set_id: 'who' },
    { name: 'Farewell', number: '13', set_name: 'Neon Dynasty', set_id: 'neo' },
  ];
  assert.deepEqual(matchingChoices(cards, 'doctor #2').map(c => c.name), ['The Fourth Doctor']);
  assert.deepEqual(matchingChoices(cards, 'neo').map(c => c.name), ['Farewell']);
  assert.equal(matchingChoices(cards, ' ').length, 2);
  assert.equal(matchingChoices(cards, 'zzz').length, 0);
});

test('a picked plan is told apart from a picked copy', () => {
  assert.equal(planIdOf(planPickId({ id: 12 })), 12);
  assert.equal(planIdOf(42), null);
});
