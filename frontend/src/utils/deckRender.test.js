// The deck screens, rendered with react-dom/server through Vite's SSR loader (as
// renderSmoke.test.js does for every view): their text comes from en.json, a
// counted phrase is not preceded by its own number again, and a deck's badge
// names its own game.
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
  { id: 1, name: 'Ink Tide', game: 'lorcana', total_cards: 12, target_size: 60, category: 'Casual', description: '', created_at: '2026-01-02T00:00:00Z' },
  { id: 2, name: 'Sol Tron', game: 'mtg', total_cards: 100, target_size: 100, category: 'Competitive', description: 'Big mana', created_at: '2026-01-01T00:00:00Z', checked_out: 1, checked_out_at: '2026-01-03T00:00:00Z' },
];

const listProps = (mode) => ({
  decks: DECKS, loading: false, checkingOut: false,
  deckSearchTerm: '', setDeckSearchTerm: noop,
  deckStatusFilter: 'all', setDeckStatusFilter: noop, deckSortBy: 'created_desc', setDeckSortBy: noop,
  deckSelectionViewMode: mode, setDeckSelectionViewMode: noop,
  setShowCreateModal: noop, openDeck: noop, handleCheckout: noop, handleReturn: noop, handleDeleteDeck: noop,
});

for (const mode of ['grid', 'table']) {
  test(`the deck list (${mode}) labels each deck with its own game and its counts`, async () => {
    const { default: DeckList } = await load('/src/components/deck/DeckList.jsx');
    const html = render(DeckList, listProps(mode));
    const shown = text(html);
    // The badge sits after the name on a card and before it in a table row.
    assert.match(shown, /Ink Tide Lorcana|Lorcana Ink Tide/, 'a Lorcana deck is labelled Lorcana');
    assert.doesNotMatch(shown, /Ink Tide Pokémon|Pokémon Ink Tide/, 'not Pokémon');
    assert.match(shown, /12 \/ 60 cards/);
    assert.match(shown, /Casual/);
    assert.match(shown, /In Play/);
    // Every icon-only delete button has a name.
    assert.equal((html.match(/aria-label="Delete Deck"/g) || []).length, DECKS.length);
  });
}

test('in one game its decks are listed, without saying so on each', async () => {
  const { default: DeckList } = await load('/src/components/deck/DeckList.jsx');
  setCurrentGame('mtg');
  try {
    for (const mode of ['grid', 'table']) {
      const shown = text(render(DeckList, listProps(mode)));
      assert.match(shown, /Sol Tron/);
      assert.doesNotMatch(shown, /Ink Tide|Lorcana|Magic/);
    }
    setCurrentGame('pokemon');
    assert.match(text(render(DeckList, listProps('table'))), /No Pokémon decks yet.*Create Deck.*Import a decklist/);
  } finally {
    setCurrentGame('');
  }
});

test('on a phone every deck is a card, whichever view is chosen', async () => {
  const { default: DeckList } = await load('/src/components/deck/DeckList.jsx');
  assert.match(render(DeckList, listProps('table')), /<table/);
  globalThis.matchMedia = (query) => ({ matches: query === '(max-width: 768px)', addEventListener: noop, removeEventListener: noop });
  try {
    const html = render(DeckList, listProps('table'));
    assert.doesNotMatch(html, /<table/);
    assert.doesNotMatch(text(html), /Table/, 'no view to switch to');
    for (const action of ['Open', 'Checkout', 'Return']) assert.match(text(html), new RegExp(action));
    assert.equal((html.match(/aria-label="Delete Deck"/g) || []).length, DECKS.length);
  } finally {
    delete globalThis.matchMedia;
  }
});

test('with no decks the screen says what they are for and offers one', async () => {
  const { default: DeckList } = await load('/src/components/deck/DeckList.jsx');
  const shown = text(render(DeckList, { ...listProps('table'), decks: [] }));
  assert.match(shown, /No decks yet/);
  assert.match(shown, /Create Deck/);
  assert.match(shown, /Import a decklist/);
  assert.doesNotMatch(shown, /match your filter|All Statuses/);
  assert.doesNotMatch(text(render(DeckList, { ...listProps('table'), decks: [], loadFailed: true })), /No decks yet/,
    'a list that failed to load is not an empty one');
});

test('decks hidden by a filter are said to be, with a button that clears it', async () => {
  const { default: DeckList } = await load('/src/components/deck/DeckList.jsx');
  const shown = text(render(DeckList, { ...listProps('table'), deckSearchTerm: 'nothing has this name' }));
  assert.match(shown, /No decks match your filter/);
  assert.match(shown, /Clear Filters/);
  assert.doesNotMatch(shown, /No decks yet/);
});

test('the deck list header follows the theme instead of a fixed dark gradient', async () => {
  const { default: DeckList } = await load('/src/components/deck/DeckList.jsx');
  const html = render(DeckList, listProps('grid'));
  assert.doesNotMatch(html, /rgba\(30, 41, 59/);
  assert.doesNotMatch(html, /rgba\(15, ?23, ?42, ?0\.(65|8)\)/);
});

test('an open deck heads its groups with real plurals and says each count once', async () => {
  const { default: DeckEditor } = await load('/src/components/deck/DeckEditor.jsx');
  const { rulesFor } = await load('/src/utils/deckRules.js');
  const activeDeck = {
    id: 2, name: 'Sol Tron', game: 'mtg', format: 'Standard', target_size: 60, checked_out: 0,
    cards: [
      { id: 'mtg-a', name: 'Opt', quantity: 2, owned_qty: 4, subtypes: ['Instant'], set_name: 'Set', number: '1' },
      { id: 'mtg-b', name: 'Divination', quantity: 1, owned_qty: 1, subtypes: ['Sorcery'], set_name: 'Set', number: '2' },
    ],
  };
  const html = render(DeckEditor, {
    activeDeck, deckGame: 'mtg', deckRules: rulesFor('mtg', 'Standard'), showToast: noop,
    deckDraft: null, setDeckDraft: noop, handleSaveDeckProperties: noop,
    openDeck: noop, setShowExportModal: noop, setShowImportModal: noop, loadDeckDetails: noop,
    checkingOut: false, handleCheckout: noop, handleReturn: noop, startSimulator: noop,
    searchQuery: '', setSearchQuery: noop, searching: false, searchResults: [], handleSearchCards: noop,
    savingCard: false, atCopyLimit: () => false, copyLimitText: () => '', handleAddCardToDeck: noop, handleUpdateCardQty: noop, handleToggleCommander: noop,
    cardDisplayMode: 'list', setCardDisplayMode: noop, deckCardSortBy: 'type', setDeckCardSortBy: noop, deckCardLocations: {}, setPreviewCard: noop,
  });
  const shown = text(html);
  assert.match(shown, /Sorceries/);
  assert.match(shown, /Instants/);
  assert.doesNotMatch(shown, /Sorcerys|Instantss/);
  assert.match(shown, /\(3 \/ 60 cards\)/);
  // Standard keeps a sideboard, so the list is the main deck and an empty
  // sideboard follows it.
  assert.match(shown, /Main Deck \(3 \/ 60\)/);
  assert.match(shown, /Sideboard \(0 \/ 15\)/);
  // Deck Health: "2 titles", not "2 2 titles".
  assert.match(shown, /Unique Cards: 2 titles/);
  assert.doesNotMatch(shown, /\b2 2 titles\b/);
  assert.match(html, /aria-label="Back to decks"/);
});

// #184: tokens under their own heading and outside the count, the mana value in
// the list, the copy count off the card art, and a "+" that says why it can't add.
test('an open Magic deck lists tokens apart, shows mana value, and explains a blocked "+"', async () => {
  const { default: DeckEditor } = await load('/src/components/deck/DeckEditor.jsx');
  const { rulesFor } = await load('/src/utils/deckRules.js');
  const activeDeck = {
    id: 3, name: 'Goblins', game: 'mtg', format: 'Modern', target_size: 60, checked_out: 0,
    cards: [
      { id: 'mtg-guide', name: 'Goblin Guide', quantity: 2, owned_qty: 2, cmc: 1, subtypes: ['Creature', 'Goblin', 'Scout'], set_name: 'Set', number: '1' },
      { id: 'mtg-token', name: 'Goblin', quantity: 3, owned_qty: 3, cmc: 0, subtypes: ['Token', 'Creature', 'Goblin'], set_name: 'Tokens', number: 'T1' },
      { id: 'mtg-mountain', name: 'Mountain', quantity: 1, owned_qty: 9, cmc: 0, subtypes: ['Basic', 'Land', 'Mountain'], set_name: 'Set', number: '9' },
    ],
  };
  const props = (cardDisplayMode) => ({
    activeDeck, deckGame: 'mtg', deckRules: rulesFor('mtg', 'Modern'), showToast: noop,
    deckDraft: null, setDeckDraft: noop, handleSaveDeckProperties: noop,
    openDeck: noop, setShowExportModal: noop, setShowImportModal: noop, loadDeckDetails: noop,
    checkingOut: false, handleCheckout: noop, handleReturn: noop, startSimulator: noop,
    searchQuery: '', setSearchQuery: noop, searching: false, searchResults: [], handleSearchCards: noop,
    savingCard: false, atCopyLimit: () => false, copyLimitText: () => '', handleAddCardToDeck: noop, handleUpdateCardQty: noop, handleToggleCommander: noop,
    cardDisplayMode, setCardDisplayMode: noop, deckCardSortBy: 'type', setDeckCardSortBy: noop, deckCardLocations: {}, setPreviewCard: noop,
  });

  const list = render(DeckEditor, props('list'));
  const shown = text(list);
  assert.match(shown, /Tokens/);
  // 2 Goblin Guide + 1 Mountain; the 3 Goblin tokens are not in the count.
  assert.match(shown, /\(3 \/ 60 cards\)/);
  assert.match(shown, /Unique Cards: 2 titles/);
  assert.ok(shown.indexOf('Creatures') < shown.indexOf('Goblin Guide') && shown.indexOf('Goblin Guide') < shown.indexOf('Tokens'),
    'the token is listed under Tokens, after the creatures');
  assert.match(shown, /MV 1/);
  assert.doesNotMatch(shown, /MV 0/, 'lands and tokens show no mana value');
  // Both copies owned are in the deck: "+" stays pressable and says why it can't add.
  assert.match(list, /title="You only own 2 copies of Goblin Guide\."/);
  assert.doesNotMatch(list, /<button[^>]*disabled=""[^>]*aria-label="Increase quantity"/);

  const grid = render(DeckEditor, props('grid'));
  assert.match(text(grid), /x2/);
  assert.doesNotMatch(grid, /position:absolute;top:4px;right:4px/, 'the copy count no longer sits on the card art');
});

// #200: the sideboard is listed under the main deck with its own count, counted
// apart from the deck (and its charts), and each card moves one copy across.
const editorProps = (activeDeck, deckRules, extra = {}) => ({
  activeDeck, deckGame: activeDeck.game, deckRules, showToast: noop,
  deckDraft: null, setDeckDraft: noop, handleSaveDeckProperties: noop,
  openDeck: noop, setShowExportModal: noop, setShowImportModal: noop, loadDeckDetails: noop,
  checkingOut: false, handleCheckout: noop, handleReturn: noop, startSimulator: noop,
  searchQuery: '', setSearchQuery: noop, searching: false, searchResults: [], handleSearchCards: noop,
  savingCard: false, atCopyLimit: () => false, copyLimitText: () => '', handleAddCardToDeck: noop, handleUpdateCardQty: noop, handleToggleCommander: noop,
  addBoard: 'main', setAddBoard: noop, handleMoveCard: noop,
  cardDisplayMode: 'list', setCardDisplayMode: noop, deckCardSortBy: 'type', setDeckCardSortBy: noop, deckCardLocations: {}, setPreviewCard: noop,
  ...extra,
});

test('an open deck lists its sideboard under the main deck, counted apart', async () => {
  const { default: DeckEditor } = await load('/src/components/deck/DeckEditor.jsx');
  const { rulesFor } = await load('/src/utils/deckRules.js');
  const activeDeck = {
    id: 4, name: 'Burn', game: 'mtg', format: 'Modern', target_size: 60, checked_out: 0,
    cards: [
      { id: 'mtg-bolt', name: 'Lightning Bolt', quantity: 3, owned_qty: 4, cmc: 1, subtypes: ['Instant'], set_name: 'Set', number: '1', board: 'main' },
      { id: 'mtg-bolt', name: 'Lightning Bolt', quantity: 1, owned_qty: 4, cmc: 1, subtypes: ['Instant'], set_name: 'Set', number: '1', board: 'side' },
      { id: 'mtg-pyro', name: 'Pyroblast', quantity: 2, owned_qty: 2, cmc: 1, subtypes: ['Instant'], set_name: 'Set', number: '2', board: 'side' },
    ],
  };
  for (const mode of ['list', 'grid']) {
    const html = render(DeckEditor, editorProps(activeDeck, rulesFor('mtg', 'Modern'), { cardDisplayMode: mode }));
    const shown = text(html);
    assert.match(shown, /\(3 \/ 60 cards \+ 3 in sideboard\)/, 'the header counts the main deck, then the sideboard');
    assert.match(shown, /Main Deck \(3 \/ 60\)/);
    assert.match(shown, /Sideboard \(3 \/ 15\)/);
    // A grid tile is the card's art, without its name.
    if (mode === 'list') {
      assert.ok(shown.indexOf('Main Deck') < shown.indexOf('Pyroblast') && shown.indexOf('Sideboard (3 / 15)') < shown.indexOf('Pyroblast'),
        'the sideboard comes under the main deck');
    }
    assert.match(shown, /Unique Cards: 1 title/, 'Deck Health counts the main deck');
    assert.match(shown, /Sideboard: 3 \/ 15 cards/);
    assert.match(shown, /count the main deck; the sideboard is counted on its own/);
    // One arrow per row: two main deck rows' worth down, side rows' up.
    assert.equal((html.match(/aria-label="Move one copy to the sideboard"/g) || []).length, 1);
    assert.equal((html.match(/aria-label="Move one copy to the main deck"/g) || []).length, 2);
  }
  // Supertype breakdown: the three main deck Bolts only.
  assert.match(text(render(DeckEditor, editorProps(activeDeck, rulesFor('mtg', 'Modern')))), /Instants: 3/);
  // The pull list names a card's four copies once; each row shows its own, the
  // main deck's first.
  const withCopies = { ...activeDeck, cards: activeDeck.cards.map(c => ({ ...c, allocated_qty: c.quantity })) };
  const deckCardLocations = { 'mtg-bolt': [
    { take: 2, location_name: 'Red Binder', compartment_display: 'Page 1' },
    { take: 2, location_name: 'Bulk Box', compartment_display: null },
  ] };
  const placed = text(render(DeckEditor, editorProps(withCopies, rulesFor('mtg', 'Modern'), { deckCardLocations })));
  assert.match(placed, /Lightning Bolt MV 1 Set • #1 ×2 Red Binder · Page 1, Bulk Box .*Sideboard \(3 \/ 15\) Lightning Bolt MV 1 Set • #1 Bulk Box /);
  // Adding can go to either board; the picked one is pressed.
  const adding = render(DeckEditor, editorProps(activeDeck, rulesFor('mtg', 'Modern'), { addBoard: 'side' }));
  assert.match(adding, /aria-pressed="true"[^>]*>Sideboard</);
});

test('a Commander deck keeps only a companion outside it, and no crown there', async () => {
  const { default: DeckEditor } = await load('/src/components/deck/DeckEditor.jsx');
  const { rulesFor } = await load('/src/utils/deckRules.js');
  const empty = { id: 5, name: 'Krenko', game: 'mtg', format: 'Commander / EDH', target_size: 100, checked_out: 0, cards: [
    { id: 'mtg-krenko', name: 'Krenko, Mob Boss', quantity: 1, owned_qty: 1, subtypes: ['Legendary', 'Creature', 'Goblin'], set_name: 'Set', number: '1', board: 'main', is_commander: 1 },
  ] };
  assert.match(text(render(DeckEditor, editorProps(empty, rulesFor('mtg', 'Commander / EDH')))), /only a companion waiting outside the deck/);
  const withSide = { ...empty, cards: [...empty.cards,
    { id: 'mtg-lurrus', name: 'Lurrus of the Dream-Den', quantity: 1, owned_qty: 1, subtypes: ['Legendary', 'Creature', 'Cat'], set_name: 'Set', number: '2', board: 'side' },
  ] };
  const html = render(DeckEditor, editorProps(withSide, rulesFor('mtg', 'Commander / EDH')));
  assert.match(text(html), /Sideboard \(1 \/ 1\)/);
  assert.equal((html.match(/aria-label="Make commander"/g) || []).length, 1, 'the crown is on the main deck card only');
});

test('a game that keeps no sideboard shows one only when the deck has one', async () => {
  const { default: DeckEditor } = await load('/src/components/deck/DeckEditor.jsx');
  const { rulesFor } = await load('/src/utils/deckRules.js');
  const deck = { id: 6, name: 'Pika', game: 'pokemon', format: 'Standard', target_size: 60, checked_out: 0, cards: [
    { id: 'sv1-1', name: 'Pikachu', quantity: 4, owned_qty: 4, supertype: 'Pokémon', set_name: 'Set', number: '1' },
  ] };
  const plain = render(DeckEditor, editorProps(deck, rulesFor('pokemon', 'Standard')));
  assert.match(text(plain), /Deck Cards \(4 \/ 60\)/);
  assert.doesNotMatch(text(plain), /Sideboard|Add to:/);
  assert.doesNotMatch(plain, /Move one copy/);
  // A list imported with a sideboard keeps it in sight, and each card can go back.
  const imported = { ...deck, cards: [...deck.cards, { id: 'sv1-2', name: 'Raichu', quantity: 1, owned_qty: 1, supertype: 'Pokémon', set_name: 'Set', number: '2', board: 'side' }] };
  const html = render(DeckEditor, editorProps(imported, rulesFor('pokemon', 'Standard')));
  assert.match(text(html), /Sideboard \(1\)/);
  assert.equal((html.match(/aria-label="Move one copy to the main deck"/g) || []).length, 1);
  assert.doesNotMatch(html, /Move one copy to the sideboard/);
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
