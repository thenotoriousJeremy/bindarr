// Render checks for the card panel and the views around it, through Vite's SSR
// loader and react-dom/server as in renderSmoke.test.js: a first paint, no
// effects, no requests.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
const CARD = {
  entry_id: 7, card_id: 'sv1-25', name: 'Pikachu', game: 'pokemon', set_name: 'Scarlet & Violet',
  number: '25', rarity: 'Common', quantity: 1, condition: 'Near Mint', printing: 'Normal',
  language: 'English', list_type: 'collection', price_trend: 1.5,
};

let vite;
let React;
let renderToString;
const load = (path) => vite.ssrLoadModule(path);
const render = (Component, props) => renderToString(React.createElement(Component, props));
// The opening tag of the dialog backdrop Modal draws.
const overlayTag = (html) => (html.match(/<div class="modal-overlay[^"]*"[^>]*>/) || [''])[0];

let renderer;
before(async () => {
  renderer = await startRenderer();
  ({ vite, React, renderToString } = renderer);
});

after(async () => { await renderer?.close(); });

test('the card panel renders as a dialog, with its backdrop left to .modal-overlay', async () => {
  const { default: CardPanel } = await load('/src/components/card/CardPanel.jsx');
  const html = render(CardPanel, { card: CARD, onClose: noop, onChanged: noop, showToast: noop });
  assert.match(html, /role="dialog"/);
  assert.match(html, /Pikachu/);
  const overlay = overlayTag(html);
  assert.ok(overlay, 'it draws the shared backdrop');
  assert.doesNotMatch(overlay, /z-index|position/, 'no copied position or z-index of its own');
});

test('beside the page it is no dialog, and its icon buttons are named', async () => {
  const { default: CardPanel } = await load('/src/components/card/CardPanel.jsx');
  const html = render(CardPanel, { card: CARD, beside: true, steps: { back: false, on: true }, onStep: noop, onClose: noop, showToast: noop });
  assert.match(html, /<aside[^>]*aria-label="Pikachu"/);
  assert.doesNotMatch(html, /role="dialog"/);
  for (const name of ['Previous card', 'Next card', 'Close', 'Favorite', 'Tags', 'Note']) assert.match(html, new RegExp(`aria-label="${name}"`));
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="Previous card"/, 'the first card has none before it');
});

test('the copies are listed by kind and place, and those that cannot be read say so', async () => {
  const { default: CardPanel } = await load('/src/components/card/CardPanel.jsx');
  const show = (copies) => render(CardPanel, { card: { ...CARD, member_ids: [7, 8, 9], copies }, onClose: noop, showToast: noop }).replace(/<!-- -->/g, '');
  const html = show([CARD, { ...CARD, entry_id: 8, is_trade: 1 }, { ...CARD, entry_id: 9, grader: 'PSA', grade: 9, signed: 1, location_id: 2, location_name: 'Slabs', location_type: 'Box', compartment_idx: 1, position: 4000 }]);
  assert.match(html, /You have 3/);
  assert.match(html, /Normal, Near Mint</);
  assert.match(html, /Near Mint<i>For Trade<\/i>/i);
  assert.match(html, /Normal, PSA 9, Signed/);
  assert.match(html, /Slabs, row 1, card 4/);
  assert.match(show(undefined), /class="spinner"/);
  assert.match(show([]), /role="status"/);
});

test('a card you have none of can be added or wanted, and shows its printings', async () => {
  const { default: CardPanel } = await load('/src/components/card/CardPanel.jsx');
  const html = render(CardPanel, { card: { id: 'sv1-25', name: 'Pikachu', game: 'pokemon', set_name: 'Scarlet & Violet', number: '25', price_trend: 1.5 }, onClose: noop, showToast: noop });
  assert.match(html, /You don&#x27;t have this card/);
  assert.match(html, /Add one/);
  assert.match(html, /aria-pressed="true">Printings/);
  assert.doesNotMatch(html, /aria-label="Favorite"/);
});

test('the form that changes copies asks which, where there are several', async () => {
  const { default: CopyForm } = await load('/src/components/card/CopyForm.jsx');
  const rows = [CARD, { ...CARD, entry_id: 8, condition: 'Damaged' }];
  const show = (props) => render(CopyForm, { rows, pool: [7], copies: { busy: false }, onClose: noop, showToast: noop, ...props }).replace(/<!-- -->/g, '');
  assert.match(show({}), /You have 2\. Change.*aria-pressed="true">Just this one.*>Both</s);
  assert.doesNotMatch(show({}), /Mixed/);
  assert.match(show({ how: 'all' }), /Mixed.*Save 2 copies/s);
  assert.doesNotMatch(show({ rows: [CARD] }), /Just this one/);
  assert.match(show({ start: { grader: 'PSA' } }), /Certificate/);
});

test('a value fetched for a copy names the service it came from, linked', async () => {
  const { default: CardPanel } = await load('/src/components/card/CardPanel.jsx');
  // React marks the seams between text runs with <!-- -->; the text is what counts.
  const show = (copy) => render(CardPanel, { card: { ...CARD, copies: [{ ...CARD, ...copy }] }, onClose: noop, showToast: noop })
    .replace(/<!-- -->/g, '');
  // An ungraded copy PokeInvest priced from its sales.
  assert.match(show({ market_value: 820, market_value_source: 'pokeinvest' }),
    /Value via <a href="https:\/\/www\.pokeinvest\.io"[^>]*>PokeInvest<\/a>\./);
  // A slab, from either service, by name rather than its stored id.
  assert.match(show({ grader: 'PSA', grade: 10, market_value: 26525, market_value_source: 'pokeinvest' }),
    /Graded price via <a href="https:\/\/www\.pokeinvest\.io"[^>]*>PokeInvest<\/a>\./);
  assert.match(show({ grader: 'BGS', grade: 9.5, market_value: 450, market_value_source: 'pokemonpricetracker' }),
    /Graded price via <a href="https:\/\/www\.pokemonpricetracker\.com"[^>]*>PokemonPriceTracker<\/a>\./);
  // Any other word as it was stored (an imported file's), and the owner's own.
  assert.match(show({ market_value: 3, market_value_source: 'tcgplayer' }), /Value via tcgplayer\./);
  assert.match(show({ market_value: 3, market_value_source: 'manual' }), /Your value for this copy\./);
});

test('the full-screen zoom keeps only its own darker backdrop', async () => {
  const { default: CardImageZoom } = await load('/src/components/CardImageZoom.jsx');
  const overlay = overlayTag(render(CardImageZoom, { card: CARD, onClose: noop }));
  assert.match(overlay, /background-color:rgba\(0,\s*0,\s*0,\s*0\.92\)/);
  assert.doesNotMatch(overlay, /z-index|position/);
});

test('Home loads the card panel only when a card is opened', async () => {
  const { code } = await vite.transformRequest('/src/components/home/HomePage.jsx', { ssr: true });
  const popup = /OpenedCard\.jsx/;
  const staticImports = [...code.matchAll(/__vite_ssr_import__\(\s*"([^"]+)"/g)].map(m => m[1]);
  const dynamicImports = [...code.matchAll(/__vite_ssr_dynamic_import__\(\s*"([^"]+)"/g)].map(m => m[1]);
  assert.ok(!staticImports.some(p => popup.test(p)), `static imports: ${staticImports.join(', ')}`);
  assert.ok(dynamicImports.some(p => popup.test(p)), `dynamic imports: ${dynamicImports.join(', ')}`);
});

test('Notes renders, and with no notes yet shows its loading state', async () => {
  const { default: Notes } = await load('/src/components/Notes.jsx');
  assert.match(render(Notes, { showToast: noop, active: false }), /class="spinner"/);
});
