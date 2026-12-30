// The sealed forms show money in the chosen currency, through Vite's SSR loader
// and react-dom/server as in renderSmoke.test.js. No rates are loaded in a first
// paint, which is also the case where a dollar amount must keep its sign.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

async function html(path, props, currency) {
  localStorage.setItem('bindarr_currency', currency);
  const { default: Component } = await renderer.load(path);
  return renderer.render(Component, props).replace(/<!-- -->/g, '');
}

const purchase = { id: 1, product_name: 'Booster Box', game: 'pokemon', quantity: 1, unit_price: 100, market_value: 12 };
const form = (source, currency) => html('/src/components/SealedPurchaseForm.jsx',
  { initial: { ...purchase, market_value_source: source }, onSaved() {}, onCancel() {} }, currency);

test('a value typed by hand is in the chosen currency', async () => {
  const out = await form('manual', 'EUR');
  assert.match(out, />€</);
  assert.match(out, /value="12"/);
  assert.doesNotMatch(out, /\$/);
});

test('a TCGplayer value that cannot be converted stays in dollars', async () => {
  const out = await form('tcgcsv', 'EUR');
  assert.match(out, /TCGplayer: \$12\.00/);
  assert.doesNotMatch(out, /value="12"/);
  assert.match(await form('tcgcsv', 'USD'), /value="12"/);
});

test('sharing a price over the cards asks for it in the chosen currency', async () => {
  const out = await html('/src/components/sealed/ShareMethod.jsx', { entryIds: [1], unit: { id: 1 }, price: 4, showToast() {} }, 'GBP');
  assert.match(out, /£/);
  assert.doesNotMatch(out, /\$/);
});

test('a card that came out of a product is a button that opens it', async () => {
  const card = { entry_id: 7, card_id: 'x-1', quantity: 1, name: 'Snorlax', game: 'pokemon', printing: 'Normal', value: 3, price_currency: 'USD' };
  const out = await html('/src/components/sealed/Pulled.jsx', { unit: { id: 1, unit_number: 1 }, cards: [card], onScan() {}, onLink() {}, onChanged() {}, showToast() {} }, 'USD');
  assert.match(out, /<li><button type="button">(?:(?!<\/button>).)*Snorlax/s);
});
