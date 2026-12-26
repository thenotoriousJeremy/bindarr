// The custom-card form and what a game without prices or grading leaves out,
// rendered like addFlowRender.test.js: a first paint, no effects, no requests.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props);

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

test('the create form asks for a name and a set, and can go straight on to the next card', async () => {
  const { default: CustomCardForm } = await load('/src/components/CustomCardForm.jsx');
  const html = render(CustomCardForm, { initial: { set_name: 'Beyond the Gates' }, onSaved: noop, onClose: noop });
  assert.match(html, /role="dialog"/);
  assert.match(html, /value="Beyond the Gates"/);
  for (const label of ['Name', 'Set', 'Number', 'Rarity', 'Type', 'Language', 'Picture (optional)']) {
    assert.ok(html.includes(`>${label}</label>`), label);
  }
  assert.match(html, /Create and add another/);
});

test('editing starts from the card and offers no "another"', async () => {
  const { default: CustomCardForm } = await load('/src/components/CustomCardForm.jsx');
  const card = { id: 'custom-1', name: 'Kelon Burst', set_name: 'Beyond the Gates', number: '1', language: 'French' };
  const html = render(CustomCardForm, { card, onSaved: noop, onClose: noop });
  assert.match(html, /Edit custom card/);
  assert.match(html, /value="Kelon Burst"/);
  assert.doesNotMatch(html, /Create and add another/);
});

test('a page that needs decks asks for a game when the app is in Custom cards; scanning does not', async () => {
  localStorage.setItem('shown_games', '["custom"]');
  const { setCurrentGame, useOneGame } = await load('/src/utils/currentGame.js');
  const { default: GameChips } = await load('/src/components/GameChips.jsx');
  setCurrentGame('custom');
  const Page = ({ feature }) => { const [game, pick] = useOneGame(feature); return `${game}|${!!pick}`; };
  assert.match(render(Page, {}), /custom\|false/);
  assert.match(render(Page, { feature: 'decks' }), /pokemon\|true/);
  // Custom cards scan from a catalog built of their own art.
  assert.match(render(Page, { feature: 'scan' }), /custom\|false/);
  assert.match(render(GameChips, { value: 'pokemon', onChange: noop }), /Custom/);
  assert.match(render(GameChips, { value: 'pokemon', onChange: noop, feature: 'scan' }), /Custom/);
  assert.doesNotMatch(render(GameChips, { value: 'pokemon', onChange: noop, feature: 'decks' }), /Custom/);
  // A phone without a server has no catalog to scan them with.
  localStorage.setItem('bindarr_mode', 'device');
  assert.match(render(Page, { feature: 'scan' }), /pokemon\|true/);
  assert.doesNotMatch(render(GameChips, { value: 'pokemon', onChange: noop, feature: 'scan' }), /Custom/);
  localStorage.removeItem('bindarr_mode');
  setCurrentGame('pokemon');
  localStorage.removeItem('shown_games');
});

test('a custom card is not graded', async () => {
  const { default: CardEntryFields } = await load('/src/components/CardEntryFields.jsx');
  const props = {
    quantity: 1, purchasePrice: '', condition: 'Near Mint', printing: 'Normal', language: 'English',
    onQuantity: noop, onPurchasePrice: noop, onCondition: noop, onPrinting: noop, onLanguage: noop,
    onGrader: noop, onGrade: noop, onCertNumber: noop,
  };
  assert.match(render(CardEntryFields, { ...props, game: 'pokemon' }), /PSA/);
  assert.doesNotMatch(render(CardEntryFields, { ...props, game: 'custom' }), /PSA/);
});
