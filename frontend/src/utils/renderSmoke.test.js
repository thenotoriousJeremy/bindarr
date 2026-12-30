// Render smoke tests. Everything else in this folder tests plain functions, and
// nothing rendered a component, which is how 1.9.0 shipped a login screen that
// threw on every logout (React refuses an object as a child, and the toast is
// an object). renderHarness.js loads the app through Vite's SSR loader and
// react-dom/server renders the first paint. Effects never run there, so no
// request is made: each view draws its loading state, which is enough to catch
// a broken import, a bad prop or a throw in render.
import { readFileSync } from 'node:fs';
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

const namesOf = (html, what) => [...html.matchAll(what)].map(m => m[1]);

test('a tab turned off is in the account menu instead of the bar, and nothing gets lost (#107)', async () => {
  const user = { ...USER, ui_prefs: { hidden_tabs: ['sealed', 'notes'] } };
  signIn(user);
  try {
    const { default: App } = await load('/src/App.jsx');
    const html = render(App);
    assert.deepEqual(namesOf(html, /class="nav-tab[ "][^>]*aria-label="([^"]+)"/g), ['Home', 'Cards', 'Sets', 'Decks', 'Storage', 'Trades', 'Feed']);
    assert.match(html.split('class="nav-tabs"')[0], /<button[^>]*class="account-button"[^>]*aria-label="Account menu"[^>]*aria-haspopup="menu"/);
  } finally {
    signOut();
  }
});

test('the account menu: the tabs without a place, the settings, and the server for its admin', async () => {
  const { AccountEntries } = await load('/src/components/AccountMenu.jsx');
  const rows = (props) => namesOf(
    render(AccountEntries, { user: USER, tabs: ['sealed', 'notes'], on: {}, entry: () => ({ role: 'menuitem' }), close: noop, ...props }),
    /class="account-row-name">([^<]+)</g
  );
  const settings = ['Appearance', 'Sharing', 'Backup and export', 'All settings'];
  assert.deepEqual(rows({ admin: true }), ['Sealed', 'Notes', ...settings, 'Admin', 'Keyboard shortcuts', 'What&#x27;s new', 'Help', 'Log out']);
  assert.deepEqual(rows({ admin: false, tabs: [] }), [...settings, 'Keyboard shortcuts', 'What&#x27;s new', 'Help', 'Log out']);
  assert.deepEqual(rows({ deviceMode: true, tabs: [] }), ['Appearance', 'Backup and export', 'All settings', 'Keyboard shortcuts', 'What&#x27;s new', 'Help'], 'a phone on its own has nobody to share with or to log out');
});

test('the product map has its own controls without a scan catalog', async () => {
  const { ProductMapPanel } = await load('/src/components/CatalogPanel.jsx');
  const props = {
    productMaps: { pokemon: { rows: 0 }, mtg: { rows: 0 }, lorcana: { rows: 0 } },
    mapGame: 'pokemon',
    onMapGameChange: noop,
    onBuildMap: noop,
  };
  const html = render(ProductMapPanel, props);
  assert.match(html, /TCGplayer product map/);
  assert.match(html, /not built/);
  assert.match(html, /value="pokemon"/);
  assert.match(html, /value="mtg"/);
  assert.match(html, /value="lorcana"/);
  assert.match(html, />Build<\/button>/);

  const building = render(ProductMapPanel, {
    ...props,
    productMaps: { pokemon: { progress: { phase: 'products', done: 2, total: 4, rows: 12, message: 'A set' } } },
  });
  assert.match(building, /A set/);
  assert.match(building, /2\/4/);
  assert.match(building, /Building/);
  assert.match(building, /<button[^>]*disabled/);
});

test("what's new, and where the things are that moved", async () => {
  const { default: WhatsNew } = await load('/src/components/help/WhatsNew.jsx');
  const moved = (props) => [...render(WhatsNew, { onClose: noop, ...props }).matchAll(/<dt>([^<]+)<\/dt><dd><button[^>]*>([^<]+)</g)].map(m => [m[1], m[2]]);
  const mine = moved({ admin: false });
  assert.deepEqual(mine.slice(0, 2), [['Dashboard', 'Home'], ['Collection', 'Cards']]);
  assert.ok(!mine.some(([was]) => was === 'Admin'), 'the server is its admin\'s');
  assert.deepEqual(moved({ admin: true }).at(-1), ['Trainer Settings', 'Account menu → Settings']);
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

// The name at the top (components/GameMenu.jsx), and what follows it on the pages.
const inGame = async (game, off, draw) => {
  const current = await load('/src/utils/currentGame.js');
  signIn();
  current.forgetCurrentGame();
  localStorage.setItem('hidden_games', JSON.stringify(off));
  localStorage.setItem('default_game', game || 'pokemon');
  if (!game) localStorage.setItem('all_games', '1');
  try {
    return await draw();
  } finally {
    ['hidden_games', 'default_game', 'all_games'].forEach(key => localStorage.removeItem(key));
    current.forgetCurrentGame();
    signOut();
  }
};

test('the name at the top is the game, and the app\'s own when there is only one', async () => {
  const { default: App } = await load('/src/App.jsx');
  const header = () => render(App).split('class="nav-tabs"')[0];
  assert.match(await inGame('mtg', [], header), /<button[^>]*class="game-button"[^>]*aria-label="Game: Magic\. Change game"[^>]*aria-haspopup="menu"/);
  assert.match(await inGame('', [], header), /aria-label="Game: All games\. Change game"/);
  const one = await inGame('pokemon', ['mtg', 'lorcana', 'riftbound'], header);
  assert.match(one, /class="logo-text">Bindarr/);
  assert.doesNotMatch(one, /game-button/);
});

test('a page asks for a game in All games only', async () => {
  for (const name of ['sets/SetsPage', 'add/ScanPage', 'add/NumberRun']) {
    const { default: Page } = await load(`/src/components/${name}.jsx`);
    const page = () => render(Page, { active: true, statsTrigger: 0, showToast: noop, onAddSuccess: noop });
    assert.match(await inGame('', [], page), /game-chips.*aria-pressed="true">Pokémon</s, name);
    assert.doesNotMatch(await inGame('mtg', [], page), /game-chips|<option value="mtg"/, name);
  }
});

test('the list of games to show: each with its colors and whether it is on', async () => {
  const { default: GameChoices } = await load('/src/components/GameChoices.jsx');
  const html = await inGame('pokemon', ['mtg'], () => render(GameChoices, { user: USER, onUpdateUser: noop, showToast: noop }));
  const { GAMES } = await load('/src/utils/games.js');
  assert.equal(html.match(/role="checkbox"/g).length, GAMES.length);
  assert.match(html, /aria-checked="true" class="game-row" data-game="pokemon"/);
  assert.match(html, /aria-checked="false" class="game-row" data-game="mtg"/);
});

test('cards of several games in one place: how many are of others, and the switch', async () => {
  const { default: MixedBar } = await load('/src/components/MixedBar.jsx');
  const bar = (counts) => render(MixedBar, { game: 'pokemon', counts, everything: false, onChange: noop });
  assert.match(plain(bar({ pokemon: 143, mtg: 9, lorcana: 3 })), /143 Pokémon cards · 9 Magic · 3 Lorcana Pokémon All games/);
  assert.match(plain(bar({ mtg: 1 })), /0 Pokémon cards · 1 Magic/);
  assert.match(bar({ mtg: 1 }), /aria-pressed="true">Pokémon<.*aria-pressed="false">All games</);
  assert.equal(bar({ pokemon: 3 }), '');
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
  assert.match(render(Toast, { toast: { message: 'Did not save', error: true } }), /toast-error.*Did not save.*toast-close/, 'what did not work can be closed');
  assert.doesNotMatch(render(Toast, { toast: null }), TOAST_PILL);
});

test('every toast can be closed', async () => {
  const { default: Toast } = await load('/src/components/Toast.jsx');
  assert.match(render(Toast, { toast: 'Saved' }), /Saved.*toast-close/);
  assert.match(render(Toast, { toast: { message: 'Removed', onAction: noop } }), /Removed.*toast-action-btn.*toast-close/, 'next to its own button');
});

// Every view App lazy-loads, with the props App gives it.
const VIEWS = {
  'home/HomePage': { statsTrigger: 0, nav: {}, onUpdate: noop, showToast: noop },
  'add/ScanPage': { active: true, onChanged: noop, onLeave: noop, onDone: noop, showToast: noop, onShowCopy: noop, onProposeTrade: noop, onViewTrade: noop },
  'add/NumberRun': { active: true, onChanged: noop, onOpenSet: noop, showToast: noop, onShowCopy: noop, onProposeTrade: noop, onViewTrade: noop },
  'add/SlabPage': { active: true, onChanged: noop, showToast: noop, onShowCopy: noop, onProposeTrade: noop, onViewTrade: noop },
  'add/ImportPage': { active: true, onChanged: noop, showToast: noop },
  'add/PreconPage': { active: true, onChanged: noop, showToast: noop },
  FindPage: { active: true, statsTrigger: 0, showToast: noop, nav: {}, onProposeTrade: noop, onViewTrade: noop },
  'cards/CardsPage': { active: true, statsTrigger: 0, onUpdate: noop, showToast: noop, nav: {}, onProposeTrade: noop, onViewTrade: noop },
  LocationManager: { statsTrigger: 0, onUpdate: noop, showToast: noop, selectedLocationId: null, setSelectedLocationId: noop, focusEntryId: null, setFocusEntryId: noop },
  'sets/SetsPage': { statsTrigger: 0, nav: {}, onUpdate: noop, showToast: noop },
  DeckBuilder: { showToast: noop, statsTrigger: 0 },
  Notes: { showToast: noop },
  'sealed/SealedPage': { showToast: noop, nav: {}, onUpdate: noop, onSell: noop, onProposeTrade: noop },
  Settings: { user: USER, onUpdateUser: noop, showToast: noop, onLeaveDevice: noop, onDataChanged: noop },
  AdminPanel: { showToast: noop, onRunSetup: noop },
  SetupWizard: { user: USER, onUpdateUser: noop, showToast: noop, onClose: noop },
  SharedCollection: { shareToken: 'abc' },
  SharedContainer: { shareToken: 'abc', containerId: '1' },
  'friends/Friends': { active: true, user: USER, showToast: noop },
  'add/PacksPage': { active: true, onChanged: noop, showToast: noop },
  'transfers/TradesPage': { active: true, user: USER, statsTrigger: 0, showToast: noop, onUpdate: noop, onUpdateUser: noop },
  'help/Help': { page: 'help', onPage: noop, onClose: noop },
  NewCustomCard: { name: 'Blot', onClose: noop, onChanged: noop, showToast: noop },
};

test('every view App lazy-loads is rendered here', () => {
  const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
  const lazy = [...app.matchAll(/lazyWithReload\(\(\) => import\('\.\/components\/([^']+)'\)\)/g)].map(m => m[1]);
  assert.ok(lazy.length > 20);
  assert.deepEqual(lazy.filter(name => !VIEWS[name]), []);
});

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
  assert.match(plain(html), /Your cards 2 .*Gengar .*Kanto binder, page 3, pocket 7.*All cards 41 See all 41 .*Fossil/);
  assert.match(html, /class="finder-want"/, 'a heart on the one wanted');
  assert.equal(html.match(/role="row"/g).length, 2);
});

test('the search panel says what it waits for, corrected, could not read or did not find', async () => {
  const loading = plain(await drawPanel({ ...FOUND, list: { state: 'loading' } }));
  assert.match(loading, /Loading the Pokémon card list.*All cards \(still loading\) 41/);
  assert.match(plain(await drawPanel({ ...FOUND, fix: { from: 'gegnar', to: 'gengar' } })), /gengar.*gegnar/);
  const bad = plain(await drawPanel({ ...FOUND, q: 'gengar foo:1', bad: [{ text: 'foo:1', at: [1], code: 'unknownKeyword', params: { keyword: 'foo' } }] }));
  assert.match(bad, /foo:1.*"foo" isn't a filter, so it was ignored/);
  assert.match(plain(await drawPanel(NOTHING)), /zzzz.*Scan/);
  assert.match(plain(await drawPanel(NOTHING, { offline: true })), /offline/i);
  assert.match(plain(await drawPanel(null, { error: new Error('x') })), /Try again/);
});

test('the search panel for Magic: names, and the printings of the one chosen', async () => {
  const magic = { ...NOTHING, game: 'mtg', q: 'bolt', words: ['bolt'], names: { total: 3, rows: [{ name: 'Lightning Bolt', picture: null, printings: 59, have: 4 }, { name: 'Boltwing Marauder', picture: null, printings: null, have: 0 }] } };
  const bolt = { id: 'printing|a', kind: 'printing', card: { ...GENGAR, id: 'mtg-a', game: 'mtg', name: 'Lightning Bolt', set_name: 'Masters 25', number: '141' }, have: 0, entries: [], want: false };
  const printings = { name: 'Lightning Bolt', rows: [bolt], total: 59, asking: false };
  const text = plain(await drawPanel(magic, { game: 'mtg', printings, beside: true }));
  assert.match(text, /Lightning Bolt 59 printings .*Boltwing Marauder/);
  assert.match(text, /Masters 25 .*See all 59 printings/);
  const phone = plain(await drawPanel(magic, { game: 'mtg', printings, phone: true }));
  assert.doesNotMatch(phone, /Boltwing Marauder/, 'on a phone the printings take the place of the names');
});

test('the search panel in All games: a section for each game, a name\'s printings in their place', async () => {
  const { across } = await load('/src/utils/finder.js');
  const magic = { ...NOTHING, game: 'mtg', q: 'gengar', cards: undefined, names: { total: 1, rows: [{ name: 'Gengar Bolt', picture: null, printings: 2, have: 0 }] } };
  const answer = across('gengar', [FOUND, magic, { ...NOTHING, game: 'lorcana', q: 'gengar', list: { state: 'loading' } }]);
  const text = plain(await drawPanel(answer, { game: '' }));
  assert.match(text, /Loading the Disney Lorcana card list.*Pokémon 41 See all 41 .*Kanto binder.*Magic: The Gathering 1 .*Gengar Bolt 2 printings/);
  assert.doesNotMatch(text, /Your cards|All cards|Disney Lorcana 0/);
  const bolt = { id: 'printing|a', kind: 'printing', card: { ...GENGAR, id: 'mtg-a', game: 'mtg', set_name: 'Masters 25' }, have: 0, entries: [], want: false, of: { game: 'mtg', words: [], chips: [] } };
  const chosen = await drawPanel(answer, { game: '', printings: { name: 'Gengar Bolt', of: magic, rows: [bolt], total: 1, asking: false } });
  assert.match(plain(chosen), /Masters 25/);
  assert.doesNotMatch(plain(chosen), /Kanto binder/);
  assert.match(chosen, /aria-label="Back to results"/);
  assert.match(plain(await drawPanel(across('zzzz', [NOTHING]), { game: '' })), /No cards found for "zzzz" in any game/);
});

// The Friends page (components/friends/), drawn from the demo's made-up friends: what the
// demo answers has to be what the page can draw.
const FRIENDS_ON = { active: true, act: noop, onBlock: noop, onAdd: noop, onVisit: noop, onTrade: noop, showToast: noop };
const friendCode = 'bindarr1.NRW4lHtZRHiMgnd-VcjpEdNViTmrhs0MCyLfpeeE1Bg.hJfmMV068RcoNm35gtjp4Q.tqtzfg.TWlzdHk.aHR0cDovL2xvY2FsaG9zdDo0MzEw.40U5CF';
async function friendsDemo(path = '') {
  const { friendsAnswer } = await load('/src/demo/friends.js');
  const { default: cards } = await load('/src/demo/fixtures/collection.json');
  return friendsAnswer('GET', `/api/friends${path}`, cards).body;
}

test('Friends says what is shared before it is turned on', async () => {
  const { default: Intro } = await load('/src/components/friends/FriendsIntro.jsx');
  const html = render(Intro, { data: { mode: 'on', address: null, profile: null, known: 0 }, user: USER, onTurnOn: noop });
  assert.match(html, /value="ash"/);
  assert.match(html, /stay private/);
  assert.match(html, /Turn on the feed/);
  assert.doesNotMatch(html, /friend-notice/);
  const back = render(Intro, { data: { mode: 'local', address: null, profile: { enabled: false, name: 'Ash' }, known: 3 }, user: USER, withCode: true, onTurnOn: noop });
  assert.match(back, /value="Ash"/);
  assert.equal(back.match(/friend-notice/g).length, 2, 'who is waiting, and that a code is');
});

test('Friends draws posts: small pictures, Wishlist matches, and who reacted to one of your own', async () => {
  const { default: Post } = await load('/src/components/friends/Post.jsx');
  const { posts } = await friendsDemo('/feed');
  const [many, , shared, mine, one] = posts.map(post => render(Post, { post, self: 'demo', on: { open: noop, visit: noop, trade: noop } }));
  assert.match(many, /<button[^>]*class="friend-name"[^>]*>Robin<\/button> added 8 cards/, 'a name opens its owner');
  assert.match(shared, />Robin<\/button> shared <strong>Favorites<\/strong>/);
  assert.match(shared, /Finally laid out my favorites/);
  assert.match(many, /On your wishlist: Blastoise ex/);
  assert.match(many, /View all 8 cards/);
  assert.equal(many.match(/<img/g).length, 6, 'only the best few');
  assert.match(mine, /You added 5 cards/);
  assert.match(mine, /Robin, Sam/);
  assert.match(mine, /cards\.scryfall\.io\/small\//);
  assert.doesNotMatch(mine, /friend-react"/, 'nobody reacts to their own post');
  assert.match(many, /class="friend-react"[^>]*aria-label="React"/, 'one button, with the choices behind it');
  assert.match(one, /class="friend-react is-given"[^>]*aria-label="React: Love it"/);
  const followed = render(Post, { post: { ...posts[0], followed: true, name: 'Jeremy' }, self: 'demo', on: { open: noop, visit: noop, trade: noop } });
  assert.match(followed, /Following/);
  assert.doesNotMatch(followed, /friend-react/, 'nothing goes back to somebody who is only followed');
  assert.match(followed, /class="friend-name"[^>]*>Jeremy</, 'who has a page as well');
  assert.match(mine, /class="friend-name"[^>]*>demo</, 'and so has one\'s own name');
  assert.doesNotMatch(one, /\/small\//, 'a single card is shown larger');
});

test('Friends says over the feed who reacted since last time, a few posts at first', async () => {
  const { default: NewReactions } = await load('/src/components/friends/NewReactions.jsx');
  const { reacted } = await friendsDemo('/feed');
  const html = render(NewReactions, { posts: reacted, onOpen: noop });
  assert.match(html, /New reactions to your posts/);
  assert.match(html, /aria-label="Wow">[^<]*<\/span> (<!-- -->)?Kim<\/li>/);
  assert.doesNotMatch(html, /Robin/, 'only what is new');
  assert.match(html, /<button[^>]*>You added 5 cards<\/button>/);
  assert.doesNotMatch(html, /Show more/);
  const many = render(NewReactions, { posts: [1, 2, 3, 4].map(id => ({ ...reacted[0], id })), onOpen: noop });
  assert.equal(many.match(/Kim/g).length, 3);
  assert.match(many, /Show more/);
});

test('Friends asks before posting what is over the limit, and says when the rest goes', async () => {
  const { default: Feed } = await load('/src/components/friends/Feed.jsx');
  const data = await friendsDemo();
  const { cards } = (await friendsDemo('/feed')).posts[0];
  const waiting = [
    { id: 9, state: 'open', at: Date.now(), posts_at: Date.now() + 6e5, asks: 0, kind: 'added', count: 2, distinct: 2, cards: cards.slice(0, 2) },
    { id: 8, state: 'held', at: Date.now(), kind: 'added', count: 1, distinct: 1, cards: cards.slice(2, 3) },
  ];
  const html = render(Feed, { ...FRIENDS_ON, data: { ...data, waiting }, who: '', onWho: noop });
  assert.match(html, /It goes out around/);
  assert.match(html, /Post now/);
  assert.match(html, /Over your price limit\. Post it anyway\?/);
  assert.match(html, /Post it/);
  assert.match(html, /<option value="1">Robin<\/option>/);
  const alone = render(Feed, { ...FRIENDS_ON, data: { ...data, friends: [] }, who: 'mine', onWho: noop });
  assert.doesNotMatch(alone, /<select/, 'nobody to choose between yet');
  assert.match(alone, /Share a binder or box/, 'it waits for whoever becomes a friend');
  assert.match(alone, /Your feed is empty/);
  assert.match(alone, /Jeremy, Bindarr(&#x27;|')s developer/);
  assert.match(alone, /Jeremy won(&#x27;|')t see yours/, 'said before the button is pressed');
  const following = render(Feed, { ...FRIENDS_ON, data: { ...data, friends: [], follow: { name: 'Jeremy', following: 7 } }, who: '', onWho: noop });
  assert.match(following, /<option value="7">Jeremy<\/option>/);
  assert.doesNotMatch(following, /Bindarr(&#x27;|')s developer/, 'nothing to offer any more');
  const offered = { ...data, friends: [], follow: { ...data.follow, offered: true } };
  assert.doesNotMatch(render(Feed, { ...FRIENDS_ON, data: offered, who: '', onWho: noop }), /Jeremy/, 'offered once');
  assert.doesNotMatch(render(Feed, { ...FRIENDS_ON, data: { ...data, friends: [], follow: null }, who: '', onWho: noop }), /Jeremy/, 'turned off on this server');
});

test('Friends lists who asks, who cannot be reached and who is blocked', async () => {
  const { default: FriendList } = await load('/src/components/friends/FriendList.jsx');
  const data = await friendsDemo();
  const [robin] = data.friends;
  const html = render(FriendList, {
    ...FRIENDS_ON, onCalled: noop, refetch: noop,
    data: { ...data, invites: 2, friends: [
      ...data.friends,
      { ...robin, id: 11, name: 'Gone', problem: 'unreachable' },
      { ...robin, id: 12, name: 'Asks', status: 'asking' },
      { ...robin, id: 13, name: 'Out', status: 'blocked', address: 'https://out.example', last: null },
    ] },
  });
  assert.match(html, /cards\.robin\.example/);
  assert.match(html, /On this server/);
  assert.match(html, /Accept<\/button>/);
  assert.match(html, /friend-problem">Can(&#x27;|')t reach their Bindarr/);
  assert.match(html, /2 unused friend codes/);
  assert.doesNotMatch(html, /Jeremy/, 'nobody to follow is offered here');
  assert.match(html.slice(html.indexOf('>Out<')), /^>Out<[^U]*out\.example<\/span><\/div>.*Unblock/, 'nothing about contact with somebody blocked');
});

test('a friend\'s page, their containers and cards, and choosing cards for a trade', async () => {
  const { default: CardGrid } = await load('/src/components/friends/CardGrid.jsx');
  const { default: FriendBox } = await load('/src/components/friends/FriendBox.jsx');
  const { default: FriendPage } = await load('/src/components/friends/FriendPage.jsx');
  const { ShelfState } = await load('/src/components/friends/Shelf.jsx');
  const { cardKey } = await load('/src/utils/friendsView.js');
  const [robin] = (await friendsDemo()).friends;
  const { cards } = await friendsDemo('/people/1/shelf?view=cards&of=collection');
  const grid = render(CardGrid, { cards, picked: new Set([cardKey(cards[0])]), onPick: noop, showToast: noop });
  assert.equal(grid.match(/class="friend-pick" aria-pressed="true"/g).length, 1);
  assert.equal(grid.match(/class="friend-pick"/g).length, cards.length);
  assert.doesNotMatch(render(CardGrid, { cards, mine: true, showToast: noop }), /friend-pick/);
  const { box, cards: inside } = await friendsDemo('/people/1/shelf?view=box&box=1');
  const binder = render(FriendBox, { box, cards: inside, showToast: noop });
  assert.match(binder, /binder-page-container/);
  assert.match(binder, /Page 1/);
  const page = render(FriendPage, { friend: robin, start: { friend: 1 }, active: true, feed: { ...FRIENDS_ON, data: await friendsDemo() }, onClose: noop, onTrade: noop, showToast: noop });
  assert.match(page, /<h2>Robin<\/h2>/);
  assert.match(page, /Offer a trade/);
  const state = (shown) => render(ShelfState, { friend: robin, shown, refetch: noop, showToast: noop });
  assert.match(state({ waiting: true, callable: true, problem: null }), /Loading from Robin(&#x27;|')s Bindarr/);
  assert.match(state({ waiting: true, callable: false, problem: null }), /the next time Robin(&#x27;|')s Bindarr connects/);
  assert.match(state({ waiting: true, callable: true, problem: 'unreachable' }), /Can(&#x27;|')t reach Robin[^]*Try again/);
});

test('Friends draws trades by whose turn it is, and the dialogs to ask and to share', async () => {
  const { default: TradeDialog } = await load('/src/components/friends/TradeDialog.jsx');
  const { default: ShareDialog } = await load('/src/components/friends/ShareDialog.jsx');
  const { default: Trades } = await load('/src/components/friends/Trades.jsx');
  const { tradeGroups } = await load('/src/utils/friendsView.js');
  assert.equal(typeof render(Trades, { ...FRIENDS_ON, onCounter: noop }), 'string');
  const { trades } = await friendsDemo('/trades');
  assert.deepEqual(tradeGroups(trades).map(([key, list]) => [key, list.length]), [['you', 2], ['them', 0], ['over', 1]]);
  const [asked] = trades;
  const friend = { id: asked.friend, name: asked.name };
  const html = render(TradeDialog, { friend, want: asked.want, give: [], onSent: noop, onClose: noop, showToast: noop });
  assert.match(html, /Trade with Sam/);
  assert.equal(html.match(/<li>/g).length, asked.want.length);
  assert.match(render(TradeDialog, { friend, want: asked.want, insteadOf: 10, onSent: noop, onClose: noop, showToast: noop }), /Counter Sam(&#x27;|')s offer/);
  const share = render(ShareDialog, { location: { id: 3, name: 'Dragons' }, onClose: noop, showToast: noop });
  assert.match(share, /Share Dragons/);
  assert.match(share, />Share</);
});

test('one\'s own page has the posts, and the picture to choose', async () => {
  const { default: ProfilePage } = await load('/src/components/friends/ProfilePage.jsx');
  const { default: PictureButtons } = await load('/src/components/friends/PictureButtons.jsx');
  const html = render(ProfilePage, { name: 'Ash', who: 'mine', active: true, feed: { ...FRIENDS_ON, data: await friendsDemo() }, onClose: noop, showToast: noop });
  assert.match(html, /friend-avatar is-large[^>]*>A<\/span><h2>Ash<\/h2>/);
  assert.doesNotMatch(html, /<select|Share a binder or box/);
  assert.match(render(PictureButtons, { picture: null, act: noop, showToast: noop }), /Add picture/);
  assert.match(render(PictureButtons, { picture: 'abc', act: noop, showToast: noop }), /Change picture.*Remove/);
});

test('Friends settings: what is asked about first, and the address friends call', async () => {
  const { default: FriendSettings } = await load('/src/components/friends/FriendSettings.jsx');
  const data = await friendsDemo();
  const html = render(FriendSettings, { data, onSave: noop, act: noop, showToast: noop });
  assert.match(html, /<option value="over" selected="">/);
  assert.match(html, /type="checkbox" checked=""\/><span>For trade/);
  assert.match(html, /type="checkbox"\/><span>Collection/);
  assert.match(html, /Delete all my posts/);
  assert.match(html, /value="100"/);
  assert.match(html, /https:\/\/demo\.example/);
  const warning = /phone app can(&#x27;|')t connect unless this starts with https/;
  assert.doesNotMatch(html, warning);
  assert.match(render(FriendSettings, { data: { ...data, address: 'http://demo.example' }, onSave: noop, showToast: noop }), warning);
  assert.match(html, /Hold posts for friends/);
  const local = render(FriendSettings, { data: { ...data, mode: 'local' }, onSave: noop, showToast: noop });
  assert.doesNotMatch(local, /demo\.example|Hold posts for friends/, 'a server that only does its own accounts has no address to give');
});

test('a friend code from a link is filled in, with whose it is, and used only on a press', async () => {
  const { default: AddFriendDialog } = await load('/src/components/friends/AddFriendDialog.jsx');
  const props = { onAdded: noop, onClose: noop, onMade: noop, showToast: noop };
  const data = await friendsDemo();
  const html = render(AddFriendDialog, { ...props, data, code: friendCode });
  assert.match(html, /From Misty at localhost:4310/);
  assert.doesNotMatch(html, /<button type="submit"[^>]*disabled/);
  assert.match(render(AddFriendDialog, { ...props, data, code: null }), /<button type="submit"[^>]*disabled/);
  assert.doesNotMatch(render(AddFriendDialog, { ...props, data: { ...data, mode: 'local' }, code: null }), /textarea/);
});

test('the login screen says what to do with a friend link, and nothing about who sent it', async () => {
  const { default: FriendLinkNotice } = await load('/src/components/friends/FriendLinkNotice.jsx');
  assert.equal(render(FriendLinkNotice), '');
  globalThis.location.hash = friendCode;
  try {
    const html = render(FriendLinkNotice);
    assert.match(html, /Someone sent you a friend code/);
    assert.doesNotMatch(html, /Misty/, 'anybody can write a name into a code');
  } finally {
    globalThis.location.hash = '';
  }
});

test('every number and post the demo answers for Friends agrees with the others', async () => {
  const { friendsAnswer } = await load('/src/demo/friends.js');
  const { posts, newest, reacted, newest_reaction: newestReaction } = await friendsDemo('/feed');
  assert.equal(newest, posts[0].id);
  const summary = await friendsDemo('/summary');
  assert.deepEqual([summary.unread, summary.reactions], [posts.filter(post => post.unread).length, reacted.flatMap(post => post.reactions).length]);
  assert.ok(newestReaction > 0 && reacted.every(post => post.mine && posts.some(({ id }) => id === post.id)));
  for (const post of posts) {
    assert.ok(post.cards.length, `post ${post.id} has cards`);
    const whole = await friendsDemo(`/posts/${post.id}`);
    assert.equal(whole.cards.length, post.distinct);
    assert.deepEqual(whole.cards.filter(card => card.wanted).map(card => card.id), post.wants.map(card => card.id));
  }
  assert.equal(friendsAnswer('PUT', '/api/friends/posts/100/reaction', []).status, 200);
  assert.equal(friendsAnswer('POST', '/api/friends/invites', []).status, 403, 'nothing is saved in a demo');
  friendsAnswer('POST', '/api/friends/seen', []);
  const { unread, reactions } = await friendsDemo('/summary');
  assert.deepEqual([unread, reactions], [0, 0], 'the number on the tab stays away once the posts were seen');
  assert.deepEqual((await friendsDemo('/feed')).reacted, []);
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

