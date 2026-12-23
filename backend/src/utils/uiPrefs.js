// The display preferences that follow the account (users.ui_prefs): which games
// are shown, the game views open on, the display currency, the look, and the tabs left
// off the menu. Language, text size and the scanner's settings stay on each device. The
// SPA's utils/uiPrefs.js is the other half; the column is NULL until a member has
// chosen something.
const { isGame } = require('./games');
const TABS = require('../../../shared/tabs.json');
const LOOKS = require('../../../shared/looks.json');

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY'];

// The keys that hold a list, and what may be in it.
const LISTS = {
  hidden_games: isGame,
  shown_games: isGame,
  hidden_tabs: (tab) => TABS.includes(tab),
};
// A list of what `known` knows, once each, or null when it is anything else.
const listOf = (known) => (v) => (Array.isArray(v) && v.length <= 100 && v.every(x => typeof x === 'string' && known(x))
  ? [...new Set(v)]
  : null);

// How the app looks (the SPA's utils/look.js): like the game, plain, or one look for
// everything, and the look of a game that does not have its own.
function lookOf(v) {
  if (!isPlainObject(v) || !['game', 'plain', 'one'].includes(v.mode)) return null;
  const { mode, plain = 'device', one = 'lcars', games = {} } = v;
  if (!['device', 'light', 'dark'].includes(plain) || !LOOKS.includes(one) || !isPlainObject(games)) return null;
  if (!Object.entries(games).every(([game, look]) => isGame(game) && LOOKS.includes(look))) return null;
  return { mode, plain, one, games };
}

// Each key's check: the value to store, or null when it is not allowed.
const FIELDS = {
  ...Object.fromEntries(Object.entries(LISTS).map(([key, known]) => [key, listOf(known)])),
  default_game: (v) => (typeof v === 'string' && isGame(v) ? v : null),
  currency: (v) => (CURRENCIES.includes(v) ? v : null),
  look: lookOf,
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// A PUT body's ui_prefs: null resets everything, an object changes only the keys
// it names (null forgets that one). { value } or { error }.
function parseUiPrefs(input) {
  if (input === null) return { value: null };
  if (!isPlainObject(input)) return { error: 'ui_prefs must be an object, or null' };
  const value = {};
  for (const [key, given] of Object.entries(input)) {
    if (!has(FIELDS, key)) return { error: `ui_prefs has no setting called ${key.slice(0, 40)}` };
    value[key] = given === null ? null : FIELDS[key](given);
    if (given !== null && value[key] === null) return { error: `ui_prefs.${key} is not a value it can take` };
  }
  return { value };
}

// The stored column back out: an object of the valid keys, or null for "never chosen".
function readUiPrefs(stored) {
  if (!stored) return null;
  let parsed;
  try { parsed = JSON.parse(stored); } catch { return null; }
  if (!isPlainObject(parsed)) return null;
  const out = {};
  for (const [key, check] of Object.entries(FIELDS)) {
    if (!has(parsed, key)) continue;
    // What this build no longer knows is dropped from a list, not the whole list.
    const given = LISTS[key] && Array.isArray(parsed[key]) ? parsed[key].filter(LISTS[key]) : parsed[key];
    const value = check(given);
    if (value !== null) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

// The column's new value: `patch` (parseUiPrefs' value) laid over what is stored.
function mergeUiPrefs(stored, patch) {
  if (patch === null) return null;
  const merged = { ...readUiPrefs(stored), ...patch };
  for (const key of Object.keys(merged)) if (merged[key] === null) delete merged[key];
  return Object.keys(merged).length ? JSON.stringify(merged) : null;
}

module.exports = { CURRENCIES, parseUiPrefs, readUiPrefs, mergeUiPrefs };
