// Display currency. Stored prices are never rewritten: they sit in card_cache and
// collection in whatever currency their marketplace quoted (almost all USD, a few
// EUR — see price_currency) and are converted here, at display time, using the
// server's cached rates (GET /api/fx, USD base, ECB reference rates).
//
// If the selected currency has no rate (fresh install, server unreachable and
// nothing cached) the app shows USD, labelled USD. Showing "A$" next to an
// unconverted number is the one thing this module must never do.
export const CURRENCIES = [
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'CAD', symbol: 'C$', label: 'CAD (C$)' },
  { code: 'AUD', symbol: 'A$', label: 'AUD (A$)' },
  { code: 'JPY', symbol: '¥', label: 'JPY (¥)' },
];

export const DEFAULT_CURRENCY = 'USD';

export const SYMBOLS = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  CAD: 'C$',
  AUD: 'A$',
  JPY: '¥',
};

// Yen has no minor unit.
const DECIMALS = { JPY: 0 };
const decimalsFor = (code) => (code in DECIMALS ? DECIMALS[code] : 2);

const RATES_KEY = 'bindarr_fx_rates';
let rates = null; // { USD: 1, AUD: 1.447, ... } or null until known
let ratesMeta = null; // { as_of, source }

const readCachedRates = () => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(RATES_KEY) : null;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const setRates = (payload) => {
  if (!payload || typeof payload.rates !== 'object' || !(payload.rates.USD > 0)) return false;
  rates = payload.rates;
  ratesMeta = { as_of: payload.as_of || null, source: payload.source || null };
  return true;
};

export const getRatesMeta = () => ratesMeta;

const notify = (name, detail) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name, { detail }));
};

// Last-known rates first (so the first paint is already right, and the app works
// offline), then the server's. Failure is silent: the cached or USD display stands.
export const loadRates = async () => {
  const cached = readCachedRates();
  if (cached && setRates(cached)) notify('bindarr_currency_change');
  try {
    const res = await fetch('/api/fx');
    if (!res.ok) return;
    const payload = await res.json();
    if (!setRates(payload)) return;
    try { localStorage.setItem(RATES_KEY, JSON.stringify(payload)); } catch { /* storage unavailable */ }
    notify('bindarr_currency_change');
  } catch { /* offline: keep what we have */ }
};

export const getCurrency = () => {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('bindarr_currency') : null;
    return (stored && SYMBOLS[stored]) ? stored : DEFAULT_CURRENCY;
  } catch {
    return DEFAULT_CURRENCY;
  }
};

export const setCurrency = (code) => {
  const next = SYMBOLS[code] ? code : DEFAULT_CURRENCY;
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('bindarr_currency', next);
  }
  notify('bindarr_currency_change', next);
};

// The currency actually being displayed: the selection, if we can convert to it.
export const effectiveCurrency = () => {
  const code = getCurrency();
  return (code === 'USD' || (rates && rates[code] > 0)) ? code : DEFAULT_CURRENCY;
};

const rateOf = (code) => (code === 'USD' ? 1 : (rates && rates[code] > 0 ? rates[code] : null));

// Amount quoted in `from` -> the display currency. Unknown source currency is
// treated as USD (the app's base); null stays null so "no price" is never a 0.
export const convertPrice = (amount, from = 'USD') => {
  if (amount === null || amount === undefined || amount === '') return amount;
  const n = parseFloat(amount);
  if (!Number.isFinite(n)) return amount;
  const target = rateOf(effectiveCurrency());
  const source = rateOf(from) || 1;
  return (n / source) * target;
};

// Display currency -> USD base, for numbers the user types (purchase price, copy value).
// Pass the stored `original` when editing: if the box still shows that value
// (rounded for display), the stored number is returned untouched, so opening and
// saving an entry never drifts it through a round trip of conversions.
export const toBaseAmount = (amount, original) => {
  const n = parseFloat(amount);
  if (!Number.isFinite(n)) return 0;
  if (original != null && n === toDisplayAmount(original)) return parseFloat(original) || 0;
  return n / rateOf(effectiveCurrency());
};

// USD base -> display currency, rounded for an input box.
export const toDisplayAmount = (amount) => {
  const n = parseFloat(amount);
  if (!Number.isFinite(n)) return 0;
  return parseFloat(convertPrice(n, 'USD').toFixed(decimalsFor(effectiveCurrency())));
};

export const currencySymbol = () => SYMBOLS[effectiveCurrency()] || '$';

export const activeCurrencySymbol = currencySymbol;

// Plain number text in the display currency's precision; no conversion.
export const formatPrice = (p) => (parseFloat(p) || 0).toFixed(decimalsFor(effectiveCurrency()));

// Symbol + grouped amount, already in the display currency; no conversion.
export const formatMoney = (amount) => {
  const code = effectiveCurrency();
  const d = decimalsFor(code);
  const n = parseFloat(amount) || 0;
  return `${SYMBOLS[code]}${n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};

// Converts a stored price (quoted in `from`, default USD) and formats it.
export const priceText = (p, from = 'USD') => formatMoney(convertPrice(parseFloat(p) || 0, from));
