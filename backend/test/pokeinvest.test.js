// PokeInvest as the second source of a copy's own value (issue #205).
//
// What is worth locking down:
//   1. The client reads the documented answer the way it is meant: a slab at its
//      grader and grade (half grades too), a plain 10 never priced as a Pristine
//      10 or a Black Label, an ungraded copy at its own condition, and a refusal
//      that names what IS on record instead of a guess.
//   2. A call is spent only on a real question: no key, no TCGplayer id, a
//      Damaged copy or a Magic card are refused before any request, and one press
//      is one request, with nothing cached in front of the next press.
//   3. A number PokeInvest read as one of its own card ids (the answer names
//      another TCGplayer product) never lands on the copy.
//   4. Every failure is worded for the user, and a rejected key is a 403, never a
//      401, which would sign the user out of Bindarr.
//   5. Dollars are converted to the card's currency, or refused without a rate.
//   6. Through the real route and the real sign-in gate, each account's choice of
//      service decides which one is asked, with that account's own key, and only
//      PokeInvest values an ungraded copy.
//
// Offline: both providers' HTTP clients are stubbed and the ECB rates are seeded.
// Run: `node test/pokeinvest.test.js`
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-pokeinvest-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const pokeinvestApi = require('../src/pokeinvestApi');
const gradedPrices = require('../src/gradedPrices');
const { authenticateToken } = require('../src/middleware/auth');
const { hashSessionToken } = require('../src/utils/authHelpers');

// The answer GET /api/prices/{card} documents (https://www.pokeinvest.io/data-api
// and its openapi.json): top-level card fields, `graded` as a list of
// {grader, grade, median_usd, sales, window_days, ...} with the grade as text
// ('10', '9.5', 'Pristine 10'), and `ungraded` with its own median and one per
// condition. A grade with under three sales is absent; the null median below is
// there to prove a gap is read as a gap, not as zero.
const PI_CARD = {
  pokeinvest_id: 'pi_16322',
  tcgplayer_id: '42382',
  name: 'Charizard',
  set_name: 'Base Set',
  page_url: 'https://www.pokeinvest.io/card/16322',
  currency: 'USD',
  method: 'median',
  graded: [
    { grader: 'PSA', grade: '10', median_usd: 26525.0, low_usd: 24000, high_usd: 29000, sales: 4, window_days: 90,
      change_vs_previous_window: -0.12, newest_sale: { date: '2026-09-20', usd: 27000 } },
    { grader: 'PSA', grade: '9', median_usd: 8700.0, sales: 16, window_days: 90 },
    { grader: 'BGS', grade: '9.5', median_usd: 6550.0, sales: 20, window_days: 90 },
    { grader: 'BGS', grade: 'Black Label 10', median_usd: 90000.0, sales: 3, window_days: 365 },
    { grader: 'CGC', grade: 'Pristine 10', median_usd: 15000.0, sales: 5, window_days: 90 },
    { grader: 'CGC', grade: '10', median_usd: 9800.0, sales: 7, window_days: 90 },
    { grader: 'CGC', grade: '9.5', median_usd: null, sales: 2, window_days: 90 },
    { grader: 'SGC', grade: '10', median_usd: 9100.0, sales: 3, window_days: 365 },
    { grader: 'TAG', grade: '10', median_usd: 12000.0, sales: 3, window_days: 90 },
    { grader: 'ACE', grade: '10', median_usd: 7000.0, sales: 3, window_days: 90 },
  ],
  ungraded: {
    median_usd: 949.5,
    low_usd: 600,
    high_usd: 1400,
    sales: 32,
    window_days: 90,
    change_vs_previous_window: 0.04,
    newest_sale: { usd: 1050.0, date: '2026-09-25' },
    by_condition: {
      near_mint: { median_usd: 1100.0, sales: 12, window_days: 90, newest_sale_date: '2026-09-25' },
      lightly_played: { median_usd: 820.0, sales: 9, window_days: 90, newest_sale_date: '2026-09-21' },
      moderately_played: { median_usd: 610.0, sales: 5, window_days: 90, newest_sale_date: '2026-09-02' },
    },
  },
  population: { psa_total: 14072, psa_10: 2628, cgc_total: 3100, psa_last_updated: '2026-01-04' },
  best_live_listing: null,
};

// The stubbed transport: answers with whatever `next` says and records every
// request, so a test can count calls and read the URL and key it was sent with.
const calls = [];
let next = () => ({ data: PI_CARD });
const realGet = pokeinvestApi.client.get;
pokeinvestApi.client.get = async (url, config) => {
  calls.push({ url, key: config?.headers?.['X-API-Key'] });
  return next(url, config);
};
const httpError = (status, data) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });

const BASE = { game: 'pokemon', name: 'Charizard', grader: 'PSA', grade: 10, tcgPlayerId: 42382, apiKey: 'pi-key' };
const price = (args) => pokeinvestApi.fetchPokeInvestPrice({ ...BASE, ...args });

// A refusal: its status, words the user can act on, and (unless it is about the
// answer) no request spent on it.
async function refuses(args, status, pattern, { spends = 0 } = {}) {
  const before = calls.length;
  await assert.rejects(price(args), (e) => {
    assert.strictEqual(e.status, status, `expected ${status} for ${JSON.stringify(args)}, got ${e.status}: ${e.message}`);
    assert.match(e.message, pattern);
    return true;
  });
  assert.strictEqual(calls.length - before, spends, `${JSON.stringify(args)} must spend ${spends} call(s)`);
}

async function gradeMapping() {
  calls.length = 0;
  const psa10 = await price({});
  assert.strictEqual(psa10.price, 26525);
  assert.strictEqual(psa10.currency, 'USD');
  assert.strictEqual(psa10.source, 'pokeinvest');
  assert.strictEqual(psa10.count, 4);
  assert.strictEqual(psa10.basis, 'PSA 10: median of 4 sales over 90 days', 'the basis says what the number is');
  assert.deepStrictEqual(calls, [{ url: '/api/prices/42382', key: 'pi-key' }], 'one request, by TCGplayer product id, with the key');

  assert.strictEqual((await price({ grade: 9 })).price, 8700, 'PSA 9');
  // Half grades are real on BGS and CGC labels, and priced as such.
  const bgs = await price({ grader: 'BGS', grade: 9.5 });
  assert.strictEqual(bgs.price, 6550);
  assert.strictEqual(bgs.basis, 'BGS 9.5: median of 20 sales over 90 days');
  // A plain CGC 10 is the plain 10's price, never the Pristine 10's.
  assert.strictEqual((await price({ grader: 'CGC', grade: 10 })).price, 9800);
  assert.strictEqual((await price({ grader: 'SGC', grade: 10 })).price, 9100, 'SGC');
  const tag = await price({ grader: 'TAG', grade: 10 });
  assert.strictEqual(tag.price, 12000, 'TAG');
  assert.strictEqual(tag.basis, 'TAG 10: median of 3 sales over 90 days');

  // A grade with no median of its own is refused, naming what is on record.
  await refuses({ grade: 2 }, 404, /No PSA 2 sales.*PSA grades with sales: 10, 9\./, { spends: 1 });
  // A BGS 10 is not a Black Label, and a CGC 9.5 with too few sales has no price.
  await refuses({ grader: 'BGS', grade: 10 }, 404, /No BGS 10 sales.*BGS grades with sales: 9\.5, Black Label 10\./, { spends: 1 });
  await refuses({ grader: 'CGC', grade: 9.5 }, 404, /No CGC 9\.5 sales.*CGC grades with sales: Pristine 10, 10\./, { spends: 1 });

  // Only Pristine on record: a plain CGC 10 is still not priced as one.
  next = () => ({ data: { ...PI_CARD, graded: [{ grader: 'CGC', grade: 'Pristine 10', median_usd: 15000, sales: 5, window_days: 90 }] } });
  await refuses({ grader: 'CGC', grade: 10 }, 404, /No CGC 10 sales.*CGC grades with sales: Pristine 10\./, { spends: 1 });
  // No sales for this grader at all: the graders that have some.
  next = () => ({ data: { ...PI_CARD, graded: [{ grader: 'PSA', grade: '10', median_usd: 100, sales: 3 }, { grader: 'BGS', grade: '9', median_usd: 50, sales: 3 }] } });
  await refuses({ grader: 'TAG', grade: 9 }, 404, /No TAG 9 sales.*Graders with sales: PSA, BGS\./, { spends: 1 });

  // Read tolerantly: a numeric grade, a lower-case grader, a sale count missing
  // and no window still find the slab, and say less about it.
  next = () => ({ data: { ...PI_CARD, graded: [{ grader: 'psa', grade: 10, median_usd: 500 }] } });
  const loose = await price({});
  assert.strictEqual(loose.price, 500);
  assert.strictEqual(loose.basis, 'PSA 10: median of recent sales');
  assert.strictEqual(loose.count, null);
  next = () => ({ data: PI_CARD });
  console.log('PASS: graded copies read their grader and grade, half grades and labels apart');
}

async function rawPrices() {
  calls.length = 0;
  const nm = await price({ grader: 'Raw', grade: null, condition: 'Near Mint' });
  assert.strictEqual(nm.price, 1100, 'Near Mint reads near_mint');
  assert.strictEqual(nm.basis, 'Ungraded, Near Mint: median of 12 sales over 90 days');
  assert.strictEqual((await price({ grader: 'Raw', condition: 'Lightly Played' })).price, 820);
  assert.strictEqual((await price({ grader: 'Raw', condition: 'Moderately Played' })).price, 610);
  assert.strictEqual((await price({ grader: null, condition: null })).price, 1100, 'no grader and no condition is a Near Mint raw copy');
  assert.strictEqual(calls.length, 4);
  // A condition with too few sales is refused, naming the conditions that have some.
  await refuses({ grader: 'Raw', condition: 'Heavily Played' }, 404,
    /No Heavily Played sales.*Conditions with sales: Near Mint, Lightly Played, Moderately Played\./, { spends: 1 });
  // Damaged is not a condition PokeInvest splits sales into: refused unasked.
  await refuses({ grader: 'Raw', condition: 'Damaged' }, 400, /not Damaged/);

  // No median for Near Mint on its own: every ungraded sale's median, said so. A
  // played copy gets no such fallback, since it would overvalue it.
  next = () => ({ data: { ...PI_CARD, ungraded: { ...PI_CARD.ungraded, by_condition: null } } });
  const any = await price({ grader: 'Raw', condition: 'Near Mint' });
  assert.strictEqual(any.price, 949.5);
  assert.strictEqual(any.basis, 'Ungraded, any condition: median of 32 sales over 90 days');
  await refuses({ grader: 'Raw', condition: 'Lightly Played' }, 404, /No Lightly Played sales on record at PokeInvest for Charizard\. Enter/, { spends: 1 });
  // No ungraded sales at all.
  next = () => ({ data: { ...PI_CARD, ungraded: null } });
  await refuses({ grader: 'Raw', condition: 'Near Mint' }, 404, /No Near Mint sales/, { spends: 1 });
  next = () => ({ data: PI_CARD });
  console.log('PASS: ungraded copies read their own condition');
}

async function lookups() {
  calls.length = 0;
  // Nothing to look the card up by: refused, and no call spent.
  await refuses({ tcgPlayerId: null }, 400, /TCGplayer product id/);
  await refuses({ tcgPlayerId: '' }, 400, /TCGplayer product id/);
  await refuses({ tcgPlayerId: 'base1-4' }, 400, /TCGplayer product id/);
  await refuses({ tcgPlayerId: 0 }, 400, /TCGplayer product id/);
  await refuses({ apiKey: '' }, 400, /No PokeInvest API key/);
  await refuses({ game: 'mtg' }, 400, /Pokémon/);
  await refuses({ grade: null }, 400, /numeric grade/);
  assert.strictEqual(calls.length, 0, 'not one of those spends a call');
  // The id as stored (an INTEGER column) or as text goes in the path as digits.
  await price({ tcgPlayerId: '42382' });
  assert.strictEqual(calls[0].url, '/api/prices/42382');

  // A bare number is also how PokeInvest writes its own ids. An answer for a
  // different TCGplayer product is a different card, and its price is refused.
  next = () => ({ data: { ...PI_CARD, tcgplayer_id: '99999', name: 'Pidgey' } });
  await refuses({}, 404, /different card \(Pidgey\)/, { spends: 1 });
  // The id as a number in the answer is the same product; none at all is taken
  // at its word.
  next = () => ({ data: { ...PI_CARD, tcgplayer_id: 42382 } });
  assert.strictEqual((await price({})).price, 26525);
  next = () => ({ data: { ...PI_CARD, tcgplayer_id: null } });
  assert.strictEqual((await price({})).price, 26525);

  // An answer that is not the documented card is not read as "no sales".
  next = () => ({ data: '<html><body>Gateway</body></html>' });
  await refuses({}, 502, /could not read/, { spends: 1 });
  next = () => ({ data: { error: 'something else' } });
  await refuses({}, 502, /could not read/, { spends: 1 });
  next = () => ({ data: PI_CARD });
  console.log('PASS: cards are looked up by TCGplayer product id, and only the card asked for is priced');
}

async function errors() {
  const failWith = (err) => { next = () => { throw err; }; };
  // 401 is a missing, unknown or used-up key at PokeInvest: a 403 here, with its
  // own words, because a 401 from Bindarr signs the user out.
  failWith(httpError(401, { error: 'monthly quota exhausted' }));
  await refuses({}, 403, /^PokeInvest refused the API key \(monthly quota exhausted\)\. Check it in Settings\.$/, { spends: 1 });
  failWith(httpError(401, '<html>401</html>'));
  await refuses({}, 403, /^PokeInvest refused the API key\. Check it in Settings\.$/, { spends: 1 });
  failWith(httpError(403, {}));
  await refuses({}, 403, /refused the API key/, { spends: 1 });
  failWith(httpError(429, {}));
  await refuses({}, 429, /used its calls for the month.*Enter the value by hand/, { spends: 1 });
  failWith(httpError(404, { error: 'card not found' }));
  await refuses({}, 404, /no record of this card \(TCGplayer product 42382\)/, { spends: 1 });
  failWith(httpError(400, { message: 'bad card id' }));
  await refuses({}, 400, /PokeInvest lookup failed: bad card id/, { spends: 1 });
  failWith(httpError(503, { error: 'maintenance' }));
  await refuses({}, 502, /PokeInvest lookup failed: maintenance/, { spends: 1 });
  failWith(httpError(500, '<html>' + 'x'.repeat(5000) + '</html>'));
  await refuses({}, 502, /^PokeInvest lookup failed: Request failed with status code 500$/, { spends: 1 });
  failWith(Object.assign(new Error('timeout of 15000ms exceeded'), { code: 'ECONNABORTED' }));
  await refuses({}, 502, /PokeInvest lookup failed: timeout/, { spends: 1 });
  next = () => ({ data: PI_CARD });
  console.log('PASS: every failure is worded for the user, and a rejected key is never a 401');
}

async function currencies() {
  assert.strictEqual((await price({})).currency, 'USD', 'no currency asked: dollars, labelled');
  assert.strictEqual((await price({ currency: 'USD' })).price, 26525, 'a dollar card is not converted');
  await refuses({ currency: 'EUR' }, 409, /no exchange rate/, { spends: 1 });
  await db.run(`INSERT INTO fx_rates (rate_date, currency, rate, fetched_at) VALUES ('2026-11-14', 'USD', 1.25, '2026-11-14T16:00:00Z')`);
  const euros = await price({ currency: 'EUR' });
  assert.strictEqual(euros.currency, 'EUR');
  assert.strictEqual(euros.price, 21220, '$26,525 at 1.25 USD per EUR');
  assert.deepStrictEqual(euros.quoted, { price: 26525, currency: 'USD' }, 'and it keeps what was quoted');
  assert.strictEqual(euros.basis, 'PSA 10: median of 4 sales over 90 days');
  console.log('PASS: sale prices are converted to the card\'s currency, or refused without a rate');
}

// --- Through the route: each account's choice of service ---------------------
let server;
let base;

async function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api', authenticateToken);
  app.use('/api', require('../src/routes/collection'));
  base = await new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

async function api(method, url, token, body) {
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function account(username, columns) {
  const id = (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token, graded_price_api_key, pokeinvest_api_key, graded_price_provider)
     VALUES (?, 'x', 'member', ?, ?, ?, ?)`,
    [username, `${username}-share`, columns.ppt || '', columns.pokeinvest || '', columns.provider ?? null]
  )).lastID;
  await db.run(`INSERT INTO sessions (user_id, token, expires_at) VALUES (?, ?, DATETIME('now', '+1 day'))`,
    [id, hashSessionToken(`${username}-token`)]);
  return { id, token: `${username}-token` };
}

const copy = async (user, cardId, grader, grade, condition = 'Near Mint') => (await db.run(
  `INSERT INTO collection (card_id, user_id, quantity, printing, condition, grader, grade, game) VALUES (?, ?, 1, 'Holofoil', ?, ?, ?, 'pokemon')`,
  [cardId, user.id, condition, grader, grade]
)).lastID;
const valueOf = (id) => db.get(`SELECT market_value, market_value_source FROM collection WHERE id = ?`, [id]);

async function providerChoice() {
  await startApp();
  await db.run(`INSERT INTO card_cache (id, name, set_id, set_name, number, game, price_trend, price_currency, tcgplayer_product_id)
                VALUES ('base1-4', 'Charizard', 'base1', 'Base Set', '4', 'pokemon', 300, 'USD', 42382)`);
  await db.run(`INSERT INTO card_cache (id, name, set_id, set_name, number, game, price_trend, price_currency)
                VALUES ('promo-x', 'Promo Pikachu', 'promo', 'Promos', 'X1', 'pokemon', 5, 'USD')`);

  // PokemonPriceTracker, stubbed: the id lookup answers one card.
  const pptCalls = [];
  const realPpt = gradedPrices.client.get;
  gradedPrices.client.get = async (url, config) => {
    pptCalls.push(config.headers.Authorization);
    return { data: { data: { name: 'Charizard', cardNumber: '4/102', ebay: { salesByGrade: { psa10: { count: 11, smartMarketPrice: { price: 12000 } } } } } } };
  };
  try {
    // Never chose: PokemonPriceTracker, as before PokeInvest existed.
    const ppt = await account('ppt-owner', { ppt: 'ppt-key', pokeinvest: 'unused-pi-key' });
    const pi = await account('pi-owner', { ppt: 'unused-ppt-key', pokeinvest: 'pi-key', provider: 'pokeinvest' });
    const pptSlab = await copy(ppt, 'base1-4', 'PSA', 10);
    const pptRaw = await copy(ppt, 'base1-4', 'Raw', null);
    const piSlab = await copy(pi, 'base1-4', 'PSA', 10);
    const piRaw = await copy(pi, 'base1-4', 'Raw', null, 'Lightly Played');
    const piNoId = await copy(pi, 'promo-x', 'Raw', null);
    calls.length = 0;

    let res = await api('POST', `/api/collection/${pptSlab}/market-value/fetch`, ppt.token);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body, { market_value: 12000, source: 'pokemonpricetracker', basis: 'PSA 10 eBay sales (11 sold)', currency: 'USD' });
    assert.deepStrictEqual(pptCalls, ['Bearer ppt-key'], 'the default account asks PokemonPriceTracker, with its own key');
    assert.strictEqual(calls.length, 0, 'and never PokeInvest');
    assert.deepStrictEqual({ ...(await valueOf(pptSlab)) }, { market_value: 12000, market_value_source: 'pokemonpricetracker' });

    // PokemonPriceTracker prices slabs only, as before: refused unasked.
    res = await api('POST', `/api/collection/${pptRaw}/market-value/fetch`, ppt.token);
    assert.strictEqual(res.status, 400);
    assert.match(res.body.error, /not graded/);
    assert.strictEqual(pptCalls.length + calls.length, 1, 'no call spent on it');

    // The PokeInvest account: its slab, with its own key, one request.
    res = await api('POST', `/api/collection/${piSlab}/market-value/fetch`, pi.token);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body, { market_value: 26525, source: 'pokeinvest', basis: 'PSA 10: median of 4 sales over 90 days', currency: 'USD' });
    assert.deepStrictEqual(calls, [{ url: '/api/prices/42382', key: 'pi-key' }]);
    assert.strictEqual(pptCalls.length, 1, 'PokemonPriceTracker is not asked for it');
    assert.deepStrictEqual({ ...(await valueOf(piSlab)) }, { market_value: 26525, market_value_source: 'pokeinvest' });

    // ...and an ungraded copy, at its own condition.
    res = await api('POST', `/api/collection/${piRaw}/market-value/fetch`, pi.token);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.market_value, 820);
    assert.strictEqual(res.body.basis, 'Ungraded, Lightly Played: median of 9 sales over 90 days');
    assert.deepStrictEqual({ ...(await valueOf(piRaw)) }, { market_value: 820, market_value_source: 'pokeinvest' });

    // A press is a fresh request every time: nothing cached hides a new price.
    next = () => ({ data: { ...PI_CARD, ungraded: { ...PI_CARD.ungraded, by_condition: { ...PI_CARD.ungraded.by_condition, lightly_played: { median_usd: 845, sales: 10, window_days: 90 } } } } });
    res = await api('POST', `/api/collection/${piRaw}/market-value/fetch`, pi.token);
    assert.strictEqual(res.body.market_value, 845);
    assert.strictEqual(calls.length, 3, 'one request per press');
    next = () => ({ data: PI_CARD });

    // A card with no TCGplayer product id: refused before a call, value untouched.
    res = await api('POST', `/api/collection/${piNoId}/market-value/fetch`, pi.token);
    assert.strictEqual(res.status, 400);
    assert.match(res.body.error, /TCGplayer product id/);
    assert.strictEqual(calls.length, 3);
    assert.strictEqual((await valueOf(piNoId)).market_value, null);

    // A rejected key reaches the app as a 403: a 401 would sign the user out.
    next = () => { throw httpError(401, { error: 'unknown key' }); };
    res = await api('POST', `/api/collection/${piSlab}/market-value/fetch`, pi.token);
    assert.strictEqual(res.status, 403);
    assert.match(res.body.error, /PokeInvest refused the API key \(unknown key\)/);
    assert.notStrictEqual(res.body.code, 'session_expired');
    assert.strictEqual((await valueOf(piSlab)).market_value, 26525, 'a failed fetch leaves the stored value alone');
    next = () => ({ data: PI_CARD });

    // Another account's copy is not there to be priced.
    res = await api('POST', `/api/collection/${pptSlab}/market-value/fetch`, pi.token);
    assert.strictEqual(res.status, 404);

    // The choice is the account's own, made in Settings: switched, the same
    // copy is asked of PokeInvest with that account's PokeInvest key.
    const switched = await api('PUT', '/api/auth/settings', ppt.token, { graded_price_provider: 'pokeinvest' });
    assert.strictEqual(switched.status, 200);
    assert.strictEqual(switched.body.user.graded_price_provider, 'pokeinvest');
    calls.length = 0;
    res = await api('POST', `/api/collection/${pptRaw}/market-value/fetch`, ppt.token);
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.market_value, 1100, 'now an ungraded copy is priced too');
    assert.deepStrictEqual(calls, [{ url: '/api/prices/42382', key: 'unused-pi-key' }]);
    // And back to the default.
    await api('PUT', '/api/auth/settings', ppt.token, { graded_price_provider: null });
    res = await api('POST', `/api/collection/${pptRaw}/market-value/fetch`, ppt.token);
    assert.strictEqual(res.status, 400, 'PokemonPriceTracker again, which prices slabs only');
    assert.strictEqual(calls.length, 1);
  } finally {
    gradedPrices.client.get = realPpt;
  }
  console.log('PASS: each account\'s choice decides the service, its key and what can be priced');
}

async function main() {
  await db.initDb();
  await gradeMapping();
  await rawPrices();
  await lookups();
  await errors();
  await currencies();
  await providerChoice();
  console.log('PASS: pokeinvest.test.js');
}

main()
  .then(() => { process.exitCode = 0; })
  .catch((e) => { console.error('FAIL:', e.stack || e.message); process.exitCode = 1; })
  .finally(async () => {
    pokeinvestApi.client.get = realGet;
    if (server && server.listening) await new Promise(r => server.close(r));
    await new Promise(r => { try { db.dbConnection.close(() => r()); } catch { r(); } });
    for (const s of ['', '-wal', '-shm']) { try { fs.unlinkSync(tmpDb + s); } catch { /* gone */ } }
  });
