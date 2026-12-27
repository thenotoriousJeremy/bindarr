import test from 'node:test';
import assert from 'node:assert/strict';
import { TAB_PATHS, parseRoute, routePath, stripBase, withBase, appPath, rememberIntended, takeIntended, clearIntended, setParam, parseSetParam, findParam, parseFindParam } from './routes.js';

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
}

test('every tab round-trips through its path', () => {
  for (const tab of Object.keys(TAB_PATHS)) {
    assert.deepEqual(parseRoute(routePath(tab)), { tab, param: null }, tab);
  }
  assert.equal(routePath('dashboard'), '/');
  assert.deepEqual([routePath('dashboard', 'stats'), parseRoute('/stats'), parseRoute('/stats/x')], ['/stats', { tab: 'dashboard', param: 'stats' }, null], "Home's page of numbers");
  assert.deepEqual(parseRoute('/add'), { tab: 'dashboard', param: null, open: 'add' }, 'the menu took the place of that page');
  assert.equal(routePath('collection'), '/cards');
  assert.equal(routePath('trades'), '/trades');
});

test('sub-views round-trip with their id', () => {
  assert.equal(routePath('deckbuilder', 12), '/decks/12');
  assert.deepEqual(parseRoute('/decks/12'), { tab: 'deckbuilder', param: '12' });
  for (const [tab, pages] of Object.entries({ trades: ['finished', 'sales', 'new', 'offers/12'], friends: ['trades', 'people', 'settings', 'me'] })) {
    for (const page of pages) {
      assert.deepEqual(parseRoute(`/${tab}/${page}`), { tab, param: page });
      assert.equal(routePath(tab, page), `/${tab}/${page}`);
    }
    assert.equal(parseRoute(`/${tab}/nonsense`), null);
  }
  assert.equal(parseRoute('/trades/offers'), null);
  for (const page of ['unsorted', 'for-trade', 'favorites', 'wishlist', 'trash', 'lists/7', 'tags/3', 'views/2']) {
    assert.equal(routePath('collection', page), `/cards/${page}`);
    assert.deepEqual(parseRoute(`/cards/${page}`), { tab: 'collection', param: page });
  }
  assert.equal(routePath('storage', 3), '/storage/3');
  assert.deepEqual(parseRoute('/storage/3'), { tab: 'storage', param: '3' });
  assert.deepEqual(parseRoute('/storage/loose'), { tab: 'storage', param: 'loose' });
  assert.equal(routePath('deckbuilder', null), '/decks');
  // A tab without sub-views ignores a param rather than inventing a path.
  assert.equal(routePath('notes', 5), '/notes');
});

test('a set is game/set with an optional language', () => {
  assert.equal(routePath('sets', setParam({ game: 'pokemon', set: 'sv3pt5', lang: 'en' })), '/sets/pokemon/sv3pt5');
  assert.equal(routePath('sets', setParam({ game: 'pokemon', set: 'SV1a', lang: 'ja' })), '/sets/pokemon/SV1a/ja');
  assert.equal(routePath('sets', ['mtg', 'mh3']), '/sets/mtg/mh3');
  assert.deepEqual(parseRoute('/sets/pokemon/sv3pt5'), { tab: 'sets', param: 'pokemon/sv3pt5' });
  assert.deepEqual(parseRoute('/sets/pokemon/SV1a/ja'), { tab: 'sets', param: 'pokemon/SV1a/ja' });
  assert.deepEqual(parseRoute('/sets/lorcana/1'), { tab: 'sets', param: 'lorcana/1' });
  assert.deepEqual(parseRoute('/sets'), { tab: 'sets', param: null });
  assert.deepEqual(parseSetParam('pokemon/SV1a/ja'), { game: 'pokemon', set: 'SV1a', lang: 'ja' });
  assert.deepEqual(parseSetParam('mtg/mh3'), { game: 'mtg', set: 'mh3', lang: 'en' });
  assert.equal(parseSetParam(null), null);
  assert.equal(setParam({ set: 'sv1' }), null, 'no game, no path yet');
  // A set id with a space or other odd character survives the round trip.
  const odd = routePath('sets', setParam({ game: 'mtg', set: 'p 23' }));
  assert.equal(odd, '/sets/mtg/p%2023');
  assert.deepEqual(parseRoute(odd), { tab: 'sets', param: 'mtg/p 23' });
});

test('a run of numbers is typed against a set, addressed as on the Sets page', () => {
  assert.equal(routePath('numbers', setParam({ game: 'pokemon', set: 'SV1a', lang: 'ja' })), '/numbers/pokemon/SV1a/ja');
  assert.deepEqual(parseRoute('/numbers/mtg/fdn'), { tab: 'numbers', param: 'mtg/fdn' });
  assert.deepEqual(parseRoute('/numbers'), { tab: 'numbers', param: null });
  assert.equal(parseRoute('/numbers/mtg'), null, 'a game without a set is no address');
  assert.deepEqual(parseRoute('/scan'), { tab: 'scan', param: null });
  assert.equal(parseRoute('/scan/pokemon'), null);
  assert.deepEqual(parseRoute('/slab'), { tab: 'slab', param: null });
  assert.deepEqual(parseRoute('/import'), { tab: 'import', param: null });
  assert.deepEqual(parseRoute('/precons'), { tab: 'precons', param: null });
  const deck = routePath('precons', 'DandânDeck_SLD');
  assert.deepEqual(parseRoute(deck), { tab: 'precons', param: 'DandânDeck_SLD' });
  assert.equal(parseRoute('/precons/a%2Fb'), null);
  assert.deepEqual(parseRoute('/packs'), { tab: 'packs', param: null });
  assert.deepEqual(parseRoute(routePath('packs', 'add')), { tab: 'packs', param: 'add' }, 'a phone\'s second step');
  assert.equal(parseRoute('/packs/core'), null);
});

test('a search keeps its line in the query string', () => {
  const path = routePath('find', { game: 'pokemon', q: ' charizard 199/165 & "base set" ', scope: 'mine', sort: 'cheap' });
  assert.equal(path, '/find?game=pokemon&q=charizard+199%2F165+%26+%22base+set%22&in=mine&sort=cheap');
  const { tab, param } = parseRoute(path);
  assert.equal(tab, 'find');
  assert.deepEqual(parseFindParam(param), { game: 'pokemon', q: 'charizard 199/165 & "base set"', scope: 'mine', sort: 'cheap' });
  assert.equal(routePath('find', param), path, 'its param is the query itself');
  // The defaults are left out, and an unknown value is the default.
  assert.equal(routePath('find', { game: 'mtg', q: 'bolt', scope: 'all', sort: 'best' }), '/find?game=mtg&q=bolt');
  assert.deepEqual(parseFindParam('q=bolt&in=theirs&sort=up'), { game: null, q: 'bolt', scope: 'all', sort: 'best' });
  // Nothing asked yet, and a line of its own language.
  assert.deepEqual(parseRoute('/find'), { tab: 'find', param: null });
  assert.deepEqual(parseRoute('/find?game=pokemon&q=+'), { tab: 'find', param: null });
  assert.equal(parseFindParam(parseRoute('/find?q=リザードン#x').param).q, 'リザードン');
  assert.equal(parseRoute('/find/charizard'), null);
  assert.equal(findParam({ q: 'x'.repeat(500) }).length, 'q='.length + 200);
});

test('the address keeps its query for a search only', () => {
  assert.equal(appPath('/find', '?q=mew&game=pokemon', '/'), '/find?game=pokemon&q=mew');
  assert.equal(appPath('/bindarr/find', '?q=mew', '/bindarr/'), '/find?q=mew');
  assert.equal(appPath('/decks/3', '?x=1', '/'), '/decks/3');
  assert.equal(appPath('/', '?oidc_code=abc', '/'), '/');
  const s = memoryStorage();
  rememberIntended('/find?game=pokemon&q=mew', s);
  assert.equal(takeIntended(s), '/find?game=pokemon&q=mew', 'a link to a search survives the login screen');
});

test('an old address still opens its page', () => {
  assert.deepEqual(parseRoute('/collection'), { tab: 'collection', param: null });
  assert.deepEqual(parseRoute('/lists'), { tab: 'collection', param: null });
  assert.deepEqual(parseRoute('/lists/7'), { tab: 'collection', param: 'lists/7' }, 'a list is on the page of cards');
  const s = memoryStorage();
  rememberIntended('/collection', s);
  assert.equal(takeIntended(s), '/collection', 'also one opened while signed out');
});

test('trailing slashes, query and hash do not change the route', () => {
  assert.deepEqual(parseRoute('/cards/'), { tab: 'collection', param: null });
  assert.deepEqual(parseRoute('/?oidc_token=abc'), { tab: 'dashboard', param: null });
  assert.deepEqual(parseRoute('/decks/4?x=1#y'), { tab: 'deckbuilder', param: '4' });
});

test('non-routes parse to null', () => {
  for (const path of ['/cards/7', '/cards/lists', '/cards/tags/x', '/cards/trash/2', '/lists/x', '/lists/7/2']) assert.equal(parseRoute(path), null, path);
  for (const p of ['/sets/pokemon', '/sets/Pokemon/sv1', '/sets/pokemon/sv1/ja/x', '/share/abc123', '/nope', '/decks/abc', '/decks/1/2', '/notes/3', '/dashboard', '//evil.example/decks', 'decks', '', null, undefined, '/%E0%A4%A']) {
    assert.equal(parseRoute(p), null, String(p));
  }
});

test('base path is stripped and restored (demo build lives under /bindarr/)', () => {
  assert.equal(stripBase('/decks/3', '/'), '/decks/3');
  assert.equal(stripBase('/bindarr/decks/3', '/bindarr/'), '/decks/3');
  assert.equal(stripBase('/bindarr', '/bindarr/'), '/');
  assert.equal(stripBase('/bindarr/', '/bindarr/'), '/');
  assert.equal(withBase('/decks/3', '/'), '/decks/3');
  assert.equal(withBase('/decks/3', '/bindarr/'), '/bindarr/decks/3');
});

test('an intended deep link survives the login screen, once', () => {
  const s = memoryStorage();
  rememberIntended('/decks/12', s);
  // The SSO redirect comes back to '/'; that must not overwrite the target.
  rememberIntended('/', s);
  assert.equal(takeIntended(s), '/decks/12');
  assert.equal(takeIntended(s), null, 'read once');
});

test('only app routes are remembered or handed back', () => {
  const s = memoryStorage();
  rememberIntended('/share/abc', s);
  rememberIntended('/unknown', s);
  assert.equal(takeIntended(s), null);
  // Whatever lands in storage, never an off-site target.
  s.setItem('bindarr_intended_path', '//evil.example/decks');
  assert.equal(takeIntended(s), null);
  s.setItem('bindarr_intended_path', 'https://evil.example/');
  assert.equal(takeIntended(s), null);
});

test('clearIntended forgets the target; blocked storage is not an error', () => {
  const s = memoryStorage();
  rememberIntended('/lists/2', s);
  clearIntended(s);
  assert.equal(takeIntended(s), null);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.doesNotThrow(() => rememberIntended('/lists/2', blocked));
  assert.doesNotThrow(() => clearIntended(blocked));
  assert.equal(takeIntended(blocked), null);
});
