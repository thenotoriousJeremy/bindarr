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
    assert.match(html, /aria-haspopup="menu"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*aria-haspopup="menu"/, 'a closed More button');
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
    assert.doesNotMatch(html, /aria-haspopup="menu"/, 'the default bar leaves nothing for More');
    assert.doesNotMatch(html, /aria-label="Admin"/, 'no Admin button for a member');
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
  'friends/Friends': { active: true, user: USER, showToast: noop },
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
  assert.match(html, /never sent/);
  assert.match(html, /Turn on Friends/);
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
  assert.match(shared, />Robin<\/button> is showing <strong>Favourites<\/strong>/);
  assert.match(shared, /Finally laid out my favourites/);
  assert.match(many, /On your Wishlist: Blastoise ex/);
  assert.match(many, /See all 8 cards/);
  assert.equal(many.match(/<img/g).length, 6, 'only the best few');
  assert.match(mine, /You added 5 cards/);
  assert.match(mine, /Robin, Sam/);
  assert.match(mine, /cards\.scryfall\.io\/small\//);
  assert.doesNotMatch(mine, /aria-pressed/, 'nobody reacts to their own post');
  assert.match(one, /aria-pressed="true"[^>]*Love it/);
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
  assert.doesNotMatch(html, /Load more/);
  const many = render(NewReactions, { posts: [1, 2, 3, 4].map(id => ({ ...reacted[0], id })), onOpen: noop });
  assert.equal(many.match(/Kim/g).length, 3);
  assert.match(many, /Load more/);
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
  assert.match(html, /It posts by itself around/);
  assert.match(html, /Post now/);
  assert.match(html, /not posted unless you say so/);
  assert.match(html, /Post it/);
  assert.match(html, /<option value="1">Robin<\/option>/);
  const alone = render(Feed, { ...FRIENDS_ON, data: { ...data, friends: [] }, who: 'mine', onWho: noop });
  assert.doesNotMatch(alone, /friend-filters/, 'nobody to choose between yet');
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
  assert.match(html, /friend-problem">Not answering/);
  assert.match(html, /2 friend codes you made/);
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
  assert.match(page, /Ask for a trade/);
  const state = (shown) => render(ShelfState, { friend: robin, shown, refetch: noop, showToast: noop });
  assert.match(state({ waiting: true, callable: true, problem: null }), /Asking (<!-- -->)?Robin/);
  assert.match(state({ waiting: true, callable: false, problem: null }), /cannot call Robin/);
  assert.match(state({ waiting: true, callable: true, problem: 'unreachable' }), /not answering[^]*Try again/);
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
  assert.match(html, /Ask Sam for a trade/);
  assert.equal(html.match(/<li>/g).length, asked.want.length);
  assert.match(render(TradeDialog, { friend, want: asked.want, insteadOf: 10, onSent: noop, onClose: noop, showToast: noop }), /Offer Sam something else/);
  const share = render(ShareDialog, { location: { id: 3, name: 'Dragons' }, onClose: noop, showToast: noop });
  assert.match(share, /Share Dragons/);
  assert.match(share, /Post it/);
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
  const warning = /can only call an address that starts with https/;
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
  assert.match(html, /From Misty, at localhost:4310/);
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
    assert.match(html, /Somebody sent you a friend code/);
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
