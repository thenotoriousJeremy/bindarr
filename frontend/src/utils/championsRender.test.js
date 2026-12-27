// Marvel Champions sells whole packs whose cards are known, in one finish, and nobody
// prices them. So its pages add packs, and leave out boosters, finishes and amounts, which
// the other games keep. Rendered as in renderSmoke.test.js: a first paint, no requests.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props).replace(/<!-- -->/g, '');
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const noop = () => {};

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

// What `draw` gives while the app is in `game`, with Marvel Champions switched on.
async function inGame(game, draw) {
  const { forgetCurrentGame, setCurrentGame } = await load('/src/utils/currentGame.js');
  const { setGameEnabled } = await load('/src/utils/games.js');
  setGameEnabled('champions', true);
  setCurrentGame(game);
  try { return await draw(); } finally {
    setGameEnabled('champions', false);
    forgetCurrentGame();
  }
}

const copy = (more) => ({
  entry_id: 5, language: 'English', condition: 'Near Mint', printing: 'Normal', quantity: 1, purchase_price: null, list_type: 'collection', price_currency: 'USD', ...more,
});
const CAT = copy({
  card_id: 'champions-01002', name: 'Black Cat (Felicia Hardy)', game: 'champions', set_id: 'champions-core', set_name: 'Core Set', number: '2', supertype: 'Ally', types: ['Hero'],
  subtypes: ['Hero for Hire'], card_text: 'Cost 2 · THW 1', price_trend: 0, attributes: { quantity: 1, set: 'Spider-Man', set_type: 'hero' },
});
const PIKACHU = copy({ card_id: 'base1-58', name: 'Pikachu', game: 'pokemon', set_name: 'Base', number: '58', types: ['Lightning'], price_trend: 4.5, purchase_price: 2 });

test('packs are added on a page of their own, and another game is sent to one that has them', async () => {
  const { default: PacksPage } = await load('/src/components/add/PacksPage.jsx');
  const draw = () => plain(render(PacksPage, { onChanged: noop, showToast: noop }));
  const own = await inGame('champions', draw);
  assert.match(own, /^Add packs .*All types.*Loading.*Pick the packs you have$/);
  assert.doesNotMatch(own, /only available/);
  assert.equal(await inGame('pokemon', draw), 'Add packs Packs are only available for Marvel Champions Switch to Marvel Champions');
});

test('a collection with no cards yet starts with whole packs, and not with the camera', async () => {
  const { default: EmptyCards } = await load('/src/components/cards/EmptyCards.jsx');
  const heads = (game) => [...render(EmptyCards, { game, nav: {} }).matchAll(/<b>([^<]+)</g)].map(m => m[1]);
  const [first, ...rest] = heads('pokemon');
  assert.notEqual(first, 'Add packs');
  assert.deepEqual(heads('champions'), ['Add packs', ...rest]);
});

test('there is no Sealed tab without boosters', async () => {
  const { default: App } = await load('/src/App.jsx');
  localStorage.setItem('bindarr_token', 'smoke-token');
  localStorage.setItem('bindarr_user', JSON.stringify({ id: 1, username: 'ash', role: 'admin', nav_tabs: null }));
  try {
    const tabs = () => [...render(App).matchAll(/class="nav-tab[ "][^>]*aria-label="([^"]+)"/g)].map(m => m[1]);
    assert.ok(!(await inGame('champions', tabs)).includes('Sealed'));
    assert.ok((await inGame('pokemon', tabs)).includes('Sealed'));
    assert.ok((await inGame('', tabs)).includes('Sealed'), 'in All games it is for the others');
  } finally {
    localStorage.removeItem('bindarr_token');
    localStorage.removeItem('bindarr_user');
  }
});

test('a card in the list and in pictures says neither a finish nor $0.00', async () => {
  const { CollectionRow, CollectionTile } = await load('/src/components/cards/CopyTile.jsx');
  const { translate } = await load('/src/utils/translate.js');
  const { default: en } = await load('/src/locales/en.json');
  const t = (key, vars) => translate(en, en, 'en', key, vars);
  const props = (item) => ({ item, open: false, place: 'Unsorted', selectedCount: 0, selectMode: false, onActivate: noop, onQuantity: noop, onStep: noop, pressHandlers: () => ({}), t });
  const row = (item, priced) => plain(render(CollectionRow, { ...props(item), priced }));
  assert.equal(row(CAT, false), 'Black Cat (Felicia Hardy) Core Set · #2 Near Mint Unsorted Near Mint Unsorted 1');
  assert.equal(row(PIKACHU, true), 'Pikachu Base · #58 Normal, Near Mint Unsorted Normal Near Mint Unsorted $4.50 1');
  assert.doesNotMatch(plain(render(CollectionTile, props(CAT))), /\$|Normal/);
  assert.match(plain(render(CollectionTile, props(PIKACHU))), /\$4\.50/);
});

test('the table leaves out what the game has nothing for, and the owner\'s choice keeps it', async () => {
  const { default: CollectionTable } = await load('/src/components/CollectionTable.jsx');
  const { DEFAULT_COLUMNS, emptyColumns } = await load('/src/utils/collectionTable.js');
  assert.deepEqual(emptyColumns('champions', false), ['finish', 'value', 'gain']);
  assert.deepEqual(emptyColumns('champions', true), ['finish'], 'a value set on a copy is shown');
  assert.deepEqual(emptyColumns('custom', false), ['value', 'gain']);
  assert.deepEqual([emptyColumns('pokemon', true), emptyColumns('', true)], [[], []]);
  const heads = (row, without) => [...render(CollectionTable, {
    gridRef: { current: null }, rows: [row], places: [], placeOf: () => 'Unsorted', openId: null, columns: DEFAULT_COLUMNS, without, onColumns: noop, sort: {}, onSort: noop,
    selectMode: false, selectedIds: new Set(), onActivate: noop, onPick: noop, onPickAll: noop, onEdit: noop, onMove: noop, onQuantity: noop, onExport: noop, pressHandlers: () => ({}), tagById: new Map(),
  }).matchAll(/<th scope="col"[^>]*><button type="button">([^<]+)</g)].map(m => m[1]);
  assert.deepEqual(heads(CAT, emptyColumns('champions', false)), ['Name', 'Set', '#', 'Cond.', 'Storage', 'Qty', 'Paid']);
  assert.deepEqual(heads(PIKACHU), ['Name', 'Set', '#', 'Finish', 'Cond.', 'Storage', 'Qty', 'Paid', 'Value', 'Gain']);
});

test('a card\'s page: what it is and belongs to, and what was paid, but no market', async () => {
  const { default: CardPanel } = await load('/src/components/card/CardPanel.jsx');
  const { default: CardPrices } = await load('/src/components/card/CardPrices.jsx');
  const { default: CopyForm } = await load('/src/components/card/CopyForm.jsx');
  const page = (card) => plain(render(CardPanel, { card: { ...card, copies: [card] }, onClose: noop, showToast: noop }));
  assert.match(page(CAT), /Type Ally, Hero, Hero for Hire Set Core Set Hero Spider-Man In the pack ×1 Language English.*Cost 2 · THW 1/);
  assert.doesNotMatch(page(CAT), /\$|Normal/);
  assert.match(page({ ...CAT, attributes: { quantity: 3, set: 'Hydra Assault', set_type: 'modular' } }), /Encounter set Hydra Assault In the pack ×3/);

  // Opened from its set, by somebody who has none: the same, and no 0 for when it was added.
  const missing = plain(render(CardPanel, { card: { ...CAT, id: CAT.card_id, card_id: undefined, entry_id: undefined, attributes: JSON.stringify(CAT.attributes) }, onClose: noop, showToast: noop }));
  assert.match(missing, /You don't have this card .*Hero Spider-Man In the pack ×1 Language English Cost 2/);

  const prices = (card, price) => plain(render(CardPrices, { card, price, rows: [card] }));
  assert.equal(prices(CAT, 0), 'Paid Not set');
  assert.match(prices(PIKACHU, 4.5), /30 days All time Market price \$4\.50 Paid \$2\.00/);

  const form = (card) => plain(render(CopyForm, { rows: [card], pool: [card.entry_id], copies: { busy: false }, onClose: noop, showToast: noop }));
  assert.doesNotMatch(form(CAT), /Graded|Finish/);
  assert.match(form(PIKACHU), /Graded.*Finish/);
  assert.match(form({ ...CAT, grader: 'PSA', grade: 9 }), /Graded/, 'one that was graded all the same can be changed');
});

test('the games side by side: no amount for one nobody prices', async () => {
  const { default: GamesTable } = await load('/src/components/GamesTable.jsx');
  localStorage.setItem('bindarr_currency', 'USD');
  const row = (more) => plain(render(GamesTable, { currency: 'USD', games: [{ game: 'champions', cards: 326, value: 0, change: 0, unsorted: 0, ...more }] }));
  assert.match(row(), /Marvel Champions: The Card Game 326 cards — — 326 0$/);
  assert.match(row({ value: 12, change: 12 }), /\$12\.00/, 'a value set on a copy counts');
});
