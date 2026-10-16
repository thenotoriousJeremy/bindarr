// Display-currency rates: payload validation, caching, and fallback. Offline — the
// HTTP client is injected. Plain node + assert. Run: `node test/fxrates.test.js`
const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const dbPath = path.join(os.tmpdir(), `bindarr-fxrates-${process.pid}.db`);
process.env.DB_PATH = dbPath;
const db = require('../src/db');
const { parseRates, getRates, refreshRates, BUILTIN_RATES } = require('../src/utils/fxRates');

const good = { date: '2026-10-15', rates: { EUR: 0.9, GBP: 0.75, CAD: 1.4, AUD: 1.5, JPY: 150 } };

(async () => {
  await db.initDb();

  // Validation: a zero/missing/garbage rate rejects the payload (it would price everything at 0).
  assert.strictEqual(parseRates({ rates: { ...good.rates, AUD: 0 } }), null);
  assert.strictEqual(parseRates({ rates: { EUR: 0.9 } }), null);
  assert.strictEqual(parseRates({ rates: { ...good.rates, AUD: 'x' } }), null);
  assert.strictEqual(parseRates(null), null);
  const parsed = parseRates(good);
  assert.strictEqual(parsed.rates.USD, 1);
  assert.strictEqual(parsed.rates.AUD, 1.5);

  // Fresh install, no network: built-in rates, labelled as such.
  let r = await getRates();
  assert.strictEqual(r.source, 'builtin');
  assert.deepStrictEqual(r.rates, BUILTIN_RATES.rates);

  // A failing fetch leaves the fallback in place and does not throw.
  const failing = { get: async () => { throw new Error('offline'); } };
  assert.strictEqual(await refreshRates({ force: true, http: failing }), false);
  assert.strictEqual((await getRates()).source, 'builtin');

  // A bad payload is not stored.
  const bad = { get: async () => ({ data: { rates: { AUD: 0 } } }) };
  assert.strictEqual(await refreshRates({ force: true, http: bad }), false);
  assert.strictEqual((await getRates()).source, 'builtin');

  // A good fetch is stored and served.
  let calls = 0;
  const ok = { get: async () => { calls++; return { data: good }; } };
  assert.strictEqual(await refreshRates({ force: true, http: ok }), true);
  r = await getRates();
  assert.strictEqual(r.source, 'ecb');
  assert.strictEqual(r.rates.AUD, 1.5);
  assert.strictEqual(r.as_of, '2026-10-15');

  // Fresh cache: not fetched again unless forced.
  assert.strictEqual(await refreshRates({ http: ok }), false);
  assert.strictEqual(calls, 1);

  // A later outage keeps the last good rates.
  assert.strictEqual(await refreshRates({ force: true, http: failing }), false);
  assert.strictEqual((await getRates()).rates.AUD, 1.5);

  console.log('fxrates.test.js: validation, cache, and fallback behave');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => {
  for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + s); } catch {} }
  process.exit(process.exitCode || 0);
});
