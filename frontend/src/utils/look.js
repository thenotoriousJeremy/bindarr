// How the app looks. A look is one of the thirteen in looks.css; which one is on follows
// from what was chosen in Settings and, unless it is one look for everything, from the
// game the app is in (utils/currentGame.js). All games, being no game, is always plain.
//
// The choice follows the account (`look`, utils/uiPrefs.js). What it comes to is put on
// <html> as data-theme, with data-tint for the game a plain look takes a touch of color
// from, and written down for public/theme-init.js, which sets both before the next page
// is drawn. The size of the text and less movement are of this device.
import { useSyncExternalStore } from 'react';
import LOOKS from '../../../shared/looks.json' with { type: 'json' };
import { currentGame, subscribeCurrentGame } from './currentGame.js';

export { LOOKS };
export const PLAINS = ['device', 'light', 'dark'];
export const SIZES = ['small', 'normal', 'large'];

const CHOICE_KEY = 'look';
const SHOWN_KEY = 'look_shown';
const OLD_KEY = 'theme'; // before 2.0: the name of one theme
const SIZE_KEY = 'text_size';
const STILL_KEY = 'less_movement';

const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const put = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value); else localStorage.removeItem(key);
  } catch { /* storage blocked: it lasts as long as the page */ }
};

// Anything at all -> a whole choice.
export function toChoice(given) {
  const from = given && typeof given === 'object' ? given : {};
  const games = Object.entries(from.games && typeof from.games === 'object' ? from.games : {})
    .filter(([game, look]) => LOOKS.includes(look) && look !== game);
  return {
    mode: ['game', 'plain', 'one'].includes(from.mode) ? from.mode : 'game',
    plain: PLAINS.includes(from.plain) ? from.plain : 'device',
    one: LOOKS.includes(from.one) ? from.one : 'lcars',
    games: Object.fromEntries(games),
  };
}

// The one theme somebody had -> what they would have chosen today.
export const fromOldTheme = (theme) => (
  theme === 'light' || theme === 'dark' ? toChoice({ mode: 'plain', plain: theme })
    : LOOKS.includes(theme) ? toChoice({ mode: 'one', one: theme })
      : null
);

// The look for a game ('' for none), and the game that colors it if it is a plain one.
export function lookFor(choice, game, deviceDark) {
  const plain = choice.plain === 'device' ? (deviceDark ? 'dark' : 'light') : choice.plain;
  const look = choice.mode === 'one' ? choice.one
    : choice.mode === 'game' && game ? choice.games[game] || (LOOKS.includes(game) ? game : plain)
      : plain;
  return { look, tint: look === 'light' || look === 'dark' ? game : '' };
}

const deviceDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;

// A shared page is a visitor's: no game of theirs says how it should look, but the link
// may (?theme=).
const onShared = () => /\/share\//.test(window.location.pathname);
const fromLink = () => {
  const named = new URLSearchParams(window.location.search).get('theme');
  return LOOKS.includes(named) ? named : null;
};
// Nobody has signed in here yet, or said which game it is about.
const isNew = () => !get('ui_prefs_owner') && !get('default_game');

let choice = null;
let shown = null;
const listeners = new Set();

function read() {
  const old = fromOldTheme(get(OLD_KEY));
  if (old && !get(CHOICE_KEY)) put(CHOICE_KEY, JSON.stringify(old));
  put(OLD_KEY, null);
  try { return toChoice(JSON.parse(get(CHOICE_KEY))); } catch { return toChoice(null); }
}

export const lookChoice = () => (choice ||= read());

function show() {
  const shared = onShared();
  const link = shared && fromLink();
  const next = link ? { look: link, tint: '' } : lookFor(lookChoice(), shared || isNew() ? '' : currentGame(), deviceDark());
  if (shown && shown.look === next.look && shown.tint === next.tint) return;
  shown = next;
  const root = document.documentElement;
  root.setAttribute('data-theme', next.look);
  if (next.tint) root.setAttribute('data-tint', next.tint); else root.removeAttribute('data-tint');
  if (!shared) put(SHOWN_KEY, `${next.look} ${next.tint}`.trim());
  window.dispatchEvent?.(new Event('resize')); // what measures its room does so again
}

const refresh = () => { show(); listeners.forEach(fn => fn()); };

// What was chosen has changed in storage: the account's own has come in.
export function rereadLook() {
  choice = read();
  refresh();
}

export function setLook(change) {
  choice = toChoice({ ...lookChoice(), ...change });
  put(CHOICE_KEY, JSON.stringify(choice));
  refresh();
}

export function startLook() {
  show();
  subscribeCurrentGame(refresh);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', refresh);
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const useLookChoice = () => useSyncExternalStore(subscribe, lookChoice, lookChoice);
export const shownLook = () => shown?.look || 'dark';
export const useShownLook = () => useSyncExternalStore(subscribe, shownLook, shownLook);

// What a shared link says about it: nothing where the visitor's own device decides.
export const linkLook = () => {
  const { mode, plain } = lookChoice();
  const look = shownLook();
  return plain === 'device' && mode !== 'one' && (look === 'light' || look === 'dark') ? null : look;
};

export const textSize = () => (SIZES.includes(get(SIZE_KEY)) ? get(SIZE_KEY) : 'normal');
export function setTextSize(size) {
  put(SIZE_KEY, size === 'normal' ? null : size);
  document.documentElement.setAttribute('data-text', size);
  window.dispatchEvent(new Event('resize'));
}

export const lessMovement = () => get(STILL_KEY) === '1';
export function setLessMovement(on) {
  put(STILL_KEY, on ? '1' : null);
  document.documentElement.toggleAttribute('data-still', on);
}
