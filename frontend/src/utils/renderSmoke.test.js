// Render smoke tests. Everything else in this folder tests plain functions, and
// nothing rendered a component, which is how 1.9.0 shipped a login screen that
// threw on every logout (React refuses an object as a child, and the toast is
// an object). renderHarness.js loads the app through Vite's SSR loader and
// react-dom/server renders the first paint. Effects never run there, so no
// request is made: each view draws its loading state, which is enough to catch
// a broken import, a bad prop or a throw in render.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();
// The network under App.jsx's fetch wrapper, which wraps whatever fetch is there
// when App loads: /api/aborted fails as a cancelled request does, and
// /api/unreachable as a server that cannot be reached.
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes('/api/aborted')) throw Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
  if (url.includes('/api/unreachable')) throw new TypeError('fetch failed');
  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const USER = { id: 1, username: 'ash', role: 'admin', nav_tabs: null };
const noop = () => {};
// A toast pill, as opposed to the always-there region around it.
const TOAST_PILL = /class="toast( toast-action)?"/;

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props);

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

function signOut() {
  localStorage.removeItem('bindarr_token');
  localStorage.removeItem('bindarr_user');
}

function signIn(user = USER) {
  localStorage.setItem('bindarr_token', 'smoke-token');
  localStorage.setItem('bindarr_user', JSON.stringify(user));
}

test('the login screen renders', async () => {
  signOut();
  const { default: App } = await load('/src/App.jsx');
  const toasts = await load('/src/utils/toast.js');
  toasts.dismissToast();
  const html = render(App);
  assert.match(html, /role="status"/, 'the toast region is there before any toast');
  assert.doesNotMatch(html, TOAST_PILL);
});

test('the login screen renders with a toast up (the 1.9.0 logout crash)', async () => {
  signOut();
  const { default: App } = await load('/src/App.jsx');
  const toasts = await load('/src/utils/toast.js');
  toasts.showToast('Logged out');
  const html = render(App);
  assert.match(html, /Logged out/);
  toasts.showToast('Card deleted', { onAction: noop });
  assert.match(render(App), /Undo/, 'an action toast keeps its button on this screen too');
  toasts.dismissToast();
});

test('the signed-in app renders with a toast up', async () => {
  signIn();
  try {
    const { default: App } = await load('/src/App.jsx');
    const toasts = await load('/src/utils/toast.js');
    toasts.showToast('Welcome back');
    const html = render(App);
    assert.match(html, /Welcome back/);
    assert.match(html, /class="nav-tabs"/);
    toasts.dismissToast();
  } finally {
    signOut();
  }
});

test('with nothing pinned, More and the header still reach every tab (#107)', async () => {
  signIn({ ...USER, nav_tabs: [] });
  try {
    const { default: App } = await load('/src/App.jsx');
    const html = render(App);
    assert.match(html, /class="nav-tab nav-more"[^>]*aria-expanded="false"/, 'a closed More button');
    assert.match(html, /<button[^>]*header-tab-btn[^>]*aria-label="Settings"/);
    assert.match(html, /<button[^>]*header-tab-btn[^>]*aria-label="Admin"/);
    assert.doesNotMatch(html, /class="nav-tab[^"]*"[^>]*aria-label="Settings"/, 'Settings is no longer a bar tab');
  } finally {
    signOut();
  }
  signIn({ ...USER, role: 'user' });
  try {
    const { default: App } = await load('/src/App.jsx');
    const html = render(App);
    assert.doesNotMatch(html, /nav-more"/, 'the default bar leaves nothing for More');
    assert.doesNotMatch(html, /aria-label="Admin"/, 'no Admin button for a member');
  } finally {
    signOut();
  }
});

test('the search box and + Add are in the header of every page', async () => {
  signIn();
  try {
    const { default: App } = await load('/src/App.jsx');
    const header = render(App).split('class="nav-tabs"')[0];
    assert.match(header, /<input[^>]*role="combobox"[^>]*aria-expanded="false"/);
    assert.match(header, /<button[^>]*add-menu-button[^>]*aria-label="Add cards"/);
  } finally {
    signOut();
  }
});

test('a cancelled request does not put the app offline; an unreachable server does', async () => {
  await load('/src/App.jsx'); // installs the fetch wrapper
  const offline = await load('/src/utils/offline.js');
  await assert.rejects(fetch('/api/aborted'), { name: 'AbortError' });
  assert.equal(offline.isOffline(), false, 'useApi and the storage loaders abort superseded reads');
  await assert.rejects(fetch('/api/unreachable'), TypeError);
  assert.equal(offline.isOffline(), true);
  await fetch('/api/ok');
  assert.equal(offline.isOffline(), false, 'an answer from the network clears it');
});

test('the shared Toast component never renders an object', async () => {
  const { default: Toast } = await load('/src/components/Toast.jsx');
  assert.match(render(Toast, { toast: 'Plain string' }), /Plain string/);
  assert.match(render(Toast, { toast: { message: 'From an object', id: 3 } }), /From an object/);
  assert.match(render(Toast, { toast: { error: 'From a server body' } }), /From a server body/);
  assert.doesNotMatch(render(Toast, { toast: null }), TOAST_PILL);
});

// Every view App lazy-loads, with the props App gives it.
const VIEWS = {
  Dashboard: { statsTrigger: 0, onNavigate: noop, onOpenSet: noop, setSelectedLocationId: noop, setFocusEntryId: noop, onUpdate: noop, showToast: noop },
  AddCards: { active: true, onAddSuccess: noop, showToast: noop, setActiveTab: noop },
  FindPage: { active: true, statsTrigger: 0, showToast: noop, nav: {}, onProposeTrade: noop, onViewTrade: noop },
  CollectionList: { statsTrigger: 0, onUpdate: noop, showToast: noop, selectedCardFilter: '', setSelectedCardFilter: noop, onNavigate: noop, setSelectedLocationId: noop, setFocusEntryId: noop },
  LocationManager: { statsTrigger: 0, onUpdate: noop, showToast: noop, selectedLocationId: null, setSelectedLocationId: noop, focusEntryId: null, setFocusEntryId: noop },
  SetCompletion: { focusSet: null, statsTrigger: 0, showToast: noop },
  DeckBuilder: { showToast: noop, statsTrigger: 0 },
  Lists: { active: true, statsTrigger: 0, showToast: noop },
  Notes: { showToast: noop },
  SealedList: { showToast: noop },
  Settings: { user: USER, onUpdateUser: noop, showToast: noop, onLeaveDevice: noop, onDataChanged: noop },
  AdminPanel: { showToast: noop, onRunSetup: noop },
  SetupWizard: { user: USER, onUpdateUser: noop, showToast: noop, onClose: noop },
  SharedCollection: { shareToken: 'abc' },
  SharedContainer: { shareToken: 'abc', containerId: '1' },
};

for (const [name, props] of Object.entries(VIEWS)) {
  test(`${name} renders its first paint`, async () => {
    signIn();
    try {
      const { default: View } = await load(`/src/components/${name}.jsx`);
      const html = render(View, props);
      assert.equal(typeof html, 'string');
    } finally {
      signOut();
    }
  });
}

// The panel under the search box (components/finder/FinderPanel.jsx), drawn from
// answers as GET /api/find gives them.
const GENGAR = { id: 'sv3pt5-094', name: 'Gengar', game: 'pokemon', set_id: 'sv3pt5', set_name: '151', number: '094', language: 'English', rarity: 'Uncommon', price_trend: 0.5, price_holofoil: 0.5 };
const OWN = { card: GENGAR, qty: 2, finish: 'Holofoil', condition: 'Near Mint', language: 'English', entries: [8, 7], place: { id: 5, name: 'Kanto binder', type: 'Binder', binder: true, page: { idx: 3, label: null }, slot: 7 }, places: 1, unplaced: 0 };
const FOUND = {
  game: 'pokemon', q: 'gengar', words: ['gengar'], chips: [], bad: [], also: [], fix: null, hints: [], list: { state: 'ready' }, asking: null, error: null,
  have: { copies: 2, cards: 1, rows: [OWN] }, cards: { total: 41, more: true, rows: [{ card: { ...GENGAR, id: 'base3-5', set_name: 'Fossil', number: '5' }, have: 0, entries: [], want: true }] },
  sets: [], places: [], decks: [], recent: [],
};
const NOTHING = { ...FOUND, q: 'zzzz', words: ['zzzz'], have: { copies: 0, cards: 0, rows: [] }, cards: { total: 0, more: false, rows: [] } };
async function drawPanel(answer, more = {}) {
  const { default: FinderPanel } = await load('/src/components/finder/FinderPanel.jsx');
  const { sectionsOf } = await load('/src/utils/finder.js');
  return render(FinderPanel, {
    id: 'panel', rowId: (row) => row.id, chosen: null, line: answer?.q ?? 'gengar', game: 'pokemon', answer, error: null, settled: true, offline: false, phone: false,
    sections: sectionsOf(answer, []), printings: null, sort: 'cheap', said: null, justAdded: null, on: {},
    actions: { countOf: (row) => row.have ?? row.stack.qty, add: noop, remove: noop }, ...more,
  });
}
const plain = (html) => html.replace(/<\/?b>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');

test('the search panel: the user\'s own copies with their place, then every card', async () => {
  const html = await drawPanel(FOUND);
  assert.match(plain(html), /You have 2 .*Gengar .*Kanto binder, page 3, slot 7.*All cards 41 See all 41 .*Fossil/);
  assert.match(html, /class="finder-want"/, 'a heart on the one wanted');
  assert.equal(html.match(/role="row"/g).length, 2);
});

test('the search panel says what it waits for, corrected, could not read or did not find', async () => {
  const loading = plain(await drawPanel({ ...FOUND, list: { state: 'loading' } }));
  assert.match(loading, /Getting the Pokémon card list.*All cards so far 41/);
  assert.match(plain(await drawPanel({ ...FOUND, fix: { from: 'gegnar', to: 'gengar' } })), /gegnar.*gengar/);
  const bad = plain(await drawPanel({ ...FOUND, q: 'gengar foo:1', bad: [{ text: 'foo:1', at: [1], code: 'unknownKeyword', params: { keyword: 'foo' } }] }));
  assert.match(bad, /foo:1.*"foo" is not something to filter by\. The rest is still applied/);
  assert.match(plain(await drawPanel(NOTHING)), /zzzz.*Scan/);
  assert.match(plain(await drawPanel(NOTHING, { offline: true })), /offline/i);
  assert.match(plain(await drawPanel(null, { error: new Error('x') })), /Try again/);
});

test('the search panel for Magic: names, and the printings of the one chosen', async () => {
  const magic = { ...NOTHING, game: 'mtg', q: 'bolt', words: ['bolt'], names: { total: 3, rows: [{ name: 'Lightning Bolt', picture: null, printings: 59, have: 4 }, { name: 'Boltwing Marauder', picture: null, printings: null, have: 0 }] } };
  const bolt = { id: 'printing|a', kind: 'printing', card: { ...GENGAR, id: 'mtg-a', game: 'mtg', name: 'Lightning Bolt', set_name: 'Masters 25', number: '141' }, have: 0, entries: [], want: false };
  const printings = { name: 'Lightning Bolt', rows: [bolt], total: 59, asking: false };
  const text = plain(await drawPanel(magic, { game: 'mtg', printings }));
  assert.match(text, /Lightning Bolt 59 printings .*Boltwing Marauder/);
  assert.match(text, /Masters 25 .*All 59 printings/);
  const phone = plain(await drawPanel(magic, { game: 'mtg', printings, phone: true }));
  assert.doesNotMatch(phone, /Boltwing Marauder/, 'on a phone the printings take the place of the names');
});

test('a stack whose copies cannot be read says so instead of loading for ever', async () => {
  const { default: StackCopies } = await load('/src/components/StackCopies.jsx');
  const draw = (copies) => render(StackCopies, { copies, count: 3, game: 'pokemon', busy: false, onAdjust: noop, onEditGroup: noop, onSplit: noop, onSell: noop });
  assert.match(draw(null), /class="spinner"/);
  assert.doesNotMatch(draw([]), /class="spinner"/);
  assert.match(draw([]), /role="status"/);
});

// Settings → API Keys: which service the card inspector fetches a copy's value
// from (shared/gradedPriceProviders.mjs), with the PokeInvest key beside
// PokemonPriceTracker's. An account that never chose is on the default.
test('Settings shows the price service chosen, and the PokeInvest key', async () => {
  signIn();
  try {
    const { default: Settings } = await load('/src/components/Settings.jsx');
    const fresh = render(Settings, VIEWS.Settings);
    assert.match(fresh, /<option value="pokemonpricetracker" selected="">/);
    assert.match(fresh, /id="settings-pokeinvest-key"/);
    const pokeinvest = render(Settings, { ...VIEWS.Settings, user: { ...USER, graded_price_provider: 'pokeinvest', has_pokeinvest_api_key: true } });
    assert.match(pokeinvest, /<option value="pokeinvest" selected="">/);
    const field = pokeinvest.slice(pokeinvest.indexOf('for="settings-pokeinvest-key"'), pokeinvest.indexOf('id="settings-pokeinvest-key"'));
    assert.match(field, /Saved/, 'the PokeInvest key says it is saved, never what it is');
  } finally {
    signOut();
  }
});

// The import preview Settings and Add Cards open (components/ImportPreviewModal.jsx),
// drawn from a preview as POST /api/import answers one. Here rather than in a file
// of its own: a second Vite server alongside this one slowed the timer-based tests
// running beside them enough to fail.
const IMPORT_PREVIEW = {
  preview: true, kind: 'csv', preset: 'moxfield', detected: 'moxfield',
  headers: ['Count', 'Name', 'Edition', 'Collector Number'],
  columns: { name: 'Name', set_code: 'Edition', number: 'Collector Number', quantity: 'Count' },
  samples: [{ Count: '1', Name: 'Demonic Tutor', Edition: 'cmm', 'Collector Number': '509' }],
  summary: {
    copies: 7, cards: 4, wishlist: 0, finishes: { Normal: 3, Holofoil: 3, Etched: 1 }, games: { mtg: 7 },
    flags: { signed: 0, altered: 2, misprint: 0, proxy: 1, favorite: 0, for_trade: 3 }, graded: 0,
    tags: [{ name: 'Ramp', new: true }], unmatched_rows: 1, unmatched_copies: 1, ambiguous_rows: 1, ambiguous_copies: 1,
    cert_conflicts: 1, skipped_zero: 2, clamped: 0, undated: 0, finish_adjusted: 0,
  },
  matched: [{
    row: 2, key: 'k1', card_id: 'mtg-a', name: 'Demonic Tutor', set: 'cmm', set_name: 'Commander Masters', number: '509', game: 'mtg',
    quantity: 1, wishlist: false, printing: 'Etched', condition: 'Near Mint', language: 'English', flags: [], trade: 1, favorite: false,
    grader: null, grade: null, cert_number: null, tags: ['Ramp'],
  }],
  matched_total: 4,
  resolved: { k1: 'mtg-a' },
  ambiguous: [{ key: 'k3', rows: [4], name: 'Mickey Mouse', set: '1', number: '4', quantity: 1, raw: [{}],
    candidates: [{ card_id: 'lorcana-a', name: 'Mickey Mouse - Brave Little Tailor', set_id: '1', set_name: 'The First Chapter', number: '4' }] }],
  unmatched: [{ row: 6, name: 'Not A Card', set: 'mh3', number: '999', quantity: 1, reason: 'not_found', raw: {} }],
  cert_conflicts: [{ row: 7, name: 'Sol Ring', grader: 'PSA', cert: '111', held_by: 'Sol Ring', earlier_row: null }],
};

test('the import preview names what will be added, and what will not', async () => {
  const { ImportSummary } = await load('/src/components/ImportPreviewModal.jsx');
  const html = render(ImportSummary, { preview: IMPORT_PREVIEW, picks: {}, onPick: noop, onReadAs: noop, onEditColumns: noop, onDownloadLeftOut: noop });
  assert.match(html, /7 copies will be added/);
  assert.match(html, /Moxfield \(detected\)/);
  assert.match(html, /Etched 1/);
  assert.match(html, /New tag: Ramp/);
  assert.match(html, /1 row matches no card/);
  assert.match(html, /aria-label="Card for Mickey Mouse"/);
  assert.match(html, /Row 7: PSA 111 is already in your collection \(Sol Ring\)/);
  assert.match(html, /no such card/);
  assert.match(html, /2 rows won(&#x27;|')t be imported/);
  assert.match(html, /and 3 more rows/);
});

test('the import column mapper offers every column for every field', async () => {
  const { ColumnMapper } = await load('/src/components/ImportPreviewModal.jsx');
  const html = render(ColumnMapper, {
    headers: IMPORT_PREVIEW.headers, samples: IMPORT_PREVIEW.samples, draft: { name: 'Name' },
    onDraft: noop, game: 'mtg', onGame: noop, onSubmit: noop, onCancel: noop,
  });
  assert.match(html, /Which column is which\?/);
  assert.match(html, /for="import-map-number"/);
  assert.match(html, /e\.g\. Demonic Tutor/);
  // A name column alone is enough: each card is looked up by name (#193).
  assert.doesNotMatch(html, /<button[^>]*disabled[^>]*>Preview<\/button>/, 'a name alone can be previewed');
  const nothing = render(ColumnMapper, {
    headers: IMPORT_PREVIEW.headers, samples: IMPORT_PREVIEW.samples, draft: { quantity: 'Count' },
    onDraft: noop, game: 'mtg', onGame: noop, onSubmit: noop, onCancel: noop,
  });
  assert.match(nothing, /<button[^>]*disabled[^>]*>Preview<\/button>/, 'nothing to preview until a column names the card');
});

test('the import preview opens on its loading state, without a request in render', async () => {
  const { default: ImportPreviewModal } = await load('/src/components/ImportPreviewModal.jsx');
  const html = render(ImportPreviewModal, { file: { name: 'moxfield.csv', format: 'csv', data: 'a,b' }, onClose: noop, showToast: noop });
  assert.match(html, /role="dialog"/);
  assert.match(html, /moxfield\.csv/);
  assert.match(html, /Reading the file and finding its cards/);
});
