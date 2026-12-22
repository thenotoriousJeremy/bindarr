// Render checks for selling copies and valuing them, through Vite's SSR loader and
// react-dom/server as in renderSmoke.test.js: a first paint, no effects, no
// requests. SellCopiesDialog is opened from more than one place (the card popup,
// the collection's selection bar), so it is drawn here on its own, loading and with
// copies; the Valuation section of Settings with the settings a profile can hold;
// and the Dashboard's Realized Gain card with the numbers /api/stats sends.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
const USER = { id: 1, username: 'ash', role: 'member', nav_tabs: null };
// The <input> carrying this aria-label, as drawn.
const inputLabelled = (html, label) => (html.match(new RegExp(`<input[^>]*aria-label="${label}"[^>]*>`)) || [''])[0];
const submitButton = (html) => (html.match(/<button type="submit"[^>]*>/) || [''])[0];

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props);

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

const COPIES = [
  {
    entry_id: 1, card_id: 'sv1-1', name: 'Pikachu', set_name: 'Scarlet', number: '1', game: 'pokemon', language: 'English',
    condition: 'Lightly Played', printing: 'Holofoil', quantity: 1, price_trend: 8.5, price_currency: 'USD', purchase_price: 2,
  },
  {
    entry_id: 2, card_id: 'sv1-2', name: 'Eevee', set_name: 'Scarlet', number: '2', game: 'pokemon', language: 'English',
    condition: 'Near Mint', printing: 'Normal', quantity: 1, price_trend: 3, price_currency: 'USD', purchase_price: null,
  },
  {
    entry_id: 3, card_id: 'sv1-3', name: 'Charizard', set_name: 'Scarlet', number: '3', game: 'pokemon', language: 'English',
    condition: 'Near Mint', printing: 'Normal', quantity: 1, grader: 'PSA', grade: 10, price_trend: 400, price_currency: 'USD', purchase_price: 250,
  },
];

test('the sell dialog renders on its own while it loads the copies', async () => {
  const { default: SellCopiesDialog } = await load('/src/components/SellCopiesDialog.jsx');
  const html = render(SellCopiesDialog, { entryIds: [1, 2, 3], onDone: noop, onClose: noop, showToast: noop });
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-label="Sell copies"/);
  assert.match(html, /class="spinner"/);
  const none = render(SellCopiesDialog, { entryIds: [], onDone: noop, onClose: noop, showToast: noop });
  assert.match(none, /Sell copies/, 'with nothing to sell it still draws, and loads nothing');
});

test('the sale form shows each copy\'s worth and price paid, and waits for a price', async () => {
  const { SaleForm } = await load('/src/components/SellCopiesDialog.jsx');
  const html = render(SaleForm, { copies: COPIES, contacts: [{ id: 4, name: 'Card Shop' }], onSubmit: noop, onCancel: noop });
  for (const name of ['Pikachu', 'Eevee', 'Charizard']) assert.match(html, new RegExp(name));
  assert.match(html, /Worth \$8\.50/, 'what the copy is worth to its owner');
  assert.match(html, /Paid \$2\.00/);
  assert.match(html, /No price paid/);
  assert.match(html, /PSA 10/, 'a slab by its grade');
  assert.match(html, /LP/);
  assert.match(html, /<option value="4">Card Shop<\/option>/);
  assert.match(html, /No buyer named/);
  assert.match(html, /Buyer.{1,6}s name \(optional\)/, 'no contact chosen: a name can be typed');
  assert.match(html, /One total for everything/);
  assert.match(html, /A price for each/);
  assert.match(html, /Sale total/);
  assert.match(html, /placeholder="411\.5"/, 'the total suggested is what they are worth together');
  assert.match(html, /Enter a total, or a price for every copy\./);
  assert.match(submitButton(html), /disabled=""/, 'nothing to record before a price');
  assert.doesNotMatch(html, /Proceeds/, 'no summary before a price');
});

test('the valuation settings show each share as percent off Near Mint', async () => {
  const { default: ValuationSettings } = await load('/src/components/ValuationSettings.jsx');
  const props = { onUpdateUser: noop, showToast: noop, onChanged: noop };
  const defaults = render(ValuationSettings, { ...props, user: USER });
  assert.match(defaults, /Valuation/);
  const boxes = [['Lightly Played', '15'], ['Moderately Played', '25'], ['Heavily Played', '40'], ['Damaged', '60']];
  for (const [condition, percent] of boxes) {
    const box = inputLabelled(defaults, `${condition}: percent off Near Mint`);
    assert.match(box, new RegExp(`value="${percent}"`), `${condition} at its default`);
    assert.doesNotMatch(box, /disabled/);
  }
  assert.match(inputLabelled(defaults, 'Value copies by condition'), /checked=""/, 'on unless turned off');
  assert.match(inputLabelled(defaults, 'Fill in price paid with the day.{1,6}s value when adding'), /checked=""/);
  assert.match(defaults, /Reset to defaults/);
  assert.match(defaults, /Card sites quote the Near Mint price/);
  assert.match(defaults, /given what it is worth that day/);

  const own = render(ValuationSettings, {
    ...props,
    user: { ...USER, value_by_condition: false, default_price_paid: false, condition_factors: { 'Damaged': 0.5, 'Lightly Played': 0.875 } },
  });
  assert.doesNotMatch(inputLabelled(own, 'Value copies by condition'), /checked=""/);
  assert.doesNotMatch(inputLabelled(own, 'Fill in price paid with the day.{1,6}s value when adding'), /checked=""/);
  assert.match(inputLabelled(own, 'Damaged: percent off Near Mint'), /value="50"/);
  assert.match(inputLabelled(own, 'Lightly Played: percent off Near Mint'), /value="12.5"/);
  assert.match(inputLabelled(own, 'Damaged: percent off Near Mint'), /disabled=""/, 'the shares wait while condition is off');
});

test('Settings carries Valuation, after Preferences', async () => {
  const { default: Settings } = await load('/src/components/Settings.jsx');
  const html = render(Settings, { user: USER, onUpdateUser: noop, showToast: noop, onLeaveDevice: noop, onDataChanged: noop });
  const valuation = html.indexOf('>Valuation</h3>');
  const preferences = html.indexOf('>Preferences</h3>');
  assert.ok(preferences > 0 && valuation > preferences, 'Preferences, then Valuation');
});

test('the dashboard\'s realized gain card', async () => {
  const { RealizedGainCard } = await load('/src/components/Dashboard.jsx');
  const html = render(RealizedGainCard, { realized: { sold: 3, proceeds: 52, cost: 22, gain: 30, unknownCost: 1 } });
  assert.match(html, /Realized Gain/);
  assert.match(html, /\+\$30\.00/);
  assert.match(html, /3 copies sold for \$52\.00/);
  assert.match(html, /1 with no price paid counts in full/);
  assert.match(html, /accent-gain-up/);
  const loss = render(RealizedGainCard, { realized: { sold: 1, proceeds: 1, cost: 5, gain: -4, unknownCost: 0 } });
  assert.match(loss, /−\$4\.00/);
  assert.match(loss, /1 copy sold for \$1\.00/);
  assert.match(loss, /accent-gain-down/);
  const noRate = render(RealizedGainCard, { realized: { sold: 2, proceeds: null, cost: null, gain: null, unknownCost: 0 } });
  assert.match(noRate, />—</);
  assert.match(noRate, /Needs an exchange rate/);
});
