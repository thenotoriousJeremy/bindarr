// Sales recorded as outside deals (routes/externalTransfers.js, transaction_type
// 'sale') and the realized gain they add up to (utils/sales.js, routes/stats.js).
//
//   - a sale gives copies (cards or sealed units) and receives nothing; its buyer is
//     a saved contact, a name typed for it, or nobody;
//   - it is priced per item, or by a total split across the copies by what each is
//     worth to its owner: by condition at the owner's own shares, nothing for a
//     proxy, currencies compared at the day's rate;
//   - each copy's line keeps what it fetched beside what it cost, the deal history
//     adds them up, and a copy with no price paid counts in full and says so;
//   - sold copies leave through the trash as 'sold', and an Undo takes the sale back:
//     the deal says the copies returned, and the realized gain stops counting them;
//   - /stats and /stats/networth report the realized gain under the rule the
//     unrealized one follows (amounts only in the currency asked for);
//   - the account backup carries the sale prices across a restore.
//
// The real routers behind the real session gate (middleware/auth.js), over a
// throwaway database, so a member's valuation settings reach the routes the way
// they do in the app.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-external-sales-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const { authenticateToken } = require('../src/middleware/auth');
const { hashSessionToken } = require('../src/utils/authHelpers');

let server;

async function cleanup() {
  if (server) {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

function startApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api', authenticateToken);
  app.use('/api/collection/trash', require('../src/routes/trash'));
  app.use('/api', require('../src/routes/collection'));
  app.use('/api', require('../src/routes/stats'));
  app.use('/api', require('../src/routes/sealed'));
  app.use('/api', require('../src/routes/externalTransfers'));
  app.use('/api', require('../src/routes/backup'));
  return new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

const tokens = new Map();
async function addUser(name) {
  const id = (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`,
    [name, `share-${name}-${process.pid}`]
  )).lastID;
  const token = `session-${name}-${process.pid}`;
  await db.run(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, DATETIME('now', '+1 day'))`, [hashSessionToken(token), id]);
  tokens.set(id, token);
  return id;
}

let base;
async function request(userId, method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.get(userId)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}

// The status, and for a refusal the stable code beside the message.
async function expect(promise, status, label, code) {
  const res = await promise;
  assert.strictEqual(res.status, status, `${label}: ${res.status} ${res.text}`);
  if (code) assert.strictEqual(res.body.code, code, `${label}: ${res.text}`);
  return res.body;
}

let cardCount = 0;
async function addCard({ name = 'Card', game = 'pokemon', price = null, currency = 'USD' } = {}) {
  const id = `sale-card-${++cardCount}-${process.pid}`;
  await db.run(
    `INSERT INTO card_cache (id, name, printed_name, set_name, number, image_url, game, price_trend, price_currency, language)
     VALUES (?, ?, ?, 'Sale Set', ?, 'card.png', ?, ?, ?, 'English')`,
    [id, name, name, String(cardCount), game, price, currency]
  );
  return id;
}

async function addCopy(userId, cardId, { paid = null, condition = 'Near Mint', proxy = 0, game = 'pokemon', quantity = 1 } = {}) {
  return (await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, purchase_price, condition, proxy, game)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [cardId, userId, quantity, paid, condition, proxy, game]
  )).lastID;
}

// A copy of a new card: its market price, what was paid, and anything else.
async function copyOf(userId, { price, paid = null, ...rest } = {}) {
  return addCopy(userId, await addCard({ price, game: rest.game, currency: rest.currency, name: rest.name }), { paid, ...rest });
}

const givenLines = (transaction) => transaction.items.filter(item => item.direction === 'given');
const salePricesOf = (transaction) => givenLines(transaction).map(item => item.sale_price);
const exists = async (id) => !!(await db.get(`SELECT 1 FROM collection WHERE id = ?`, [id]));
const dealCount = async (userId) => (await db.get(`SELECT COUNT(*) AS n FROM external_transactions WHERE user_id = ?`, [userId])).n;

async function main() {
  await db.initDb();
  const owner = await addUser('seller');
  const other = await addUser('neighbour');
  base = await startApp();
  const sell = (body) => request(owner, 'POST', '/api/transfers/external', { transaction_type: 'sale', ...body });
  const card = (id, extra = {}) => ({ type: 'card', id, ...extra });

  try {
    // --- priced per item, no buyer named ------------------------------------------
    const alpha = await copyOf(owner, { price: 10, paid: 2 });
    const beta = await copyOf(owner, { price: 4 });
    const first = await expect(sell({
      given_items: [card(alpha, { sale_price: 12 }), card(beta, { sale_price: '5.50' })],
      message: 'Sold at the league',
    }), 201, 'a sale priced per card');
    const s1 = first.transaction;
    assert.strictEqual(s1.transaction_type, 'sale');
    assert.strictEqual(s1.contact_name, '', 'no buyer named');
    assert.strictEqual(s1.sale_total, 17.5, 'the sale\'s total is what its copies fetched');
    assert.deepStrictEqual(salePricesOf(s1), [12, 5.5]);
    assert.deepStrictEqual(givenLines(s1).map(item => item.purchase_cost), [2, null]);
    assert.deepStrictEqual(givenLines(s1).map(item => item.returned), [false, false]);
    assert.deepStrictEqual(s1.sale, { sold: 2, proceeds: 17.5, cost: 2, gain: 15.5, unknown_cost: 1, returned: 0 },
      'a copy with no price paid counts its whole sale price, and is counted apart');
    assert.ok(first.trash_batch, 'the sold copies went to the trash, for an Undo');
    assert.ok(!(await exists(alpha)) && !(await exists(beta)), 'and left the collection');
    const events = await db.all(`SELECT entry_id, event, changes FROM collection_events WHERE entry_id IN (?, ?) ORDER BY entry_id`, [alpha, beta]);
    assert.deepStrictEqual(events.map(e => e.event), ['sold', 'sold'], 'their history says sold');
    assert.ok(events.every(e => JSON.parse(e.changes).trash_batch[1] === first.trash_batch));
    assert.ok((await db.all(`SELECT source_collection_id FROM external_transaction_items WHERE transaction_id = ?`, [s1.id]))
      .every(line => line.source_collection_id === null), 'the lines lose their link while the copies are gone');
    console.log('PASS: a sale priced per card records each price beside its cost, with no buyer named');

    // --- a total, split by what each copy is worth ---------------------------------
    const contact = (await expect(request(owner, 'POST', '/api/transfers/external/contacts', { name: 'Card Shop' }), 201, 'a contact')).contact;
    const nearMint = await copyOf(owner, { price: 10, paid: 5 });
    const played = await copyOf(owner, { price: 10, paid: 5, condition: 'Lightly Played' });
    const proxy = await copyOf(owner, { price: 10, paid: 1, proxy: 1 });
    const s2 = (await expect(sell({
      contact_id: contact.id,
      given_items: [card(nearMint), card(played), card(proxy)],
      sale_total: 37,
      sold_on: '2026-02-28',
    }), 201, 'a sale for a total')).transaction;
    assert.strictEqual(s2.completed_at, '2026-02-28 12:00:00', 'written down later, for the day it was made');
    assert.ok(s2.created_at > s2.completed_at);
    assert.ok(Math.abs(Date.parse(`${s1.completed_at}Z`) - Date.now()) < 60000, 'with no day named it is now');
    assert.strictEqual(s2.contact_name, 'Card Shop', 'a saved contact is the buyer');
    assert.deepStrictEqual(salePricesOf(s2), [20, 17, 0], 'Near Mint $10, Lightly Played 85% of it, a proxy nothing');
    assert.strictEqual(s2.sale_total, 37);
    assert.deepStrictEqual(s2.sale, { sold: 3, proceeds: 37, cost: 11, gain: 26, unknown_cost: 0, returned: 0 });

    // The owner's own valuation: by condition off, then their own shares. Saved the
    // way Settings saves them, and read back through the session gate.
    await expect(request(owner, 'PUT', '/api/auth/settings', { value_by_condition: false }), 200, 'valuing off');
    let me = (await expect(request(owner, 'GET', '/api/auth/me'), 200, 'the profile')).user;
    assert.strictEqual(me.value_by_condition, false, 'the profile reports what was saved');
    const flatA = await copyOf(owner, { price: 10, paid: 3 });
    const flatB = await copyOf(owner, { price: 10, paid: 3, condition: 'Lightly Played' });
    const s3 = (await expect(sell({
      contact_name: '  Someone at league  ',
      given_items: [card(flatA), card(flatB)],
      sale_total: 30,
    }), 201, 'a sale valued without condition')).transaction;
    assert.strictEqual(s3.contact_name, 'Someone at league', 'a buyer typed for the sale is kept as typed');
    assert.deepStrictEqual(salePricesOf(s3), [15, 15], 'not valued by condition, the two are worth the same');

    const shares = await expect(request(owner, 'PUT', '/api/auth/settings', {
      value_by_condition: true, condition_factors: { 'Lightly Played': 0.5 },
    }), 200, 'own shares');
    assert.strictEqual(shares.user.condition_factors['Lightly Played'], 0.5);
    me = (await expect(request(owner, 'GET', '/api/auth/me'), 200, 'the profile')).user;
    assert.deepStrictEqual([me.value_by_condition, me.condition_factors['Lightly Played'], me.condition_factors['Heavily Played']], [true, 0.5, 0.6],
      'the saved shares, the rest at their defaults');
    const halfA = await copyOf(owner, { price: 10 });
    const halfB = await copyOf(owner, { price: 10, condition: 'Lightly Played' });
    const s4 = (await expect(sell({ given_items: [card(halfA), card(halfB)], sale_total: 30 }), 201, 'own shares')).transaction;
    assert.deepStrictEqual(salePricesOf(s4), [20, 10], 'a Lightly Played copy at the owner\'s 50%');
    await expect(request(owner, 'PUT', '/api/auth/settings', { condition_factors: null }), 200, 'shares back to the defaults');

    // Quoted in two currencies: compared at the day's rate. 10 EUR is 12.50 USD here.
    await db.run(`INSERT INTO fx_rates (rate_date, currency, rate) VALUES ('2026-11-27', 'USD', 1.25)`);
    const euro = await copyOf(owner, { price: 10, currency: 'EUR' });
    const dollar = await copyOf(owner, { price: 12.5, currency: 'USD' });
    const s5 = (await expect(sell({ given_items: [card(euro), card(dollar)], sale_total: 10 }), 201, 'two currencies')).transaction;
    assert.deepStrictEqual(salePricesOf(s5), [5, 5], '10 EUR and 12.50 USD are worth the same');

    // Nothing has a value: an even split, to the cent.
    const bare = [await copyOf(owner, {}), await copyOf(owner, {}), await copyOf(owner, {})];
    const s6 = (await expect(sell({ given_items: bare.map(id => card(id)), sale_total: 10 }), 201, 'no values')).transaction;
    assert.deepStrictEqual(salePricesOf(s6), [3.33, 3.33, 3.34]);
    assert.strictEqual(s6.sale_total, 10);
    console.log('PASS: a sale\'s total is split by what each copy is worth to its owner');

    // --- some copies of an entry, a sealed unit, and an entry named twice ------------
    const stack = await copyOf(owner, { price: 2, paid: 1, quantity: 3 });
    const pack = await db.run(
      `INSERT INTO sealed_purchases (user_id, product_name, sealed_type, game, quantity, unit_price, market_value)
       VALUES (?, 'Sale Booster Box', 'Booster Box', 'pokemon', 2, 20, 30)`,
      [owner]
    );
    const unit = (await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [pack.lastID])).lastID;
    await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [pack.lastID]);
    const s7 = (await expect(sell({
      given_items: [card(stack, { sale_price: 4 }), { type: 'sealed', id: unit, sale_price: 45 }, card(stack, { sale_price: 3 })],
    }), 201, 'some copies of an entry, and a sealed unit')).transaction;
    assert.deepStrictEqual(salePricesOf(s7), [4, 3, 45], 'an entry named twice keeps each line\'s price');
    assert.deepStrictEqual(s7.sale, { sold: 3, proceeds: 52, cost: 22, gain: 30, unknown_cost: 0, returned: 0 });
    assert.strictEqual((await db.get(`SELECT quantity FROM collection WHERE id = ?`, [stack])).quantity, 1, 'one copy stays');
    assert.deepStrictEqual(givenLines(s7).map(item => item.returned), [false, false, false],
      'the lines name the copies that left, not the one that stayed');
    assert.ok(!(await db.get(`SELECT 1 FROM sealed_units WHERE id = ?`, [unit])), 'the sealed unit left');
    assert.strictEqual((await db.get(`SELECT quantity FROM sealed_purchases WHERE id = ?`, [pack.lastID])).quantity, 1);
    console.log('PASS: a sale takes some copies of an entry, and sealed product, each at its own price');

    // --- refusals ---------------------------------------------------------------------
    const keep = await copyOf(owner, { price: 5, paid: 1 });
    const theirs = await copyOf(other, { price: 5 });
    const theirContact = (await expect(request(other, 'POST', '/api/transfers/external/contacts', { name: 'Their Shop' }), 201, 'their contact')).contact;
    const before = await dealCount(owner);
    const refusals = [
      [{ given_items: [card(keep, { sale_price: 1 })], received_items: [{ type: 'card', card_id: await addCard(), game: 'pokemon' }] }, 400, 'a sale receiving something', 'invalid'],
      [{ given_items: [], sale_total: 5 }, 400, 'a sale of nothing', 'invalid'],
      [{ given_items: [card(keep, { sale_price: 1 })], sale_total: 5 }, 400, 'both a total and prices', 'invalid'],
      [{ given_items: [card(keep, { sale_price: 1 }), card(alpha)] }, 400, 'an item with no price', 'invalid'],
      [{ given_items: [card(keep)] }, 400, 'no price at all', 'invalid'],
      [{ given_items: [card(keep, { sale_price: -1 })] }, 400, 'a negative price', 'invalid'],
      [{ given_items: [card(keep, { sale_price: 'lots' })] }, 400, 'a price that is not a number', 'invalid'],
      [{ given_items: [card(keep)], sale_total: 1e12 }, 400, 'an absurd total', 'invalid'],
      [{ given_items: [card(keep)], sale_total: 5, contact_name: 'x'.repeat(101) }, 400, 'too long a buyer', 'invalid'],
      [{ given_items: [card(keep)], sale_total: 5, contact_id: theirContact.id }, 404, 'someone else\'s contact', 'not_found'],
      [{ given_items: [card(theirs)], sale_total: 5 }, 404, 'someone else\'s copy', 'not_found'],
      [{ given_items: [card(keep)], sale_total: 5, contact_id: 'abc' }, 400, 'a contact id that is not one', 'invalid'],
      [{ given_items: [card(keep)], sale_total: 5, sold_on: '2026-02-30' }, 400, 'a day there is not', 'invalid'],
      [{ given_items: [card(keep)], sale_total: 5, sold_on: 'yesterday' }, 400, 'a day in words', 'invalid'],
      [{ given_items: [card(keep)], sale_total: 5, sold_on: '2999-01-01' }, 400, 'a day to come', 'invalid'],
    ];
    for (const [body, status, label, code] of refusals) await expect(sell(body), status, label, code);
    await expect(request(owner, 'POST', '/api/transfers/external', {
      transaction_type: 'gift', contact_id: contact.id, given_items: [card(keep)], sale_total: 5,
    }), 400, 'a gift with a price', 'invalid');
    await expect(request(owner, 'POST', '/api/transfers/external', {
      transaction_type: 'gift', given_items: [card(keep)],
    }), 400, 'a gift still needs its contact', 'invalid');
    await expect(request(owner, 'POST', '/api/transfers/external', {
      transaction_type: 'auction', contact_id: contact.id, given_items: [card(keep)],
    }), 400, 'a type there is not', 'invalid');

    // Copies a checked-out deck holds stay where they are.
    const held = await copyOf(owner, { price: 5 });
    const deck = (await db.run(`INSERT INTO decks (user_id, name, game, checked_out) VALUES (?, 'League Deck', 'pokemon', 1)`, [owner])).lastID;
    const heldCard = (await db.get(`SELECT card_id FROM collection WHERE id = ?`, [held])).card_id;
    await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, ?, 1)`, [deck, heldCard]);
    await db.run(`INSERT INTO deck_allocations (entry_id, deck_id, card_id, quantity) VALUES (?, ?, ?, 1)`, [held, deck, heldCard]);
    const deckRefusal = await expect(sell({ given_items: [card(keep), card(held)], sale_total: 5 }), 409, 'copies a deck holds', 'deck_allocated');
    assert.deepStrictEqual(deckRefusal.decks, ['League Deck']);

    assert.strictEqual(await dealCount(owner), before, 'a refused sale records nothing');
    assert.ok(await exists(keep) && await exists(held) && await exists(theirs), 'and moves nothing');
    await expect(request(owner, 'POST', '/api/transfers/external', {
      transaction_type: 'sale', given_items: [card(keep)], sale_total: 5,
    }, ), 201, 'the same copy sells once it is asked properly');
    console.log('PASS: a sale is refused when it receives anything, lacks prices, or names what is not the seller\'s');

    // --- Undo takes a sale back -------------------------------------------------------
    const restored = await expect(request(owner, 'POST', `/api/collection/trash/${first.trash_batch}/restore`), 200, 'Undo');
    assert.strictEqual(restored.restored, 2);
    assert.ok(await exists(alpha) && await exists(beta), 'the sold copies are back, under their own ids');
    const lines = await db.all(`SELECT source_collection_id FROM external_transaction_items WHERE transaction_id = ? ORDER BY id`, [s1.id]);
    assert.deepStrictEqual(lines.map(line => line.source_collection_id), [alpha, beta], 'and the deal\'s lines point at them again');
    const list = (await expect(request(owner, 'GET', '/api/transfers/external?limit=100'), 200, 'the deals')).transactions;
    const undone = list.find(item => item.id === s1.id);
    assert.deepStrictEqual(givenLines(undone).map(item => item.returned), [true, true], 'the deal says they came back');
    assert.deepStrictEqual(undone.sale, { sold: 0, proceeds: 0, cost: 0, gain: 0, unknown_cost: 0, returned: 2 });
    assert.strictEqual(undone.sale_total, 17.5, 'what the sale was recorded at stays on record');
    assert.ok(list.filter(item => item.transaction_type !== 'sale').every(item => !('sale' in item)), 'only a sale has takings');
    console.log('PASS: Undo takes a sale back: the copies return and the deal stops counting them');

    // --- realized gains ---------------------------------------------------------------
    const sales = list.filter(item => item.transaction_type === 'sale');
    const sum = (field) => Math.round(sales.reduce((total, item) => total + item.sale[field] * 100, 0)) / 100;
    const expected = { sold: sum('sold'), proceeds: sum('proceeds'), cost: sum('cost'), gain: sum('gain'), unknownCost: sum('unknown_cost') };
    assert.strictEqual(expected.sold, 3 + 2 + 2 + 2 + 3 + 3 + 1, 'every copy sold and not taken back');
    const stats = await expect(request(owner, 'GET', '/api/stats?currency=USD'), 200, 'the dashboard');
    assert.deepStrictEqual(stats.summary.realized, expected, 'the dashboard adds up the deals');
    const networth = await expect(request(owner, 'GET', '/api/stats/networth?currency=USD'), 200, 'net worth');
    assert.deepStrictEqual([networth.realizedGain, networth.proceeds, networth.soldCount], [expected.gain, expected.proceeds, expected.sold]);
    assert.ok(typeof networth.gain === 'number', 'beside the unrealized gain');

    // One game: a Magic card sold beside all the Pokémon.
    const magic = await copyOf(owner, { price: 3, paid: 1, game: 'mtg', name: 'Opt' });
    await expect(sell({ given_items: [card(magic, { sale_price: 4 })] }), 201, 'a Magic card sold');
    const mtg = await expect(request(owner, 'GET', '/api/stats?currency=USD&game=mtg'), 200, 'Magic only');
    assert.deepStrictEqual(mtg.summary.realized, { sold: 1, proceeds: 4, cost: 1, gain: 3, unknownCost: 0 });
    const mtgWorth = await expect(request(owner, 'GET', '/api/stats/networth?currency=USD&game=mtg'), 200, 'Magic net worth');
    assert.deepStrictEqual([mtgWorth.realizedGain, mtgWorth.proceeds, mtgWorth.soldCount], [3, 4, 1]);

    // Sale and purchase prices carry no currency: in one the value cannot be put in,
    // the amounts are not reported, as the unrealized gain is not. The count is.
    const yen = await expect(request(owner, 'GET', '/api/stats?currency=JPY'), 200, 'a currency with no rate');
    assert.strictEqual(yen.summary.roi.abs, null);
    assert.deepStrictEqual(yen.summary.realized, { sold: expected.sold + 1, proceeds: null, cost: null, gain: null, unknownCost: expected.unknownCost });
    const yenWorth = await expect(request(owner, 'GET', '/api/stats/networth?currency=JPY'), 200, 'net worth with no rate');
    assert.deepStrictEqual([yenWorth.realizedGain, yenWorth.proceeds, yenWorth.soldCount], [null, null, expected.sold + 1]);
    const nobody = await expect(request(other, 'GET', '/api/stats?currency=USD'), 200, 'someone who sold nothing');
    assert.deepStrictEqual(nobody.summary.realized, { sold: 0, proceeds: 0, cost: 0, gain: 0, unknownCost: 0 });
    console.log('PASS: the dashboard and net worth report the realized gain, by game, in the currency asked for');

    // --- the sales on their own, and in a line -----------------------------------------
    const gone = await copyOf(other, { price: 1 });
    await expect(request(other, 'POST', '/api/transfers/external/contacts', { name: 'Gary' }), 201, 'their contact');
    const gary = (await expect(request(other, 'GET', '/api/transfers/external/contacts'), 200, 'contacts')).contacts[0];
    assert.strictEqual(gary.deals, 0);
    const none = { sales: 0, sold: 0, proceeds: 0, gain: 0 };
    assert.deepStrictEqual(await expect(request(other, 'GET', '/api/transfers/external/sales'), 200, 'nothing sold'), none);
    await expect(request(other, 'POST', '/api/transfers/external', { transaction_type: 'gift', contact_id: gary.id, given_items: [card(gone)] }), 201, 'a gift');
    const [old, late] = [await copyOf(other, { price: 5, paid: 2 }), await copyOf(other, { price: 5, paid: 1 })];
    const sold = [];
    for (const id of [old, late]) {
      sold.push(await expect(request(other, 'POST', '/api/transfers/external', { transaction_type: 'sale', contact_id: gary.id, given_items: [card(id, { sale_price: 6 })] }), 201, 'a sale'));
    }
    await db.run("UPDATE external_transactions SET completed_at = '2020-06-01 12:00:00' WHERE id = ?", [sold[0].transaction.id]);
    const types = async (query) => (await expect(request(other, 'GET', `/api/transfers/external${query}`), 200, query)).transactions.map(deal => deal.transaction_type);
    assert.deepStrictEqual(await types(''), ['sale', 'sale', 'gift']);
    assert.deepStrictEqual(await types('?type=sale'), ['sale', 'sale']);
    assert.deepStrictEqual(await types('?type=deal'), ['gift']);
    const firstPage = await expect(request(other, 'GET', '/api/transfers/external?type=sale&limit=1'), 200, 'a page of sales');
    assert.deepStrictEqual(await types(`?type=sale&limit=1&cursor=${firstPage.next_cursor}`), ['sale']);
    await expect(request(other, 'GET', '/api/transfers/external?type=constructor'), 400, 'an unknown type');
    assert.deepStrictEqual(await expect(request(other, 'GET', '/api/transfers/external/sales'), 200, 'all of them'), { sales: 2, sold: 2, proceeds: 12, gain: 9 });
    assert.deepStrictEqual(await expect(request(other, 'GET', '/api/transfers/external/sales?since=2021-01-01T00:00:00.000Z'), 200, 'since a day'),
      { sales: 2, sold: 1, proceeds: 6, gain: 5 }, 'every sale is counted, the money only from then on');
    await expect(request(other, 'GET', '/api/transfers/external/sales?since=soon'), 400, 'no time');
    await expect(request(other, 'POST', `/api/collection/trash/${sold[1].trash_batch}/restore`), 200, 'taken back');
    assert.strictEqual((await expect(request(other, 'GET', '/api/transfers/external/sales?since=2021-01-01T00:00:00.000Z'), 200, 'after')).proceeds, 0);
    assert.strictEqual((await expect(request(other, 'GET', '/api/transfers/external/contacts'), 200, 'contacts')).contacts[0].deals, 3, 'how many deals there were with somebody');
    console.log('PASS: sales can be asked for on their own, and added up since a day');

    // --- the account backup carries the sales -------------------------------------------
    const ownRealized = (await expect(request(owner, 'GET', '/api/stats?currency=USD'), 200, 'before')).summary.realized;
    const file = await expect(request(owner, 'GET', '/api/backup'), 200, 'the backup');
    const fileSale = file.data.external_transactions.find(deal => deal.id === s2.id);
    assert.strictEqual(fileSale.sale_total, 37, 'the file has each sale\'s total');
    assert.deepStrictEqual(file.data.external_transaction_items.filter(line => line.transaction_id === s2.id).map(line => line.sale_price), [20, 17, 0],
      'and each copy\'s price');
    const result = await expect(request(other, 'POST', '/api/backup/restore', { backup: file }), 200, 'restored into another account');
    assert.strictEqual(result.external_deals, file.data.external_transactions.length);
    const theirDeals = (await expect(request(other, 'GET', '/api/transfers/external?limit=100'), 200, 'their deals')).transactions;
    const mine = (await expect(request(owner, 'GET', '/api/transfers/external?limit=100'), 200, 'my deals')).transactions;
    const shape = (deals) => deals.map(deal => [deal.transaction_type, deal.contact_name, deal.sale_total, deal.sale || null,
      deal.items.map(item => [item.direction, item.sale_price, item.purchase_cost, item.returned ?? null])]);
    assert.deepStrictEqual(shape(theirDeals), shape(mine), 'the deals come back with their prices, and with what was taken back');
    const theirRealized = (await expect(request(other, 'GET', '/api/stats?currency=USD'), 200, 'their dashboard')).summary.realized;
    assert.deepStrictEqual(theirRealized, ownRealized, 'so the realized gain survives a restore');
    assert.deepStrictEqual((await expect(request(owner, 'GET', '/api/stats?currency=USD'), 200, 'after')).summary.realized, ownRealized,
      'and the account the file came from keeps its own');
    console.log('PASS: the account backup carries each sale\'s prices across a restore');
  } finally {
    await cleanup();
  }
}

main().catch(async (error) => {
  console.error(error);
  await cleanup();
  process.exitCode = 1;
});
