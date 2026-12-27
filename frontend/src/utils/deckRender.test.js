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
  assert.match(shown, /12\/60 cards/);
  assert.match(shown, /Unfinished/);
  assert.match(shown, /Taken out January 3/);
  assert.match(shown, /Put back/);
  assert.match(shown, /3 missing · \$14\.20 List missing cards/);
  assert.match(shown, /Ready to play/);
  assert.match(shown, /Its deck box/);
  assert.match(shown, /100 cards · \$64\.10/);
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
  assert.match(filtered, /No decks found/);
  assert.match(filtered, /Clear filters/);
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
  assert.match(shown, /4\/60 cards/);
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
    { take: 3, location_id: 1, location_name: 'Red Binder', location_type: 'Binder', compartment_idx: 1, compartment_label: null, compartment_display: 'Page 1' },
    { take: 1, location_id: 2, location_name: 'Bulk Box', location_type: 'Box', compartment_idx: null, compartment_display: null },
  ] };
  const main = text(await page(deck, 'Modern', { locations })());
  assert.match(main, /3 cards · 3 sideboard/);
  assert.match(main, /Main 3 Sideboard 3/);
  assert.match(main, /×3 Red Binder, Page 1/);
  assert.doesNotMatch(main, /Bulk Box/);
  assert.match(main, /1 missing/);
  const side = text(await page(deck, 'Modern', { locations, board: 'side' })());
  assert.match(side, /Pyroblast/);
  assert.match(side, /Bulk Box/);
  assert.match(side, /1 missing/);
});

test('where a card is kept is said in the app\'s language', async () => {
  const { formatCardLocations } = await load('/src/components/deck/deckHelpers.js');
  const echo = (key, vars) => (vars ? `${key}(${vars.number})` : key);
  const kept = { take: 1, location_id: 1, location_name: 'Red Binder', location_type: 'Binder', compartment_idx: 2, compartment_label: null, compartment_display: 'Page 2' };
  assert.equal(formatCardLocations(echo, [kept, { ...kept, take: 2 }]), '×3 Red Binder, loc.pageName(2)');
  assert.equal(formatCardLocations(echo, [{ ...kept, compartment_label: 'Holos', compartment_display: 'Holos' }]), 'Red Binder, Holos');
  assert.equal(formatCardLocations(echo, [{ take: 1, location_id: null, location_name: 'Unsorted', compartment_display: null }]), 'cards.unsorted');
  // A server older than the app names the page in English and sends nothing else.
  assert.equal(formatCardLocations(echo, [{ take: 1, location_id: 1, location_name: 'Red Binder', location_type: 'Binder', compartment_display: 'Page 2' }]), 'Red Binder, Page 2');
});

test('a game that keeps no sideboard shows one only when the deck has one', async () => {
  const pika = card('sv1-1', 'Pikachu', { quantity: 4, supertype: 'Pokémon', subtypes: [], cmc: null });
  assert.doesNotMatch(text(await page({ id: 6, name: 'Pika', game: 'pokemon', cards: [pika] }, 'Standard')()), /Sideboard/);
  const imported = { id: 6, name: 'Pika', game: 'pokemon', cards: [pika, { ...pika, id: 'sv1-2', name: 'Raichu', quantity: 1, board: 'side' }] };
  assert.match(text(await page(imported, 'Standard')()), /Sideboard 1/);
});

test('a hand can be drawn from a deck, but not in Riftbound', async () => {
  const shown = (game, format) => page({ id: 8, name: 'Deck', game, cards: [card('a', 'Jinx', {})] }, format)();
  assert.match(await shown('mtg', 'Modern'), /aria-label="Draw a hand"/);
  assert.doesNotMatch(await shown('riftbound', 'Constructed'), /Draw a hand/);
});

test('the opening hand is dealt as the game deals it', async () => {
  const { default: DeckHandDialog } = await load('/src/components/deck/DeckHandDialog.jsx');
  const dealt = (game, cards, format) => render(DeckHandDialog, { deck: { format, cards }, game, onClose: noop, onPreview: noop });
  const inHand = (html) => [...html.matchAll(/<li><button type="button" aria-label="([^"]*)"/g)].map(m => m[1]);
  const onePiece = dealt('onepiece', [
    card('l', 'Luffy', { supertype: 'Leader', subtypes: [], attributes: { Life: '4' } }), card('n', 'Nami', { supertype: 'Character', subtypes: [], quantity: 50 }),
  ], 'Standard');
  assert.deepEqual(inHand(onePiece), Array(5).fill('Nami'));
  assert.match(text(onePiece), /4 life cards set aside 41 cards left New hand Draw a card/);
  const edh = dealt('mtg', [card('k', 'Krenko', { is_commander: 1 }), card('m', 'Mountain', { quantity: 99, subtypes: ['Basic', 'Land'] })], 'Commander / EDH');
  assert.deepEqual(inHand(edh), Array(7).fill('Mountain'));
  assert.match(text(edh), /92 cards left New hand Mulligan to 6 Draw a card/);
  assert.doesNotMatch(text(edh), /set aside/);
  const pokemon = text(dealt('pokemon', [card('p', 'Pikachu', { supertype: 'Pokémon', subtypes: [], quantity: 60 })], 'Standard'));
  assert.match(pokemon, /6 prize cards set aside 47 cards left New hand Draw a card/);
});

test('a deck that is out says since when and offers to take it back', async () => {
  const shown = text(await page({ id: 7, name: 'Away', game: 'mtg', checked_out: 1, checked_out_at: '2026-01-03T12:00:00Z', cards: [] }, 'Modern')());
  assert.match(shown, /Taken out January 3/);
  assert.match(shown, /Put back/);
  assert.match(shown, /No cards yet/);
});
