// One wishlist (WEB-03), as the screens draw it: rendered through Vite's SSR
// loader and react-dom/server, as renderSmoke.test.js renders the views (a first
// paint, no effects, no requests).
//
// The collection no longer holds wanted cards, so the card popup has no
// "wishlist item" state to show or leave, and the bulk bars add to the Wishlist
// (non-destructive) instead of moving copies onto it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();
let setTabParam;

const noop = () => {};
// A copy as an older server could still hand over: on the collection's old wishlist.
const OLD_WISHLIST_ROW = {
  entry_id: 7, card_id: 'sv1-25', name: 'Pikachu', game: 'pokemon', set_name: 'Scarlet & Violet',
  number: '25', rarity: 'Common', quantity: 1, condition: 'Near Mint', printing: 'Normal',
  language: 'English', list_type: 'wishlist', price_trend: 1.5,
};

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props);

before(async () => { renderer = await startRenderer(); ({ setTabParam } = await load('/src/utils/router.js')); });
after(async () => { await renderer?.close(); });

test('the card popup has no wishlist-copy state: no badge, no "Obtained", the location always shown', async () => {
  const { default: CardInspectorModal } = await load('/src/components/CardInspectorModal.jsx');
  const html = render(CardInspectorModal, { card: OLD_WISHLIST_ROW, onClose: noop, showToast: noop, onViewStorage: noop });
  assert.doesNotMatch(html, /Wishlist Item/i);
  assert.doesNotMatch(html, />Obtained</);
  assert.match(html, /Location:/, 'where the copy is, like any other copy');
  assert.match(html, /aria-pressed="false"[^>]*>.*Want/s, 'the one way to want a card is the heart');
});

test('the wishlist and a list both start on their own read, and the hint names the heart', async () => {
  const { default: CardsPage } = await load('/src/components/cards/CardsPage.jsx');
  setTabParam('collection', 'wishlist');
  const page = render(CardsPage, { active: true, nav: {}, showToast: noop });
  setTabParam('collection', null);
  assert.match(page, /Wishlist/);
  assert.match(page, /class="spinner"/);
  const { default: ListPage, WishlistStartHint } = await load('/src/components/cards/ListPage.jsx');
  assert.match(render(ListPage, { listId: 3, showToast: noop }), /class="spinner"/);
  assert.match(render(WishlistStartHint, {}), /Press the heart on any card/);
});
