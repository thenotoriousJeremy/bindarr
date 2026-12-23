// The deck screens, rendered with react-dom/server through Vite's SSR loader (as
// renderSmoke.test.js does for every view): their text comes from en.json, a
// deck says where it stands, and a counted phrase has its number once.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
let vite;
let React;
let renderToString;
const load = (path) => vite.ssrLoadModule(path);
const render = (Component, props) => renderToString(React.createElement(Component, props));
// Text only, so assertions read like what is on screen. React separates
// adjacent text with <!-- --> comments, which are not on screen.
const text = (html) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

let renderer;
let setCurrentGame;
before(async () => {
  renderer = await startRenderer();
  ({ vite, React, renderToString } = renderer);
  ({ setCurrentGame } = await load('/src/utils/currentGame.js'));
  setCurrentGame(''); // All games
});

after(async () => { await renderer?.close(); });

const DECKS = [
  { id: 1, name: 'Ink Tide', game: 'lorcana', format: 'Core Constructed', total_cards: 12, target_size: 60, short_count: 0, value: {}, pictures: [], created_at: '2026-01-02T00:00:00Z' },
  { id: 2, name: 'Sol Tron', game: 'mtg', format: 'Commander / EDH', total_cards: 100, target_size: 100, short_count: 0, value: { USD: 64.1 }, pictures: [], checked_out: 1, checked_out_at: '2026-01-03T12:00:00Z' },
  { id: 3, name: 'Burn', game: 'mtg', format: 'Modern', total_cards: 60, target_size: 60, short_count: 3, short_value: { USD: 14.2 }, value: {}, pictures: [] },
  { id: 4, name: 'Elves', game: 'mtg', format: 'Modern', total_cards: 60, target_size: 60, short_count: 0, value: {}, pictures: [], place: { name: 'Elves box', type: 'Deck Box', row: null } },
];

const overview = (extra = {}) => ({
  decks: DECKS, loading: false, loadFailed: false, onRetry: noop, busy: false,
  find: { term: '', status: 'all', sort: 'created_desc' }, setFind: noop,
  onNew: noop, onPaste: noop, onReadyMade: noop, onOpen: noop, onReturn: noop, onWant: noop,
  ...extra,
});

test('the overview says where each deck stands, and names its game in All games', async () => {
  const { default: DeckOverview } = await load('/src/components/deck/DeckOverview.jsx');
  const shown = text(render(DeckOverview, overview()));
  assert.match(shown, /4 decks/);
  assert.match(shown, /Lorcana/);
  assert.match(shown, /12 of 60 so far/);
  assert.match(shown, /Not finished/);
  assert.match(shown, /Out since/);
  assert.match(shown, /It’s back/);
  assert.match(shown, /3 cards short/);
  assert.match(shown, /Want them, \$14\.20/);
  assert.match(shown, /Ready to play/);
  assert.match(shown, /In its deck box/);
  assert.match(shown, /100 cards, \$64\.10/);
});

test('in one game its decks are listed, without saying so on each', async () => {
  const { default: DeckOverview } = await load('/src/components/deck/DeckOverview.jsx');
  setCurrentGame('mtg');
  try {
    const shown = text(render(DeckOverview, overview()));
    assert.match(shown, /Sol Tron/);
    assert.doesNotMatch(shown, /Ink Tide|Lorcana|Magic/);
    setCurrentGame('pokemon');
    assert.match(text(render(DeckOverview, overview())), /No Pokémon decks yet.*New deck.*Paste a list/);
  } finally {
    setCurrentGame('');
  }
});

test('an empty list, a failed one and a filtered one say different things', async () => {
  const { default: DeckOverview } = await load('/src/components/deck/DeckOverview.jsx');
  assert.match(text(render(DeckOverview, overview({ decks: [] }))), /No decks yet/);
  assert.doesNotMatch(text(render(DeckOverview, overview({ decks: [], loadFailed: true }))), /No decks yet/);
  const filtered = text(render(DeckOverview, overview({ find: { term: 'nothing has this name', status: 'all', sort: 'created_desc' } })));
  assert.match(filtered, /No decks match your filter/);
  assert.match(filtered, /Clear Filters/);
});

const page = (deck, format, extra = {}) => async () => {
  const { default: DeckPage } = await load('/src/components/deck/DeckPage.jsx');
  const { rulesFor } = await load('/src/utils/deckRules.js');
  return render(DeckPage, {
    deck: { target_size: 60, checked_out: 0, format, ...deck }, place: null, game: deck.game, rules: rulesFor(deck.game, format),
    onBack: noop, board: 'main', onBoard: noop, view: { by: 'kind', view: 'list', onBy: noop, onView: noop }, locations: {},
    saving: false, busy: false, blocked: () => null, inDeck: () => 0, onPut: noop, onQty: noop, onMove: noop, onCommander: noop,
    onPreview: noop, onWant: noop, onHand: noop, onCopy: noop, onTake: noop, onDialog: noop, onDuplicate: noop, onDelete: noop,
    onAnyPrinting: noop, showToast: noop,
    ...extra,
  });
};
const card = (id, name, extra) => ({ id, name, quantity: 1, owned_qty: 4, missing_qty: 0, set_name: 'Set', number: '1', board: 'main', subtypes: ['Instant'], cmc: 1, ...extra });

test('an open deck heads its groups with real plurals and lists tokens outside the count (#184)', async () => {
  const html = await page({ id: 3, name: 'Goblins', game: 'mtg', cards: [
    card('a', 'Goblin Guide', { quantity: 2, subtypes: ['Creature', 'Goblin'] }),
    card('b', 'Opt', {}),
    card('c', 'Divination', { subtypes: ['Sorcery'], cmc: 3 }),
    card('t', 'Goblin', { quantity: 3, cmc: 0, subtypes: ['Token', 'Creature'] }),
  ] }, 'Modern', { blocked: (c) => (c.id === 'a' ? 'You only own 2 copies.' : null) })();
  const shown = text(html);
  assert.match(shown, /Creatures 2.*Instants 1.*Sorceries 1.*Tokens 3/);
  assert.match(shown, /Main 4/);
  assert.match(shown, /4 of 60 cards/);
  assert.match(shown, /You have every card/);
  // A blocked "+" stays pressable and says why.
  assert.match(html, /title="You only own 2 copies\."/);
  assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*aria-label="Increase quantity"/);
  assert.match(html, /aria-label="Back to decks"/);
});

test('the sideboard is its own list, counted apart (#200)', async () => {
  const deck = { id: 4, name: 'Burn', game: 'mtg', cards: [
    card('bolt', 'Lightning Bolt', { quantity: 3, allocated_qty: 3 }),
    card('bolt', 'Lightning Bolt', { quantity: 1, allocated_qty: 1, board: 'side' }),
    card('pyro', 'Pyroblast', { quantity: 2, board: 'side', missing_qty: 1 }),
  ] };
  const locations = { bolt: [
    { take: 3, location_name: 'Red Binder', compartment_display: 'Page 1' },
    { take: 1, location_name: 'Bulk Box', compartment_display: null },
  ] };
  const main = text(await page(deck, 'Modern', { locations })());
  assert.match(main, /3 cards and 3 in the sideboard/);
  assert.match(main, /Main 3 Sideboard 3/);
  assert.match(main, /×3 Red Binder · Page 1/);
  assert.doesNotMatch(main, /Bulk Box/);
  assert.match(main, /1 card short/);
  const side = text(await page(deck, 'Modern', { locations, board: 'side' })());
  assert.match(side, /Pyroblast/);
  assert.match(side, /Bulk Box/);
  assert.match(side, /need 1/);
});

test('a game that keeps no sideboard shows one only when the deck has one', async () => {
  const pika = card('sv1-1', 'Pikachu', { quantity: 4, supertype: 'Pokémon', subtypes: [], cmc: null });
  assert.doesNotMatch(text(await page({ id: 6, name: 'Pika', game: 'pokemon', cards: [pika] }, 'Standard')()), /Sideboard/);
  const imported = { id: 6, name: 'Pika', game: 'pokemon', cards: [pika, { ...pika, id: 'sv1-2', name: 'Raichu', quantity: 1, board: 'side' }] };
  assert.match(text(await page(imported, 'Standard')()), /Sideboard 1/);
});

test('a deck that is out says since when and offers to take it back', async () => {
  const shown = text(await page({ id: 7, name: 'Away', game: 'mtg', checked_out: 1, checked_out_at: '2026-01-03T12:00:00Z', cards: [] }, 'Modern')());
  assert.match(shown, /Out since/);
  assert.match(shown, /It’s back/);
  assert.match(shown, /No cards yet/);
});

test('ContainerList names the kebab button and translates the container type', async () => {
  const { default: ContainerList } = await load('/src/components/storage/ContainerList.jsx');
  const loc = { id: 5, name: 'Main', type: 'Toploader Binder', locked: 0, total_cards: 3 };
  const html = render(ContainerList, {
    locations: [loc], activeLocationId: 5, setActiveLocationId: noop, selectedLoc: loc,
    compartments: [], cardsByCompartment: new Map(), cardsInActiveLocation: [], shownCards: [],
    isBinderType: true, isCustom: false, filingMode: false, moveMode: false, setMoveMode: noop, setPickedEntryId: noop,
    containerViewMode: 'layout', setContainerViewMode: noop, viewMode: 'layout', containerCardScale: 1, setContainerCardScale: noop,
    storage: { selectMode: true, selectedIds: new Set([1]), setSelectMode: noop, exitSelectMode: noop, clearSelection: noop, setSelectedIds: noop, runBulk: noop },
    setShowCreate: noop, handleContainerImportFile: noop, handleToggleContainerLock: noop, handleAddCompartment: noop, handleRemoveCompartment: noop,
    startResort: noop, openContainerSettings: noop, handleDeleteLocation: noop,
  });
  const shown = text(html);
  assert.match(html, /aria-label="Container actions"/);
  assert.match(shown, /Main \(Toploader Binder\)/);
  assert.match(shown, /1 of 0 chosen/);
  assert.match(shown, /All 0/);
});
