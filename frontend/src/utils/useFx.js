// The display currency and the ECB rates, as one hook every price display shares.
//
// The rates are fetched once per page load (GET /api/fx is public, so a shared
// collection gets them too) and kept at module level; they change once a day.
// The display currency is read from localStorage (formatPrice.js), which works on
// public share pages with no account. Signed in, the choice also follows the
// account (utils/uiPrefs.js). The server's own totals are still in the currency
// the client names per request (?currency=).
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { getCurrency } from './formatPrice.js';
import { displayPrice } from './convertPrice.js';

let fxState = null;
let inflight = null;
const listeners = new Set();

export function loadFx() {
  if (fxState || inflight) return inflight;
  inflight = fetch('/api/fx')
    .then(res => (res.ok ? res.json() : null))
    .then(body => {
      if (body && body.rates) {
        fxState = body;
        listeners.forEach(l => l());
      }
    })
    .catch(() => { /* no rates: prices stay as quoted */ })
    .finally(() => { inflight = null; });
  return inflight;
}

const subscribeFx = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };
const getFx = () => fxState;

const subscribeCurrency = (cb) => {
  window.addEventListener('bindarr_currency_change', cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener('bindarr_currency_change', cb);
    window.removeEventListener('storage', cb);
  };
};

export function useFx() {
  // Each snapshot doubles as the server one, for react-dom/server (renderSmoke.test.js).
  const fx = useSyncExternalStore(subscribeFx, getFx, getFx);
  const currency = useSyncExternalStore(subscribeCurrency, getCurrency, getCurrency);
  useEffect(() => { loadFx(); }, []);
  // (amount, rowCurrency) -> the displayPrice result, in the display currency.
  const show = useCallback((amount, from) => displayPrice(amount, from, currency, fx), [currency, fx]);
  return { fx, currency, show };
}
