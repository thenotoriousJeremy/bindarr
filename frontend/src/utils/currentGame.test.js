// The game the app is in (utils/currentGame.js): what a visit starts in, what changes
// it, and what the menu does to the page shown (utils/switchGame.js).
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const memory = () => {
  const store = new Map();
  return { store, getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
};
globalThis.localStorage = memory();
globalThis.sessionStorage = memory();
const listeners = new Set();
const entries = [{ path: '/', state: null }];
let at = 0;
const place = (path) => { const url = new URL(path, 'http://app'); Object.assign(globalThis.window.location, { pathname: url.pathname, search: url.search }); };
globalThis.window = {
  location: { pathname: '/', search: '', protocol: 'http:' },
  history: {
    get state() { return entries[at].state; },
    pushState(state, _, path) { entries.splice(++at, Infinity, { path, state }); place(path); },
    replaceState(state, _, path) { entries[at] = { path: path ?? entries[at].path, state }; if (path) place(path); },
    go(n) { at += n; place(entries[at].path); listeners.forEach(fn => fn({ state: entries[at].state })); },
  },
  addEventListener: (name, fn) => { if (name === 'popstate') listeners.add(fn); },
  removeEventListener: (name, fn) => listeners.delete(fn),
};

const games = await import('./games.js');
const { currentGame, lastGame, setCurrentGame, adoptGame, followAccount, forgetCurrentGame } = await import('./currentGame.js');
const { setShownGame, switchGame } = await import('./switchGame.js');
const { currentPath, navigate, getTabParam, setTabParam } = await import('./router.js');

const kept = (name) => localStorage.getItem(name);
// A browser tab opened anew: what the storages hold is what is left of the last one.
const open = () => { const { store } = sessionStorage; const here = store.get('current_game'); forgetTab(); if (here) store.set('current_game', here); };
const forgetTab = () => { const all = kept('all_games'); forgetCurrentGame(); if (all) localStorage.setItem('all_games', all); };

beforeEach(() => { localStorage.store.clear(); sessionStorage.store.clear(); forgetCurrentGame(); navigate('/'); });

test('a visit starts in the game used last, a reload stays where it was', () => {
  assert.equal(currentGame(), 'pokemon', 'the first of the games shown');
  setCurrentGame('mtg');
  assert.equal(currentGame(), 'mtg');
  assert.equal(kept('default_game'), 'mtg');
  forgetTab();
  assert.equal(currentGame(), 'mtg', 'a new tab');
  // Two tabs, two games: reloading the first does not move it to the second's.
  localStorage.setItem('default_game', 'lorcana');
  open();
  assert.equal(currentGame(), 'mtg');
});

test('All games is remembered in this browser, and one game stays at hand for the pages that need one', () => {
  setCurrentGame('mtg');
  setCurrentGame('');
  assert.equal(currentGame(), '');
  assert.equal(lastGame(), 'mtg');
  assert.equal(kept('default_game'), 'mtg', 'what the account keeps is a game');
  open();
  assert.equal(currentGame(), '', 'reloaded');
  forgetTab();
  assert.equal(currentGame(), '', 'a new visit');
  setCurrentGame('lorcana');
  forgetTab();
  assert.equal(currentGame(), 'lorcana');
});

test('a game switched off is left, and All games with it once one game is shown', () => {
  setCurrentGame('mtg');
  games.setGameEnabled('mtg', false);
  assert.equal(currentGame(), 'pokemon');
  setCurrentGame('mtg');
  assert.equal(currentGame(), 'pokemon', 'nor can it be chosen');
  games.setGameEnabled('mtg', true);
  assert.equal(currentGame(), 'mtg', 'back when it is on again');
  games.setGameEnabled('mtg', false);
  setCurrentGame(currentGame());
  games.setGameEnabled('mtg', true);
  assert.equal(currentGame(), 'pokemon', 'unless the app went on to another');
  setCurrentGame('mtg');
  setCurrentGame('');
  for (const g of ['pokemon', 'lorcana', 'riftbound']) games.setGameEnabled(g, false);
  assert.equal(currentGame(), 'mtg');
});

test('what the account says moves a visit that has just started, not one under way', () => {
  assert.equal(currentGame(), 'pokemon');
  localStorage.setItem('default_game', 'mtg');
  followAccount();
  assert.equal(currentGame(), 'mtg');
  setCurrentGame('lorcana');
  localStorage.setItem('default_game', 'mtg');
  followAccount();
  assert.equal(currentGame(), 'lorcana');
  // Nor one that was reloaded.
  open();
  followAccount();
  assert.equal(currentGame(), 'lorcana');
});

test('opening something of another game goes to that game, but not out of All games', () => {
  assert.equal(adoptGame('mtg'), 'pokemon', 'the one left');
  assert.equal(currentGame(), 'mtg');
  assert.equal(adoptGame('mtg'), null);
  assert.equal(adoptGame('digimon'), null, 'one that is switched off');
  setCurrentGame('');
  assert.equal(adoptGame('lorcana'), null);
  assert.equal(currentGame(), '');
});

test('the menu closes what is open of the other game, and makes a search again', () => {
  navigate('/decks');
  navigate('/decks/12');
  setTabParam('collection', 'lists/3');
  switchGame('mtg');
  assert.equal(currentPath(), '/decks');
  assert.equal(getTabParam('collection'), null, 'also where it is not on screen');
  assert.equal(currentGame(), 'mtg');

  navigate('/find?game=mtg&q=elsa&in=mine');
  switchGame('lorcana');
  assert.equal(currentPath(), '/find?game=lorcana&q=elsa&in=mine');
  switchGame('');
  assert.equal(currentPath(), '/find?game=lorcana&q=elsa&in=mine', 'All games leaves it');

  // A list or a box can hold cards of any game, unless it was made for one.
  for (const [page, open] of [['/storage', '/storage/5'], ['/cards', '/cards/lists/5']]) {
    navigate(page);
    navigate(open);
    switchGame('mtg');
    assert.equal(currentPath(), open);
    setShownGame('mtg');
    switchGame('');
    assert.equal(currentPath(), open, 'All games leaves it');
    switchGame('pokemon');
    assert.equal(currentPath(), page);
    setShownGame(null);
  }
});
