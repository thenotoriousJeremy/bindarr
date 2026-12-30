// The display preferences that follow the account: which games are shown, the
// game used last, the look and the display currency (users.ui_prefs on the server,
// backend utils/uiPrefs.js). Language, text size and the scanner stay per device.
//
// localStorage stays the copy everything reads (games.js, formatPrice.js), since
// they are read synchronously while rendering. This copies the account's choices
// into it at sign-in and sends changes back. A server older than this sends no
// ui_prefs at all, and then nothing here does anything.
import { enabledGames, setOwnedGames, tellGamesChanged } from './games.js';
import { getCurrency, SYMBOLS } from './formatPrice.js';
import { rereadLook, toChoice } from './look.js';
import { sendJson } from './request.js';

// Which account the stored copy belongs to, so one account's choices are never
// shown to, or saved on, the next one to sign in on this browser.
const OWNER_KEY = 'ui_prefs_owner';
// Server key -> localStorage key.
const KEYS = {
  hidden_games: 'hidden_games',
  shown_games: 'shown_games',
  default_game: 'default_game',
  currency: 'bindarr_currency',
  look: 'look',
};
const LISTS = ['hidden_games', 'shown_games'];

// The stored value of one setting, or undefined when nothing was chosen. Lists
// are passed on whole: a game this version doesn't know (a phone app older than its
// server) must stay as it is on the account.
function readStored(key) {
  const raw = localStorage.getItem(KEYS[key]);
  if (raw === null) return undefined;
  if (LISTS.includes(key)) {
    try {
      const list = JSON.parse(raw);
      return Array.isArray(list) ? list.filter(g => typeof g === 'string') : undefined;
    } catch {
      return undefined;
    }
  }
  if (key === 'look') {
    try { return toChoice(JSON.parse(raw)); } catch { return undefined; }
  }
  if (key === 'currency') return SYMBOLS[raw] ? raw : undefined;
  return raw || undefined;
}

export function storedPrefs(keys = Object.keys(KEYS)) {
  const out = {};
  for (const key of keys) {
    const value = readStored(key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// What the views would show, to tell whether applying changed anything. The game
// used last is not part of it: utils/currentGame.js decides what that does.
const shown = () => ({ games: enabledGames().join(), currency: getCurrency() });

// They are the person's, in whoever's collection they are.
const ownerOf = (user, scope) => `${scope}|${user.actor_id ?? user.id}`;

// Copy a signed-in user's ui_prefs into localStorage. `scope` tells servers (and
// the on-device database) apart, since their user ids overlap. Returns what
// changed on screen, and in `push` the choices made in this browser that the
// account does not have yet.
export function applyUiPrefs(user, scope = '') {
  const result = { gamesChanged: false, currencyChanged: false, push: null };
  if (!user || user.id == null || user.ui_prefs === undefined) return result;
  const before = shown();
  const owner = ownerOf(user, scope);
  const previous = localStorage.getItem(OWNER_KEY);
  // No owner yet: these were chosen before preferences followed the account.
  if (previous !== null && previous !== owner) Object.values(KEYS).forEach(k => localStorage.removeItem(k));
  localStorage.setItem(OWNER_KEY, owner);
  setOwnedGames(user.owned_games); // what is shown until they choose

  const server = user.ui_prefs || {};
  // Hidden and shown are one choice: a server holding either decides both.
  const hasGames = LISTS.some(k => k in server);
  const missing = [];
  for (const key of Object.keys(KEYS)) {
    if (key in server) {
      localStorage.setItem(KEYS[key], typeof server[key] === 'string' ? server[key] : JSON.stringify(server[key]));
    } else if (LISTS.includes(key) && hasGames) {
      localStorage.removeItem(KEYS[key]);
    } else {
      missing.push(key);
    }
  }
  rereadLook(); // a theme from before looks is one now, and is offered with the rest
  const push = storedPrefs(missing);
  if (Object.keys(push).length) result.push = push;

  const after = shown();
  result.gamesChanged = before.games !== after.games;
  result.currencyChanged = before.currency !== after.currency;
  if (result.gamesChanged) tellGamesChanged();
  return result;
}

// One save after another, so two quick changes cannot land out of order.
let queue = Promise.resolve();

// Send `patch` to the account. Resolves with the account's ui_prefs afterwards,
// or null when there was nothing to send it to (an old server, or another
// account signed in while the save waited its turn). Rejects when refused.
export function saveUiPrefs(user, patch) {
  if (!user || user.ui_prefs === undefined || !Object.keys(patch).length) return Promise.resolve(null);
  const owner = localStorage.getItem(OWNER_KEY);
  const run = async () => {
    if (localStorage.getItem(OWNER_KEY) !== owner) return null;
    const { data } = await sendJson(user.collection_of ? '/api/members/prefs' : '/api/auth/settings', 'PUT', { ui_prefs: patch });
    return data?.user?.ui_prefs ?? null;
  };
  const saved = queue.then(run);
  queue = saved.catch(() => {});
  return saved;
}
