// The pages that used to ask for a game: they follow the one the app is in, ask only in
// All games, and say where there is more of other games (utils/currentGame.js,
// utils/mixedGames.js).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props).replace(/<!-- -->/g, '');
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const noop = () => {};

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

// What `draw` gives while the app is in `game` ('' for All games), with these games off.
async function inGame(game, draw, off = []) {
  const { forgetCurrentGame, setCurrentGame } = await load('/src/utils/currentGame.js');
  const { setGameEnabled } = await load('/src/utils/games.js');
  off.forEach(other => setGameEnabled(other, false));
  setCurrentGame(game);
  try { return draw(); } finally {
    off.forEach(other => setGameEnabled(other, true));
    forgetCurrentGame();
  }
}
const OTHERS = ['mtg', 'lorcana', 'riftbound'];

const pikachu = { entry_id: 1, card_id: 'base1-58', name: 'Pikachu', set_name: 'Base', number: '58', game: 'pokemon', quantity: 2, rarity: 'Common', printing: 'Normal' };
const angel = { entry_id: 2, card_id: 'mtg-1', name: 'Lightning Angel', set_name: 'Apocalypse', number: '108', game: 'mtg', quantity: 1, rarity: 'Rare', printing: 'Normal' };

test('what is kept together shows the game\'s own, and everything if it is only for one game', async () => {
  const { useMixedGames } = await load('/src/utils/mixedGames.js');
  const gameOf = (card) => card.game;
  const seen = (options) => () => {
    let result;
    render(() => { result = useMixedGames([pikachu, angel], gameOf, options); return null; });
    return result;
  };
  const any = await inGame('pokemon', seen());
  assert.deepEqual([any.shown, any.isOther(angel), any.bar.counts], [[pikachu], true, { pokemon: 1, mtg: 1 }]);
  for (const [game, options] of [['pokemon', { only: 'mtg' }], ['', {}]]) {
    const all = await inGame(game, seen(options));
    assert.deepEqual([all.shown.length, all.isOther(angel), all.bar], [2, false, null]);
  }
  assert.deepEqual((await inGame('', seen(), ['mtg'])).shown, [pikachu], 'a game switched off stays out of sight');
});

test('a container is for one game or for any, and says what leaving the others out does', async () => {
  const { default: ContainerGame } = await load('/src/components/storage/ContainerGame.jsx');
  const draw = (props) => () => render(ContainerGame, { onChange: noop, ...props });
  const own = await inGame('pokemon', draw({ value: 'pokemon', leaving: 2 }));
  assert.match(plain(own), /Let other games in Only Pokémon cards go in it\. When you save, 2 cards from other games go to Unsorted\./);
  assert.doesNotMatch(own, /checked=""|game-chips/);
  const any = await inGame('pokemon', draw({ value: 'any' }));
  assert.match(any, /checked=""/);
  assert.match(plain(any), /Cards of any game can go in it\.$/);
  assert.match(await inGame('', draw({ value: 'mtg' })), /aria-pressed="true">Magic</, 'All games: the one game is picked');
  assert.equal(await inGame('pokemon', draw({ value: 'any' }), OTHERS), '', 'nothing to ask with one game');
  assert.match(await inGame('pokemon', draw({ value: 'mtg' }), OTHERS), /Only Magic cards/, 'but what is kept out is still said');
});

test('containers only for another game are listed last, with that game', async () => {
  const { default: ContainerList } = await load('/src/components/storage/ContainerList.jsx');
  const locations = [{ id: 1, name: 'Rares', type: 'Box', game: 'mtg' }, { id: 2, name: 'Shelf', type: 'Box', game: 'any' }, { id: 3, name: 'Kanto', type: 'Binder', game: 'pokemon' }];
  const draw = () => render(ContainerList, { locations, activeLocationId: 2, storage: { selectMode: false }, compartments: [], cardsByCompartment: new Map(), cardsInActiveLocation: [], shownCards: [] });
  assert.match(await inGame('pokemon', draw), /Shelf \(.*Kanto \(.*<optgroup label="For other games"><option value="1">Rares \(Magic\)<\/option><\/optgroup>/);
  assert.doesNotMatch(await inGame('', draw), /optgroup/);
});

test('a card of another game keeps its place in a container, but faint', async () => {
  const compartment = { id: 7, capacity: 4, display_label: 'Page 1', count: 2 };
  const { default: ContainerOverview } = await load('/src/components/ContainerOverview.jsx');
  const fade = (card) => (card.game === 'mtg' ? 0.12 : 1);
  for (const type of ['Binder', 'Box']) {
    const overview = (selectedIds) => render(ContainerOverview, {
      location: { type, page_columns: 2 }, compartments: [compartment], cardsByCompartment: new Map([[7, [pikachu, angel]]]), fade, selectedIds, onCardClick: noop, onOpenCompartment: noop,
    });
    assert.match(overview(null), /style="opacity:1" aria-label="Pikachu".*style="opacity:0\.12" aria-label="Lightning Angel"/, type);
    assert.match(overview(new Set([2])), /style="opacity:0\.55" aria-label="Lightning Angel"/, 'a selected one can be told apart');
  }
  const { default: CompartmentView } = await load('/src/components/CompartmentView.jsx');
  const page = (props) => render(CompartmentView, { compartment, cards: [pikachu, angel], locationType: 'Binder', ...props });
  assert.equal(page({ fade }).match(/opacity:0\.12/g)?.length, 1);
  assert.doesNotMatch(page({}), /opacity:0\.12/, 'nothing faded where nobody asks for it');
});

test('a purchase of a sealed product is of the game the app is in', async () => {
  const { default: SealedPurchaseForm } = await load('/src/components/SealedPurchaseForm.jsx');
  const form = (props) => () => render(SealedPurchaseForm, { onSaved: noop, onCancel: noop, ...props });
  assert.match(await inGame('', form()), /game-chips.*aria-pressed="true">Pokémon</);
  assert.doesNotMatch(await inGame('mtg', form()), /game-chips|<select/);
  assert.doesNotMatch(await inGame('', form({ initial: { id: 1, product_name: 'Booster Box', game: 'mtg', quantity: 1 } })), /game-chips/, 'one bought already has its game');
});

test('a trade picks from the game the app is in, and says what there is of others', async () => {
  const { default: ItemPicker } = await load('/src/components/transfers/ItemPicker.jsx');
  const { DEFAULT_PICKER_FILTERS } = await load('/src/utils/transferView.js');
  const items = [pikachu, angel].map(card => ({ ...card, type: 'card', id: card.entry_id }));
  const picker = () => render(ItemPicker, {
    idPrefix: 'offer', items: [...items, { type: 'sealed', id: 9, product_name: 'Collector Booster', game: 'mtg' }], selected: { 'card:2': { type: 'card', id: 2, quantity: 1 } },
    filters: DEFAULT_PICKER_FILTERS, onPick: noop, onQuantity: noop, onFiltersChange: noop, onShowDetails: noop, emptyText: 'Nothing',
  });
  const own = await inGame('pokemon', picker);
  assert.match(plain(own), /1 Pokémon item\. 2 from other games are in here too: 2 Magic\. Pokémon Everything/);
  assert.equal(own.match(/<article /g).length, 1);
  assert.match(own.split('<article ')[0], /Lightning Angel/, 'one picked before stays among those picked');
  assert.doesNotMatch(own, /id="offer-game"/);
  assert.equal((await inGame('', picker)).match(/<article /g).length, 3);
});

test('the games side by side: cards, worth, change and what is not put away', async () => {
  const { default: GamesTable } = await load('/src/components/GamesTable.jsx');
  localStorage.setItem('bindarr_currency', 'USD');
  const games = [{ game: 'pokemon', cards: 1200, value: 4310.22, change: 186.4, unsorted: 24 }, { game: 'mtg', cards: 2, value: null, change: null, unsorted: 0 }];
  const text = plain(render(GamesTable, { games, currency: 'USD' }));
  assert.match(text, /Pokémon 1,200 cards, 24 [^$]*\$4,310\.22 \+\$186\.40 \+\$186\.40 1,200 24/);
  assert.match(text, /Magic: The Gathering 2 cards — — 2 0$/, 'no price is not nothing');
});

test('the scanner names the game a card looks like and offers to go on in it', async () => {
  const { default: OtherGame } = await load('/src/components/scanner/OtherGame.jsx');
  const html = render(OtherGame, { game: 'mtg', onSwitch: noop });
  assert.match(plain(html), /This looks like a Magic card\. Switch to Magic$/);
  assert.match(html, /role="status".*class="game-tile" data-game="mtg" aria-hidden="true"/);
});

test('which games are shown is asked in Settings and in setup, and which one to open in nowhere', async () => {
  const user = { id: 1, username: 'ash', role: 'admin', ui_prefs: {} };
  const { default: Settings } = await load('/src/components/Settings.jsx');
  const settings = await inGame('pokemon', () => render(Settings, { user, onUpdateUser: noop, showToast: noop }));
  assert.match(settings, /class="game-row" data-game="gundam"/);
  assert.doesNotMatch(settings, /default-game|Default Card Type/);
  const { default: SetupWizard } = await load('/src/components/SetupWizard.jsx');
  const { SETUP_STEPS } = await load('/src/utils/setupWizard.js');
  const steps = SETUP_STEPS.map((_, initialStep) => render(SetupWizard, { user, initialStep, onUpdateUser: noop, onClose: noop, showToast: noop }));
  assert.equal(steps.filter(html => /What do you collect\?.*class="game-row" data-game="gundam"/.test(html)).length, 1);
});

test('"Switched to Magic" goes once the game is changed again, and takes no other message along', async () => {
  const { forgetCurrentGame, setCurrentGame } = await load('/src/utils/currentGame.js');
  const { saySwitched } = await load('/src/utils/useAdoptGame.js');
  const { dismissToast, getToast, showToast } = await load('/src/utils/toast.js');
  const t = (key, params) => `${key} ${Object.values(params)}`;
  const say = () => saySwitched(t, { game: 'mtg', before: 'pokemon', what: 'list', back: noop });
  try {
    setCurrentGame('mtg');
    say();
    assert.deepEqual([getToast().message, getToast().actionLabel], ['game.switchedFor.list Magic', 'game.backTo Pokémon']);
    setCurrentGame('mtg');
    assert.ok(getToast(), 'still in Magic');
    setCurrentGame('pokemon');
    assert.equal(getToast(), null, 'there is nothing to go back from any more');

    setCurrentGame('mtg');
    say();
    showToast('Saved');
    setCurrentGame('');
    assert.equal(getToast().message, 'Saved');
  } finally {
    dismissToast();
    forgetCurrentGame();
  }
});
