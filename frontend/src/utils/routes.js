// The app's URL scheme: which path each tab (and the sub-view inside it) lives
// at. Pure functions only, so they run under node:test; utils/router.js wires
// them to the browser history.
//
// A tab is one path segment; a few tabs take more segments naming what is open
// inside them (a deck, a list, a storage container, a set). The param is those
// segments joined by '/', kept as a string; the components convert. Public share pages (/share/...) are not
// app routes and parse to null, as does anything unknown.

export const TAB_PATHS = {
  dashboard: '',
  collection: 'cards',
  sets: 'sets',
  storage: 'storage',
  deckbuilder: 'decks',
  notes: 'notes',
  sealed: 'sealed',
  trades: 'trades',
  friends: 'friends',
  settings: 'settings',
  admin: 'admin',
  // The search box's results. Not on the bar: "See all" in the box opens it.
  find: 'find',
  // The ways to add cards (components/add/), which "+ Add" leads to.
  scan: 'scan',
  numbers: 'numbers',
  slab: 'slab',
  import: 'import',
  precons: 'precons',
  packs: 'packs',
};

// Where a tab used to be. Such an address still opens it, and becomes the one it has now
// (useRouteSync in utils/router.js).
const OLD_PATHS = { collection: 'collection' };

// Tabs with a sub-view, and what each of its segments may be. Sets takes
// game/set and an optional language: /sets/pokemon/sv3pt5, /sets/pokemon/sv1a/ja.
// So does a run of numbers, which is typed against one set. Set ids are the providers'
// (sv3pt5, mh3, 1, SV1a...), so anything but '/'.
const SET_SEGMENTS = [/^[a-z]{2,20}$/, /^[^/]{1,60}$/, /^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/];
const PARAM_PATTERNS = {
  storage: [/^(\d+|loose)$/], // a container, or the pile in none
  deckbuilder: [/^\d+$/],
  // One purchase.
  sealed: [/^\d+$/],
  sets: SET_SEGMENTS,
  numbers: SET_SEGMENTS,
  // MTGJSON's name of a ready-made deck: DeathToll_DSC.
  precons: [/^[\p{L}\p{N}_-]{1,200}$/u],
  // A phone's second step: where the packs picked are to go.
  packs: [/^add$/],
};
// What the page of cards can be on: the wishlist, a tag... (utils/cardsView.js parseScope).
const CARDS_PARAM = /^(unsorted|for-trade|favorites|wishlist|trash|(lists|tags|views)\/\d+)$/;
// Trades: a list other than the open ones, the form for a new one, or an offer.
const TRADES_PARAM = /^(finished|sales|new|offers\/\d+)$/;
const WHOLE_PARAMS = { collection: CARDS_PARAM, trades: TRADES_PARAM, friends: /^(trades|people|settings|me)$/ };
// How many of a tab's segments are required.
const PARAM_REQUIRED = { sets: 2, numbers: 2 };

// A search is a typed line, which may hold a slash ("199/165"), and many proxies
// refuse %2F in a path. So it is the one sub-view kept in the query string:
// /find?game=pokemon&q=charizard+holo&in=mine&sort=cheap
const FIND_SCOPES = ['all', 'mine', 'wanted'];
const FIND_SORTS = ['best', 'new', 'cheap', 'dear', 'name', 'added'];
const known = (list, value) => (list.includes(value) ? value : list[0]);

// { game, q, scope, sort } <-> that query, with whatever is the default left out.
// No line, no param: the page with nothing asked yet.
export function findParam({ game, q, scope, sort } = {}) {
  const line = String(q || '').trim().slice(0, 200);
  if (!line) return null;
  const out = new URLSearchParams();
  if (/^[a-z]{2,20}$/.test(game || '')) out.set('game', game);
  out.set('q', line);
  if (known(FIND_SCOPES, scope) !== 'all') out.set('in', scope);
  if (known(FIND_SORTS, sort) !== 'best') out.set('sort', sort);
  return out.toString();
}

export function parseFindParam(param) {
  const p = new URLSearchParams(param || '');
  return { game: p.get('game'), q: p.get('q') || '', scope: known(FIND_SCOPES, p.get('in')), sort: known(FIND_SORTS, p.get('sort')) };
}

const TAB_BY_SEGMENT = { ...OLD_PATHS, ...Object.fromEntries(Object.entries(TAB_PATHS).map(([tab, seg]) => [seg, tab])) };

// '/decks/12' -> { tab: 'deckbuilder', param: '12' }; '/' -> dashboard.
// A trailing slash is tolerated. Returns null for anything that is not a route.
export function parseRoute(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return null;
  const parts = path.split(/[?#]/)[0].split('/').filter(Boolean).map(p => {
    try { return decodeURIComponent(p); } catch { return null; }
  });
  if (parts.some(p => p == null)) return null;
  if (parts.length === 0) return { tab: 'dashboard', param: null };
  // Adding cards was a page. Now it is a menu on every one, which Home opens for it.
  if (parts[0] === 'add') return parts.length === 1 ? { tab: 'dashboard', param: null, open: 'add' } : null;
  // Home's page of numbers.
  if (parts[0] === 'stats') return parts.length === 1 ? { tab: 'dashboard', param: 'stats' } : null;
  // A list was a page of its own, beside the one of cards it is on now.
  if (parts[0] === 'lists') return parts.length === 1 ? { tab: 'collection', param: null } : parseRoute(`/cards/lists/${parts.slice(1).join('/')}`);
  const tab = TAB_BY_SEGMENT[parts[0]];
  if (!tab || tab === 'dashboard') return null;
  if (tab === 'find') return parts.length > 1 ? null : { tab, param: findParam(parseFindParam(/\?([^#]*)/.exec(path)?.[1])) };
  if (parts.length === 1) return { tab, param: null };
  const rest = parts.slice(1);
  if (WHOLE_PARAMS[tab]) return WHOLE_PARAMS[tab].test(rest.join('/')) ? { tab, param: rest.join('/') } : null;
  const patterns = PARAM_PATTERNS[tab];
  if (!patterns || rest.length > patterns.length || rest.length < (PARAM_REQUIRED[tab] || 1)) return null;
  return rest.every((seg, i) => patterns[i].test(seg)) ? { tab, param: rest.join('/') } : null;
}

// The inverse: routePath('deckbuilder', 12) -> '/decks/12'. A multi-segment
// param is given joined ('pokemon/sv1') or as an array; a search as findParam's
// query or as what that takes.
export function routePath(tab, param = null) {
  const seg = TAB_PATHS[tab];
  if (seg == null) return '/';
  if (tab === 'dashboard') return param === 'stats' ? '/stats' : '/';
  const base = `/${seg}`;
  if (tab === 'find') {
    const query = param && typeof param === 'object' ? findParam(param) : param;
    return query ? `${base}?${query}` : base;
  }
  if (param == null || param === '' || !(PARAM_PATTERNS[tab] || WHOLE_PARAMS[tab])) return base;
  const parts = Array.isArray(param) ? param.filter(p => p != null && p !== '') : String(param).split('/');
  return `${base}/${parts.map(p => encodeURIComponent(String(p))).join('/')}`;
}

// A set as a param <-> { game, set, lang }. lang is left out of the path for
// English, the default.
export function setParam({ game, set, lang } = {}) {
  if (!game || !set) return null;
  return [game, set, lang && lang !== 'en' ? lang : null].filter(Boolean).join('/');
}

export function parseSetParam(param) {
  if (!param) return null;
  const [game, set, lang] = param.split('/');
  return game && set ? { game, set, lang: lang || 'en' } : null;
}

// The app lives under Vite's base ('/' normally, '/bindarr/' for the demo
// build). These convert between the browser's pathname and the app path.
export function stripBase(pathname, base = '/') {
  const b = base.replace(/\/+$/, '');
  if (!b) return pathname || '/';
  if (pathname === b) return '/';
  return pathname.startsWith(`${b}/`) ? pathname.slice(b.length) : pathname;
}

export function withBase(path, base = '/') {
  return base.replace(/\/+$/, '') + path;
}

// The app path of the browser's address: with its query only for a search, the one
// route whose query is part of it.
export function appPath(pathname, search = '', base = '/') {
  const path = stripBase(pathname, base);
  const route = parseRoute(path + search);
  return route && route.tab === 'find' ? routePath('find', route.param) : path;
}

// A deep link opened while signed out is kept here through the login screen
// (including an SSO round trip through the identity provider, which comes back
// to '/'), and taken once the session starts. sessionStorage: per tab, gone when
// the tab closes.
const INTENDED_KEY = 'bindarr_intended_path';

export function rememberIntended(path, storage = globalThis.sessionStorage) {
  // '/' is where the SSO redirect lands; it must not overwrite the real target.
  if (!path || path === '/' || !parseRoute(path)) return;
  try { storage.setItem(INTENDED_KEY, path); } catch { /* storage blocked */ }
}

export function clearIntended(storage = globalThis.sessionStorage) {
  try { storage.removeItem(INTENDED_KEY); } catch { /* storage blocked */ }
}

// Read-once. Re-validated on the way out: only an app path on this origin, never
// a '//host' or absolute URL, whatever ended up in storage.
export function takeIntended(storage = globalThis.sessionStorage) {
  let path;
  try {
    path = storage.getItem(INTENDED_KEY);
    storage.removeItem(INTENDED_KEY);
  } catch { return null; }
  return path && parseRoute(path) ? path : null;
}
