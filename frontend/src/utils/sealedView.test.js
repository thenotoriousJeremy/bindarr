import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_FILTERS, dayText, filterPurchases, nowAndGain, openedWorth, sealedTotals, unitToOpen, isMine } from './sealedView.js';
import { unlinkedCopies } from './openingUnit.js';

const fx = { base: 'EUR', date: '2026-12-01', rates: { USD: 1.25 } };
const box = { product_name: '151 Booster Bundle', sealed_type: 'Booster Bundle', is_owner: true, unit_price: 26.94, quantity: 3, sealed_count: 2, opened_count: 1, market_value: 88.2, market_value_source: 'manual', expansions: ['151'] };

test('the gain is what the sealed ones are worth over what was paid for them', () => {
  assert.deepEqual(nowAndGain(box, 'USD', null), { now: { amount: 88.2, currency: 'USD' }, gain: 122.52 });
});

test('a value nobody knows is neither nothing nor a loss', () => {
  assert.deepEqual(nowAndGain({ ...box, market_value: null }, 'USD', null), { now: null, gain: null });
  assert.equal(nowAndGain({ ...box, unit_price: null }, 'USD', null).gain, null);
  assert.equal(nowAndGain({ ...box, sealed_count: 0 }, 'USD', null).gain, null);
});

test('a TCGplayer value is compared only where it can be converted', () => {
  const found = { ...box, market_value_source: 'tcgcsv', market_value: 50, unit_price: 30 };
  assert.equal(nowAndGain(found, 'EUR', null).gain, null);
  assert.deepEqual(nowAndGain(found, 'EUR', fx), { now: { amount: 50, currency: 'USD' }, gain: 20 });
});

test('the list adds up what is known and counts what is not', () => {
  const totals = sealedTotals([box, { ...box, market_value: null, sealed_count: 1, opened_count: 0, quantity: 1 }, { ...box, is_owner: false, sealed_count: 0, opened_count: 1 }], 'USD', null);
  assert.equal(totals.sealed, 3);
  assert.equal(totals.opened, 2);
  assert.equal(totals.unvalued, 1);
  assert.equal(totals.value.total, 176.4);
  assert.equal(Math.round(totals.paidSealed * 100), 8082);
  assert.equal(Math.round(totals.paidAll * 100), 10776);
  assert.equal(sealedTotals([{ ...box, market_value: null }], 'USD', null).value, null);
});

test('what came out of an opened one, against what it cost', () => {
  assert.equal(openedWorth([{ currency: 'USD', amount: 31.8 }], 26.94, 'USD', null).gain, 4.86);
  assert.deepEqual(openedWorth([], 26.94, 'USD', null), { worth: null, gain: null });
  assert.equal(openedWorth([{ currency: 'USD', amount: 3 }], null, 'USD', null).gain, null);
});

test('search and filters narrow the list', () => {
  const rows = [box, { ...box, product_name: 'Surging Sparks Booster Box', sealed_type: 'Booster Box', opened_count: 0, expansions: [], acquired_external_contact: 'Marco' }];
  const names = (f) => filterPurchases(rows, { ...NO_FILTERS, ...f }).map(p => p.product_name);
  assert.equal(names({}).length, 2);
  assert.deepEqual(names({ search: 'marco' }), ['Surging Sparks Booster Box']);
  assert.deepEqual(names({ status: 'opened' }), ['151 Booster Bundle']);
  assert.deepEqual(names({ type: 'Booster Box' }), ['Surging Sparks Booster Box']);
  assert.deepEqual(names({ expansions: ['151'] }), ['151 Booster Bundle']);
});

test('"Open one" takes a claimed unit first, and never one that cannot be opened', () => {
  const free = { id: 1, can_toggle: true };
  const mine = { id: 2, can_toggle: true, claimed_by_me: 1 };
  assert.equal(unitToOpen([{ id: 3, can_toggle: true, opened_at: 'x' }, free, mine]), mine);
  assert.equal(unitToOpen([{ id: 4, can_toggle: false }, free]), free);
  assert.equal(unitToOpen([{ id: 4, can_toggle: false }]), null);
});

test('a day is written with its year only when it is another one', () => {
  const now = new Date('2026-12-23T12:00:00');
  assert.equal(dayText('2026-10-03', 'en-US', now), 'October 3');
  assert.equal(dayText('2025-10-03', 'en-US', now), 'October 3, 2025');
  assert.equal(dayText('2026-11-30 12:00:00', 'en-US', now), 'November 30');
  assert.equal(dayText('', 'en-US', now), '');
});

test('only new, saved copies of the box’s game are recorded as out of it', () => {
  const rows = [{ card: { game: 'pokemon' }, ids: [1, 2, -3] }, { card: { game: 'mtg' }, ids: [4] }];
  assert.deepEqual(unlinkedCopies(rows, { id: 9, game: 'pokemon' }, new Set([1])), [2]);
  assert.deepEqual(unlinkedCopies(rows, null, new Set()), []);
});

test('a unit is yours when you claimed it, or bought it and nobody has', () => {
  assert.equal(isMine({ claimed_by_user_id: null }, { is_owner: 1 }), true);
  assert.equal(isMine({ claimed_by_user_id: 2, claimed_by_me: 0 }, { is_owner: 1 }), false);
  assert.equal(isMine({ claimed_by_user_id: 2, claimed_by_me: 1 }, { is_owner: 0 }), true);
});

