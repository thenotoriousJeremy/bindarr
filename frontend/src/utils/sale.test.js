import test from 'node:test';
import assert from 'node:assert/strict';
import { gainOnPaid, readAmount, saleRequest, saleTotals, signedAmount, splitTotal } from './sale.js';

test('a typed amount is a number from 0 to a billion, to the cent, or nothing', () => {
  assert.equal(readAmount('12'), 12);
  assert.equal(readAmount(' 12.5 '), 12.5);
  assert.equal(readAmount('12,50'), 12.5, 'a decimal comma reads as a point');
  assert.equal(readAmount('.5'), 0.5);
  assert.equal(readAmount('0'), 0, 'giving a card away in a lot is a price');
  assert.equal(readAmount('3.333'), 3.33);
  assert.equal(readAmount(7.25), 7.25, 'a number as it is');
  for (const bad of ['', '   ', '-1', 'abc', '1e5', '1.2.3', '1,234.56', null, undefined, NaN, -2, 2e9]) {
    assert.equal(readAmount(bad), null, `${String(bad)} is not an amount`);
  }
});

// The server's own cases (backend/test/splitprice.test.js), so the preview a
// screen shows is the split the server records.
test('a total splits like the server splits it: by weight, to the cent, adding up exactly', () => {
  assert.deepEqual(splitTotal([10, 8.5, 0], 37), [20, 17, 0]);
  assert.deepEqual(splitTotal([0, 0, 0], 10), [3.33, 3.33, 3.34], 'nothing has a value: evenly, the cent to the last');
  assert.deepEqual(splitTotal([], 10), []);
  const many = splitTotal(Array.from({ length: 200 }, () => 1), 5);
  assert.equal(Math.round(many.reduce((s, x) => s + x, 0) * 100), 500);
  assert.ok(many.every(x => x >= 0), 'no share below zero');
  const uneven = splitTotal([1, 2, 3], 1);
  assert.equal(Math.round(uneven.reduce((s, x) => s + x, 0) * 100), 100);
  assert.deepEqual(uneven, [0.17, 0.33, 0.5]);
});

test('a sale adds up to what it fetched less what it cost, counting copies with no price paid apart', () => {
  assert.deepEqual(saleTotals([{ price: 12, cost: 2 }, { price: 5.5, cost: null }]),
    { copies: 2, proceeds: 17.5, cost: 2, gain: 15.5, unknownCost: 1 });
  assert.deepEqual(saleTotals([{ price: 4, cost: 1, copies: 2 }, { price: 0.1, cost: 0.2 }]),
    { copies: 3, proceeds: 8.1, cost: 2.2, gain: 5.9, unknownCost: 0 }, 'added in cents: no 5.8999999');
  assert.deepEqual(saleTotals([{ price: null, cost: 3 }]), { copies: 1, proceeds: 0, cost: 3, gain: -3, unknownCost: 0 });
  assert.deepEqual(saleTotals([]), { copies: 0, proceeds: 0, cost: 0, gain: 0, unknownCost: 0 });
  assert.deepEqual(saleTotals([{ cost: 2 }, { cost: null, copies: 2 }], 30), { copies: 3, proceeds: 30, cost: 2, gain: 28, unknownCost: 2 },
    'a sale priced by its total');
});

test('a sale\'s request: every copy priced, or one total; a contact, a typed buyer, or nobody', () => {
  const items = [{ type: 'card', id: 4, quantity: 1 }, { type: 'sealed', id: 9, quantity: 1 }];
  assert.deepEqual(saleRequest({ items, pricing: 'total', total: '25', buyerName: '  Pat  ', message: ' eBay ' }), {
    transaction_type: 'sale',
    given_items: [{ type: 'card', id: 4, quantity: 1 }, { type: 'sealed', id: 9, quantity: 1 }],
    sale_total: 25,
    contact_name: 'Pat',
    message: 'eBay',
  });
  assert.deepEqual(saleRequest({ items, pricing: 'each', prices: { 'card:4': '5', 'sealed:9': '20,5' }, contactId: '3', buyerName: 'ignored' }), {
    transaction_type: 'sale',
    given_items: [{ type: 'card', id: 4, quantity: 1, sale_price: 5 }, { type: 'sealed', id: 9, quantity: 1, sale_price: 20.5 }],
    contact_id: 3,
  }, 'a saved contact wins over a typed name');
  assert.equal(saleRequest({ items, pricing: 'each', prices: { 'card:4': '5' } }), null, 'a copy without a price');
  assert.equal(saleRequest({ items, pricing: 'total', total: '' }), null, 'no total');
  assert.equal(saleRequest({ items: [], pricing: 'total', total: '5' }), null, 'nothing sold');
  assert.equal(saleRequest({ items: [{ type: 'card', id: 4, quantity: 3 }], pricing: 'total', total: '0' }).given_items[0].quantity, 3);
});

test('a gain reads with its sign', () => {
  const format = (n) => `$${n.toFixed(2)}`;
  assert.equal(signedAmount(15.5, format), '+$15.50');
  assert.equal(signedAmount(-3, format), '−$3.00');
  assert.equal(signedAmount(0, format), '$0.00');
});

test('how far ahead: only the copies with a price paid and a price got', () => {
  assert.deepEqual(gainOnPaid([{ price: 5.41, cost: 4 }, { price: 4, cost: '3.10', copies: 2 }, { price: 2.59, cost: null }, { price: null, cost: 9 }]), { gain: 3.21, copies: 3 });
  assert.deepEqual(gainOnPaid([]), { gain: 0, copies: 0 });
});

test('a sale made on another day says which', () => {
  const sale = { items: [{ type: 'card', id: 1 }], pricing: 'total', total: '5' };
  assert.equal(saleRequest({ ...sale, soldOn: '2026-12-20' }).sold_on, '2026-12-20');
  assert.ok(!('sold_on' in saleRequest(sale)));
});
