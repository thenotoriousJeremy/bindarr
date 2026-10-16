import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  SYMBOLS,
  getCurrency,
  setCurrency,
  currencySymbol,
  activeCurrencySymbol,
  formatPrice,
  priceText,
  effectiveCurrency,
  setRates,
  convertPrice,
  toBaseAmount,
  toDisplayAmount,
} from './formatPrice.js';

// Polyfill minimal localStorage & window for node test environment
if (typeof globalThis.localStorage === 'undefined') {
  let store = {};
  globalThis.localStorage = {
    getItem: (key) => store[key] || null,
    setItem: (key, val) => { store[key] = String(val); },
    removeItem: (key) => { delete store[key]; },
    clear: () => { store = {}; },
  };
}

test('formatPrice: formats numbers and handles edge cases', () => {
  assert.equal(formatPrice(12.5), '12.50');
  assert.equal(formatPrice(0), '0.00');
  assert.equal(formatPrice('4.5'), '4.50');
  assert.equal(formatPrice('12.50 USD'), '12.50');
  assert.equal(formatPrice(null), '0.00');
  assert.equal(formatPrice(undefined), '0.00');
  assert.equal(formatPrice(''), '0.00');
  assert.equal(formatPrice('invalid'), '0.00');
});

const RATES = { source: 'ecb', as_of: '2026-10-15', rates: { USD: 1, EUR: 0.9, GBP: 0.75, CAD: 1.4, AUD: 1.5, JPY: 150 } };

test('currency configuration and defaults', () => {
  localStorage.clear();
  assert.equal(DEFAULT_CURRENCY, 'USD');
  assert.equal(getCurrency(), 'USD');
  assert.equal(currencySymbol(), '$');
  assert.equal(activeCurrencySymbol(), '$');
  assert.equal(priceText(5), '$5.00');
});

test('selecting a currency without rates never mislabels: stays USD', () => {
  localStorage.clear();
  setCurrency('AUD');
  assert.equal(getCurrency(), 'AUD'); // the choice is remembered...
  assert.equal(effectiveCurrency(), 'USD'); // ...but not honoured without a rate
  assert.equal(priceText(10), '$10.00');
  localStorage.clear();
});

test('selecting a currency converts, it does not just relabel', () => {
  localStorage.clear();
  assert.ok(setRates(RATES));
  setCurrency('AUD');
  assert.equal(effectiveCurrency(), 'AUD');
  assert.equal(currencySymbol(), 'A$');
  assert.equal(priceText(10), 'A$15.00');
  assert.equal(priceText(161.3), 'A$241.95'); // 161.3 * 1.5
  assert.equal(priceText(1000), 'A$1,500.00');
  setCurrency('EUR');
  assert.equal(priceText(9), '€8.10');
  setCurrency('GBP');
  assert.equal(priceText(8), '£6.00');
  setCurrency('CAD');
  assert.equal(priceText(10), 'C$14.00');
  setCurrency('JPY');
  assert.equal(priceText(10), '¥1,500'); // yen has no minor unit
  setCurrency('USD');
  assert.equal(priceText(10), '$10.00');
  localStorage.clear();
});

test('a price quoted in another currency converts from that currency', () => {
  localStorage.clear();
  setRates(RATES);
  setCurrency('AUD');
  // 9 EUR -> 10 USD -> 15 AUD
  assert.equal(priceText(9, 'EUR'), 'A$15.00');
  setCurrency('USD');
  assert.equal(priceText(9, 'EUR'), '$10.00');
  // An unknown source currency is treated as the USD base, not dropped.
  assert.equal(priceText(10, 'XYZ'), '$10.00');
  localStorage.clear();
});

test('unknown prices stay unknown through conversion', () => {
  localStorage.clear();
  setRates(RATES);
  setCurrency('AUD');
  assert.equal(convertPrice(null), null);
  assert.equal(convertPrice(undefined), undefined);
  assert.equal(convertPrice(''), '');
  assert.equal(convertPrice(0), 0);
  localStorage.clear();
});

test('typed amounts convert back to the USD base', () => {
  localStorage.clear();
  setRates(RATES);
  setCurrency('AUD');
  assert.equal(toBaseAmount('15'), 10);
  assert.equal(toBaseAmount(''), 0);
  assert.equal(toDisplayAmount(10), 15);
  // Re-saving an untouched entry returns the stored number, not a round-tripped one.
  const stored = 6.91;
  const shown = toDisplayAmount(stored); // 10.37 (rounded for display)
  assert.equal(toBaseAmount(shown, stored), stored);
  // An edited box wins.
  assert.equal(toBaseAmount(30, stored), 20);
  setCurrency('USD');
  assert.equal(toBaseAmount('12.5'), 12.5);
  localStorage.clear();
});

test('bad rate payloads are rejected', () => {
  assert.equal(setRates(null), false);
  assert.equal(setRates({ rates: { AUD: 1.5 } }), false); // no USD anchor
  assert.equal(setRates({ rates: { USD: 0 } }), false);
});

test('invalid currency code falls back to USD', () => {
  localStorage.clear();
  setCurrency('INVALID');
  assert.equal(getCurrency(), 'USD');
  assert.equal(currencySymbol(), '$');
  assert.equal(priceText(10), '$10.00');
  localStorage.clear();
});

test('CURRENCIES list has valid codes and labels', () => {
  assert.ok(CURRENCIES.length >= 6);
  for (const c of CURRENCIES) {
    assert.ok(c.code && typeof c.code === 'string');
    assert.ok(c.symbol && typeof c.symbol === 'string');
    assert.ok(c.label && typeof c.label === 'string');
    assert.equal(SYMBOLS[c.code], c.symbol);
  }
});
