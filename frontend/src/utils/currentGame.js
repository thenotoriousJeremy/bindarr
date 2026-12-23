// The game the app is in. The pages, the search box and what is added are of that one
// game; the menu where the app's name is, at the top of every page, changes it
// (components/GameMenu.jsx). '' is All games, for looking across them.
//
// Every browser tab is in a game of its own, and a reload stays in it. A new visit
// starts in the game used last, which follows the account (`default_game`, see
// utils/uiPrefs.js), or in All games if this browser was left in that.
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { LEGACY_GAME, defaultGame, enabledGames, hasFeature, isGameEnabled, showGamePicker, subscribeGames } from './games.js';

const TAB_KEY = 'current_game';
const LAST_KEY = 'default_game';
const ALL_KEY = 'all_games';
const ALL = 'all'; // how All games is written down

let now = null; // this tab's game; null until first asked for
let chosen = false; // picked in this tab, or still where the visit started
let switches = 0;

const listeners = new Set();
const tell = () => listeners.forEach(fn => fn());
const subscribe = (fn) => {
  listeners.add(fn);
  const off = subscribeGames(fn);
  return () => { listeners.delete(fn); off(); };
};
export const subscribeCurrentGame = subscribe;

const keep = (game) => { try { sessionStorage.setItem(TAB_KEY, game || ALL); } catch { /* storage blocked */ } };
const kept = () => { try { return sessionStorage.getItem(TAB_KEY); } catch { return null; } };

function start() {
  const here = kept();
  chosen = here === ALL ? showGamePicker() : isGameEnabled(here);
  if (chosen) now = here === ALL ? '' : here;
  else now = localStorage.getItem(ALL_KEY) ? '' : defaultGame();
  keep(now);
}

export function currentGame() {
  if (now === null) start();
  // A choice since switched off is not lost, only out of sight.
  if (now === '' ? showGamePicker() : isGameEnabled(now)) return now;
  return defaultGame();
}

// The one game to use where All games is no answer: the last one the app was in.
export const lastGame = () => currentGame() || defaultGame();

function go(game) {
  now = game;
  chosen = true;
  keep(game);
  if (game) {
    localStorage.setItem(LAST_KEY, game);
    localStorage.removeItem(ALL_KEY);
  } else {
    localStorage.setItem(ALL_KEY, '1');
  }
}

const canBe = (game) => (game ? isGameEnabled(game) : showGamePicker());

// Change the game ('' for All games): every page about one starts afresh (App.jsx).
export function setCurrentGame(game) {
  if (now === null) start();
  if (game === now || !canBe(game)) return;
  go(game);
  switches += 1;
  tell();
}

// Something of another game was opened, so the app is in that one now, and the page
// showing it stays as it is. Returns the game left, or null when there is nothing to
// change: it is the same one, or it is being looked at from All games.
export function adoptGame(game) {
  const before = currentGame();
  if (!before || before === game || !canBe(game)) return null;
  go(game);
  tell();
  return before;
}

// The account's choices have come in (App.jsx). A visit that has only just started goes
// to the game used last on another device; one that is under way stays where it is.
export function followAccount() {
  if (now === null || chosen) return;
  const before = currentGame();
  now = localStorage.getItem(ALL_KEY) ? '' : defaultGame();
  keep(now);
  if (currentGame() === before) return;
  switches += 1;
  tell();
}

// Signing out: the next account starts where it left off.
export function forgetCurrentGame() {
  try { sessionStorage.removeItem(TAB_KEY); } catch { /* storage blocked */ }
  localStorage.removeItem(ALL_KEY);
  now = null;
  chosen = false;
  tell();
}

export const useCurrentGame = () => useSyncExternalStore(subscribe, currentGame, currentGame);
export const useLastGame = () => useSyncExternalStore(subscribe, lastGame, lastGame);

// For a page that needs one game: the app's, or in All games the one picked on the page,
// to begin with the last one used. The second of the pair picks it, and is null where
// there is nothing to pick (components/GameChips.jsx). With a `feature` (shared/games.json)
// it is a game that has it: custom cards have no decks, and in that game the page asks.
export function useOneGame(feature) {
  const current = useCurrentGame();
  const last = useLastGame();
  const [picked, setPicked] = useState(null);
  const fits = (game) => isGameEnabled(game) && (!feature || hasFeature(game, feature));
  if (current && fits(current)) return [current, null];
  return [[picked, last].find(fits) || enabledGames().find(fits) || LEGACY_GAME, setPicked];
}

// How often the game was changed from the menu. A page about one game is keyed on it.
const switchCount = () => switches;
export const useGameSwitches = () => useSyncExternalStore(subscribe, switchCount, switchCount);

// The games switched on, in the registry's order.
const shownKey = () => enabledGames().join();
export function useShownGames() {
  const key = useSyncExternalStore(subscribeGames, shownKey, shownKey);
  return useMemo(() => key.split(','), [key]);
}

// Whether a page shows things of a game now: those of the app's game, or in All games
// those of every game switched on.
export function useIsShown() {
  const current = useCurrentGame();
  const games = useShownGames();
  return useCallback((game) => (current ? game === current : games.includes(game)), [current, games]);
}
