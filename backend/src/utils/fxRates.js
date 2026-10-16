// Display-currency exchange rates, USD base.
//
// Card prices are stored in the currency their marketplace quoted (almost all USD).
// The UI converts for display only; nothing stored is ever rewritten, so switching
// currency back and forth loses nothing.
//
// Rates come from the ECB reference rates via Frankfurter: free, no key, no account.
// They are fetched here, on a timer, and cached in the database — never by the
// browser, and never at scan time — so the app keeps working offline and always
// serves the last good rates. BUILTIN_RATES is the last resort for a fresh install
// with no network; /api/fx reports `source: 'builtin'` so the UI can say so.
const axios = require('axios');
const db = require('../db');

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY'];
const FX_URL = 'https://api.frankfurter.dev/v1/latest';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const BUILTIN_RATES = {
  as_of: '2026-10-15',
  rates: { USD: 1, EUR: 0.89222, GBP: 0.75491, CAD: 1.4207, AUD: 1.447, JPY: 157.98 },
};

// A rate of 0, NaN or a missing code would turn every price into 0 or NaN, and 0 is
// a claim ("worthless") the app never makes. Reject the whole payload instead.
function parseRates(body) {
  const rates = { USD: 1 };
  for (const code of CURRENCIES) {
    if (code === 'USD') continue;
    const r = Number(body && body.rates && body.rates[code]);
    if (!Number.isFinite(r) || r <= 0) return null;
    rates[code] = r;
  }
  const as_of = typeof body.date === 'string' ? body.date : new Date().toISOString().slice(0, 10);
  return { as_of, rates };
}

async function readStored() {
  const row = await db.get(`SELECT rates_json, as_of, fetched_at FROM fx_rates WHERE id = 1`);
  if (!row) return null;
  try { return { rates: JSON.parse(row.rates_json), as_of: row.as_of, fetched_at: row.fetched_at }; }
  catch { return null; }
}

async function getRates() {
  const stored = await readStored();
  if (stored) return { base: 'USD', source: 'ecb', ...stored };
  return { base: 'USD', source: 'builtin', ...BUILTIN_RATES, fetched_at: null };
}

async function refreshRates({ force = false, http = axios } = {}) {
  const stored = await readStored();
  if (!force && stored && Date.now() - Date.parse(stored.fetched_at + 'Z') < MAX_AGE_MS) return false;
  try {
    const symbols = CURRENCIES.filter(c => c !== 'USD').join(',');
    const { data } = await http.get(FX_URL, { params: { base: 'USD', symbols }, timeout: 15000 });
    const parsed = parseRates(data);
    if (!parsed) throw new Error('unusable rates payload');
    await db.run(
      `INSERT INTO fx_rates (id, rates_json, as_of, fetched_at) VALUES (1, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO UPDATE SET rates_json = excluded.rates_json, as_of = excluded.as_of, fetched_at = CURRENT_TIMESTAMP`,
      [JSON.stringify(parsed.rates), parsed.as_of]
    );
    return true;
  } catch (err) {
    // Keep serving whatever we have; an FX outage must never break the app.
    console.warn('fx rates refresh failed:', err.message);
    return false;
  }
}

module.exports = { CURRENCIES, BUILTIN_RATES, parseRates, getRates, refreshRates };
