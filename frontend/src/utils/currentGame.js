// The game being looked at, one at a time: the search box's and its results page's.
// Remembered in this browser; without a choice, or with one since hidden in Settings,
// it is the default game.
import { useSyncExternalStore } from 'react';
import { defaultGame, isGameEnabled } from './games.js';

const KEY = 'current_game';
const listeners = new Set();
const tell = () => listeners.forEach(fn => fn());

export function currentGame() {
  const kept = localStorage.getItem(KEY);
  return kept && isGameEnabled(kept) ? kept : defaultGame();
}

export function setCurrentGame(game) {
  if (!isGameEnabled(game) || game === currentGame()) return;
  localStorage.setItem(KEY, game);
  tell();
}

// Signing out: the next account starts on its own default.
export function forgetCurrentGame() {
  localStorage.removeItem(KEY);
  tell();
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const useCurrentGame = () => useSyncExternalStore(subscribe, currentGame, currentGame);
