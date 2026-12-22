import test from 'node:test';
import assert from 'node:assert/strict';
import { marketValueCurrency, unopenedValue } from './sealedValue.js';

const typed = { market_value: 100, market_value_source: 'manual', sealed_count: 2 };
const fetched = { market_value: 10, market_value_source: 'tcgcsv', sealed_count: 3 };
const fx = { base: 'EUR', date: '2026-11-06', rates: { EUR: 1, USD: 2, JPY: 300 } };

test('a typed value is in the display currency, a TCGplayer one in dollars', () => {
  assert.equal(marketValueCurrency(typed, 'EUR'), 'EUR');
  assert.equal(marketValueCurrency(fetched, 'EUR'), 'USD');
});

test('the unopened value converts the dollar amounts before adding them', () => {
  const eur = unopenedValue([typed, fetched], 'EUR', fx);
  assert.deepEqual([eur.total, eur.currency, eur.converted], [215, 'EUR', true]);
  const usd = unopenedValue([typed, fetched], 'USD', fx);
  assert.deepEqual([usd.total, usd.converted], [230, false]);
  assert.equal(unopenedValue([fetched], 'JPY', fx).total, 4500);
});

test('without rates, dollars are not added to another currency', () => {
  const mixed = unopenedValue([typed, fetched], 'EUR', null);
  assert.equal(mixed.total, null);
  assert.deepEqual(mixed.subtotals, [{ currency: 'EUR', amount: 200 }, { currency: 'USD', amount: 30 }]);
  const dollars = unopenedValue([fetched], 'GBP', null);
  assert.deepEqual([dollars.total, dollars.currency], [30, 'USD']);
});
