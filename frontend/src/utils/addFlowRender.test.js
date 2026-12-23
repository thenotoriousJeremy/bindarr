// Copies per finish (FinishQuantities) as the add forms draw it, rendered through
// Vite's SSR loader and react-dom/server like renderSmoke.test.js: a first paint,
// no effects, no requests.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
const PIKACHU = {
  id: 'sv1-25', name: 'Pikachu', game: 'pokemon', set_name: 'Scarlet & Violet', number: '25', rarity: 'Common',
  image_url: 'https://images.bindarr.test/sv1-25.png', price_trend: 0.4, price_normal: 0.4, price_reverse_holofoil: 1.25, price_currency: 'USD',
};

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props);

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

test("a stepper for each of the game's finishes, with the counts asked for", async () => {
  const { default: FinishQuantities } = await load('/src/components/FinishQuantities.jsx');
  const html = render(FinishQuantities, { game: 'pokemon', counts: { Normal: 2, 'Reverse Holofoil': 1 }, onChange: noop, card: PIKACHU });
  for (const finish of ['Normal', 'Holofoil', 'Reverse Holofoil', '1st Edition', 'Promo']) {
    assert.match(html, new RegExp(`aria-label="One more ${finish}"`), finish);
  }
  assert.doesNotMatch(html, /Etched/, 'no Pokémon card is etched');
  assert.match(html, /aria-label="Copies of Normal"[^>]*value="2"|value="2"[^>]*aria-label="Copies of Normal"/);
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="One fewer Holofoil"/, 'nothing to take away from 0');
  assert.match(html, /\$1\.25/, "the reverse holo's own price");
  assert.match(html, /Copies per finish/);
});

test("Magic's steppers are its own finishes, by Magic's names", async () => {
  const { default: FinishQuantities } = await load('/src/components/FinishQuantities.jsx');
  const html = render(FinishQuantities, { game: 'mtg', counts: { Normal: 1 }, onChange: noop });
  for (const finish of ['Nonfoil', 'Foil', 'Etched']) assert.match(html, new RegExp(`aria-label="One more ${finish}"`), finish);
  assert.doesNotMatch(html, /Reverse Holofoil/);
});

test('the add form asks for copies per finish, not one quantity and one finish', async () => {
  const { default: AddCardDialog } = await load('/src/components/AddCardDialog.jsx');
  const html = render(AddCardDialog, { card: PIKACHU, start: { printing: 'Reverse Holofoil' }, onClose: noop, showToast: noop });
  assert.match(html, /Copies per finish/);
  assert.match(html, /aria-label="Copies of Reverse Holofoil"[^>]*value="1"/);
  assert.match(html, /<button type="submit"[^>]*>Add to Collection</);
  assert.match(html, /placeholder="Today&#x27;s value"/, 'a blank price is filled in by the server');
  assert.doesNotMatch(html, />Printing</, 'no single finish picker');
  assert.doesNotMatch(html, />Quantity</);
  assert.doesNotMatch(html, /Not this one/, 'only a scan can have found the wrong card');
  const scanned = render(AddCardDialog, { card: { ...PIKACHU, language: 'English' }, start: { language: 'Japanese' }, onWrong: noop, onClose: noop, showToast: noop });
  assert.match(scanned, /Not this one\?/);
  assert.match(scanned, /<option value="Japanese" selected="">/, 'the language that is scanned, though this printing stands in for it');
});
