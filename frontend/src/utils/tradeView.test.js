import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceAt, foldItems, namesOf, openTrades, sidesOf, tradesPage, weigh, worthOf, yearStart } from './tradeView.js';

const FX = { base: 'EUR', rates: { EUR: 1, USD: 2 }, date: '2026-12-01' };
const line = (from, name, value, more = {}) => ({ from_user_id: from, item_type: 'card', source_collection_id: name.length * 10 + from, quantity: 1, value, value_currency: value ? 'USD' : null, item_snapshot: { name }, ...more });

test('an offer has two sides, and copies of one thing are one line', () => {
  const offer = { items: [line(1, 'Eevee', 2), line(1, 'Eevee', 2), line(2, 'Mew', 5), line(null, 'Gone', 1)] };
  const { give, get } = sidesOf(offer, 1);
  assert.deepEqual(give.map(item => [item.item_snapshot.name, item.quantity]), [['Eevee', 2]]);
  const t = (key, { count, item } = {}) => `${count}x ${item}`;
  assert.deepEqual(namesOf(get, t), ['Mew', 'Gone'], 'whose account is gone still gave it');
  assert.deepEqual(namesOf(give, t), ['2x Eevee']);
  assert.equal(offer.items[0].quantity, 1, 'the offer itself is left alone');
  const gone = (printing) => ({ item_type: 'card', source_collection_id: null, item_snapshot: { card_id: 'x', printing } });
  assert.equal(foldItems([gone('Normal'), gone('Normal'), gone('Holofoil')]).length, 2, 'a copy that is no longer there goes by what it was');
  const pack = (name) => ({ item_type: 'sealed', source_sealed_unit_id: 1, item_snapshot: { product_name: name } });
  assert.deepEqual(foldItems([pack('A'), pack('A'), pack('B')]).map(item => item.quantity), [2, 1]);
});

test('what a line is worth: the offer\'s own value, a copy\'s price or a sealed product\'s value', () => {
  assert.deepEqual(worthOf(line(1, 'Mew', 5), 'EUR'), { amount: 5, currency: 'USD' });
  assert.equal(worthOf(line(1, 'Mew', null), 'EUR'), null);
  assert.deepEqual(worthOf({ type: 'card', price_trend: 3, price_currency: 'EUR' }, 'USD'), { amount: 3, currency: 'EUR' });
  assert.deepEqual(worthOf({ type: 'sealed', market_value: 40 }, 'EUR'), { amount: 40, currency: 'EUR' }, 'typed, so in the reader\'s currency');
  assert.deepEqual(worthOf({ item_type: 'sealed', item_snapshot: { market_value: 40, market_value_source: 'tcgcsv' } }, 'EUR'), { amount: 40, currency: 'USD' });
});

test('who comes out ahead, only when it can be said', () => {
  const sum = weigh({ give: [line(1, 'Eevee', 2, { quantity: 3 })], get: [line(2, 'Mew', 5.5)] }, 'USD', FX);
  assert.deepEqual([sum.give.total, sum.get.total, sum.ahead, sum.currency, sum.missing], [6, 5.5, -0.5, 'USD', 0]);
  assert.equal(balanceAt(sum), 48);
  assert.equal(weigh({ give: [line(1, 'Eevee', 2)], get: [line(2, 'Mew', 5)] }, 'EUR', FX).ahead, 1.5);
  const unknown = weigh({ give: [line(1, 'Eevee', 2)], get: [line(2, 'Mew', null)] }, 'USD', FX);
  assert.deepEqual([unknown.ahead, unknown.missing, unknown.give.total], [null, 1, 2]);
  const euros = { ...line(2, 'Mew', 5), value_currency: 'EUR' };
  assert.equal(weigh({ give: [line(1, 'Eevee', 2)], get: [euros] }, 'USD', { rates: null }).ahead, null, 'two currencies and no rate');
  const present = weigh({ give: [], get: [line(2, 'Mew', 5)] }, 'EUR', { rates: null });
  assert.deepEqual([present.ahead, present.currency], [5, 'USD'], 'nothing is nothing in any currency');
  assert.equal(balanceAt(present), 100);
  assert.equal(balanceAt(weigh({ give: [], get: [] }, 'USD', FX)), 50);
});

test('whose turn it is, offers and recorded trades together, newest first', () => {
  const past = [
    { id: 1, creator_id: 2, status: 'pending_confirmation', created_at: '2026-12-03 10:00:00' },
    { id: 2, creator_id: 1, status: 'pending_confirmation', created_at: '2026-12-01 10:00:00' },
    { id: 3, creator_id: 2, status: 'confirmed', created_at: '2026-12-04 10:00:00' },
  ];
  const open = openTrades({ incoming: [{ id: 9, created_at: '2026-12-02 10:00:00' }], outgoing: [{ id: 8, created_at: '2026-12-02 10:00:00' }] }, past, 1);
  assert.deepEqual(open.you.map(one => [one.kind, one.item.id]), [['past', 1], ['offer', 9]]);
  assert.deepEqual(open.them.map(one => [one.kind, one.item.id]), [['offer', 8], ['past', 2]]);
});

test('the address says which page, and a year starts where the reader is', () => {
  assert.deepEqual(tradesPage(null), { page: 'open', id: null });
  assert.deepEqual(tradesPage('sales'), { page: 'sales', id: null });
  assert.deepEqual(tradesPage('offers/12'), { page: 'offer', id: 12 });
  assert.equal(new Date(yearStart(new Date(2026, 5, 3))).getTime(), new Date(2026, 0, 1).getTime());
});
