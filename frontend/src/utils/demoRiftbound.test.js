// The demo's Riftbound (demo/): a binder, a deck in its box, loose cards, and every card
// of Origins, asked for the way a page asks. What a server would say of the same cards is
// worked out with the server's own code.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { deckWarnings } from '../../../shared/deckRules.mjs';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

const { buildCompletion } = createRequire(import.meta.url)('../../../backend/src/utils/setCompletion.js');

installBrowserGlobals();
globalThis.document = { addEventListener() {} }; // the demo's banner waits for a page

let renderer;
before(async () => {
  renderer = await startRenderer();
  await renderer.load('/src/demo/install.js'); // answers fetch from here on
});
after(async () => { await renderer?.close(); });

const get = async (path, params = {}) => (await fetch(`/api/${path}?${new URLSearchParams(params)}`)).json();
const find = (path, params) => get(path, { game: 'riftbound', ...params });
const shown = (rows) => rows.map(({ card, qty, have }) => `${card.number} x${qty ?? have}`);

test('the page of Origins says what a server says of the same cards', async () => {
  const page = await get('set-completion', { set: 'riftbound-ogn', game: 'riftbound', lang: 'en' });
  const owned = (await get('collection', { game: 'riftbound' })).map(row => ({ ...row, id: row.entry_id }));
  const real = buildCompletion({ game: 'riftbound', set: page.set, cards: page.cards, owned });
  assert.deepEqual(page.summary, real.summary);
  const told = (card) => Object.fromEntries(Object.entries(card).filter(([, value]) => value !== null && value !== ''));
  assert.deepEqual(page.cards.map((card, i) => ({ ...card, ...told(real.cards[i]) })), page.cards);
  assert.equal(page.cards.length, page.set.total);
  assert.equal((await fetch('/api/set-completion?set=riftbound-ven&game=riftbound')).status, 404, 'no other set');
});

test('its cards are where they are said to be', async () => {
  const places = (await get('locations')).filter(place => place.game === 'riftbound');
  assert.deepEqual(places.map(place => place.name), ['Champions', 'Jinx']);
  for (const place of places) {
    const cards = await get('collection', { location_id: place.id });
    const parts = await get(`locations/${place.id}/compartments`);
    assert.deepEqual([place.total_cards, parts.reduce((n, part) => n + part.count, 0)], [cards.length, cards.length]);
    for (const part of parts) {
      const spots = cards.filter(card => card.compartment_id === part.id).map(card => card.position);
      assert.equal(new Set(spots).size, part.count, 'one card to a spot');
      assert.ok(spots.every(spot => spot >= 1000 && spot <= part.capacity * 1000));
    }
  }
  assert.equal((await get('collection', { game: 'riftbound', location_id: 'none' })).length, 3);
});

test('its deck keeps the rules, and knows which cards are missing', async () => {
  const deck = await get('decks/5');
  const owned = await get('collection', { game: 'riftbound' });
  assert.deepEqual(deckWarnings({ game: 'riftbound', format: deck.format, cards: deck.cards }), []);
  for (const card of deck.cards) assert.equal(card.owned_qty, owned.filter(row => row.card_id === card.id).length, card.name);
  const missing = deck.cards.reduce((n, card) => n + Math.max(0, card.quantity - card.owned_qty), 0);
  const [listed] = (await get('decks')).filter(d => d.id === 5);
  assert.deepEqual([missing, listed.short_count, listed.total_cards], [3, 3, 56]);
});

test('the search knows every card of Origins, and which of them are owned', async () => {
  const typed = await find('find', { q: 'jinx' });
  assert.deepEqual(shown(typed.have.rows), ['030 x3', '030a x1', '202 x1']);
  assert.deepEqual([typed.cards.total, shown(typed.cards.rows)], [7, ['202a x1', '251 x1', '301 x1', '301* x0']]);
  const all = await find('find/all', { q: 'epic fury', scope: 'all', limit: 60 });
  assert.deepEqual([all.scope, all.total, all.totals], ['all', 9, { all: 9, mine: 1, cards: 1, copies: 2, wanted: 0 }]);
  const mine = await find('find/all', { q: 'jinx', scope: 'mine' });
  assert.deepEqual([mine.scope, mine.total, mine.totals.all], ['mine', 6, 7]);

  const unowned = await find('find/all', { q: 'viktor' });
  assert.deepEqual([unowned.totals.copies, unowned.total], [0, 7]);
  const mistyped = await find('find/all', { q: 'jnix' });
  assert.deepEqual([mistyped.fix.to, mistyped.total], ['jinx', 7]);
  // A filter about copies is about one's own.
  for (const [q, total] of [['is:trade', 2], ['-is:trade', 38], ['jinx in champions', 3]]) {
    const { scope, total: found } = await find('find/all', { q });
    assert.deepEqual([q, scope, found], [q, 'mine', total]);
  }
});

test('its results come in order, a page at a time, and to the deck builder', async () => {
  const page = async (params) => shown((await find('find/all', { q: 'jinx', ...params })).rows);
  assert.deepEqual(await page({ limit: 4, offset: 4 }), ['251 x1', '301 x1', '301* x0']);
  assert.equal((await page({ sort: 'dear' }))[0], '301* x0');
  assert.equal((await page({ sort: 'cheap' }))[0], '030 x3');
  const owned = async (scope) => (await find('search', { name: 'jinx', scope })).map(card => card.owned_qty);
  assert.deepEqual([await owned('database'), await owned('collection')], [[3, 1, 1, 1, 1, 1, 0], [3, 1, 1, 1, 1, 1]]);
});

test('the other games have the cards of the collection, as before', async () => {
  const typed = await get('find', { game: 'pokemon', q: 'geng' });
  assert.deepEqual([typed.have.rows[0].card.name, typed.cards.total], ['Gengar', 0]);
  const { answers } = await get('find/every', { games: 'pokemon,riftbound', q: 'jinx' });
  assert.deepEqual(answers.map(answer => [answer.game, answer.have.copies, answer.cards.total]), [['pokemon', 0, 0], ['riftbound', 8, 7]]);
  assert.deepEqual((await get('find/elsewhere', { games: 'pokemon,riftbound', q: 'viktor' })).games, [{ game: 'riftbound', cards: 7 }]);
});

test('an own card opens with its copies', async () => {
  const [row] = await get('collection', { card_id: 'riftbound-ogn-301-298' });
  const res = await fetch('/api/collection/lookup', { method: 'POST', body: JSON.stringify({ entry_ids: [row.entry_id] }) });
  assert.deepEqual(await res.json(), [row]);
});
