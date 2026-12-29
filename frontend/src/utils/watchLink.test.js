import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WISHLIST_MAX, sendToWatch, watchAvailable, watchSnapshot } from './watchLink.js';
import { displayPrice } from './convertPrice.js';

const fx = { base: 'EUR', date: '2026-12-29', rates: { USD: 1.25 } };
const show = (amount, from) => displayPrice(amount, from, 'USD', fx);
const t = (key, { count }) => `${key} ${count}`;
const context = { show, t, now: new Date('2026-12-29T12:00:00Z') };

const games = { currency: 'USD', games: [{ game: 'pokemon', cards: 3, value: 1200.5 }, { game: 'mtg', cards: 1, value: 10 }] };
const history = {
  points: [{ at: '2026-11-29T12:00:00Z', value: 1200 }, { at: '2026-12-29T12:00:00Z', value: 1210.5 }],
  change: { price: 10.5 },
  recordedSince: '2026-01-01T00:00:00Z',
};
const item = (id, card = {}, more = {}) => ({ id, missing: 1, price_max: null, price_max_currency: null, ...more, card: { name: `Card ${id}`, set_name: 'Base', number: '4', price_trend: 8, price_currency: 'USD', ...card } });

test('the totals are written as the app writes them', () => {
  const out = watchSnapshot({ games, history, list: null }, context);
  assert.equal(out.value, '$1,210.50');
  assert.equal(out.cards, 4);
  assert.equal(out.cardsText, 'cards.nCards 4');
  assert.deepEqual(out.change, { text: '$10.50', up: true });
  assert.deepEqual(out.line, [1200, 1210.5]);
  assert.deepEqual(out.games.map(g => [g.name, g.value]), [['Pokémon', '$1,200.50'], ['Magic', '$10.00']]);
  assert.deepEqual(out.wishlist, []);
});

test('a change over less than the 30 days is not shown as one', () => {
  const out = watchSnapshot({ games, history: { ...history, recordedSince: '2026-12-20T00:00:00Z' }, list: null }, context);
  assert.equal(out.change, null);
});

test('without rates there is no total, and an old server has no change', () => {
  const mixed = { currency: null, games: [{ game: 'pokemon', cards: 3, value: null }] };
  const out = watchSnapshot({ games: mixed, history: [{ date: 'Dec 1', value: null }], list: null }, context);
  assert.equal(out.value, null);
  assert.equal(out.games[0].value, null);
  assert.equal(out.change, null);
  assert.deepEqual(out.line, []);
});

test('the wishlist has what is still missing, cards at their max price first', () => {
  const list = { items: [
    item(1),
    item(2, {}, { missing: 0 }),
    item(3, {}, { price_max: 5, price_max_currency: 'USD' }),
    item(4, { printed_name: 'Glurak', image_url: 'https://cards.example/4.png' }, { missing: 2, price_max: 8, price_max_currency: 'EUR' }),
    item(5, { price_trend: null, image_url: '/api/custom/5.png' }, { price_max: 5, price_max_currency: 'USD' }),
  ] };
  const { wishlist } = watchSnapshot({ games, history, list }, context);
  assert.deepEqual(wishlist.map(w => w.id), ['4', '1', '3', '5']);
  assert.deepEqual(wishlist[0], { id: '4', name: 'Glurak', need: 2, image: 'https://cards.example/4.png', about: '#4 · Base', price: '$8.00', max: '$10.00', good: true });
  assert.equal(wishlist[3].price, null);
  assert.equal(wishlist[3].image, null, 'the watch has no login for the server');
});

test('a long wishlist is cut to what the watch takes', () => {
  const list = { items: Array.from({ length: WISHLIST_MAX + 20 }, (_, i) => item(i)) };
  assert.equal(watchSnapshot({ games, history, list }, context).wishlist.length, WISHLIST_MAX);
});

test('nothing is read where there is no watch app', async () => {
  assert.equal(watchAvailable(), false);
  const plugin = { status: async () => ({ installed: false }), send: () => assert.fail('sent') };
  assert.equal(await sendToWatch({ currency: 'USD', games: ['pokemon'], show, t }, plugin), false);
});

test('the snapshot is read and sent', async (tc) => {
  const asked = [];
  tc.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(url);
    const body = url.startsWith('/api/stats/games') ? games : url.startsWith('/api/stats/history') ? history
      : url === '/api/lists/default' ? { list: { id: 7 }, card_ids: ['a'] } : { id: 7, items: [item(1)] };
    return new Response(JSON.stringify(body));
  });
  const sent = [];
  const plugin = { status: async () => ({ installed: true }), send: async ({ snapshot }) => sent.push(JSON.parse(snapshot)) };
  assert.equal(await sendToWatch({ currency: 'USD', games: ['pokemon', 'mtg'], show, t }, plugin), true);
  assert.ok(asked.includes('/api/stats/games?currency=USD&games=pokemon,mtg'));
  assert.ok(asked.includes('/api/lists/7'));
  assert.equal(sent[0].wishlist.length, 1);
});
