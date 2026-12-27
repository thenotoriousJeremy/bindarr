// Which card games the UI shows (issue #26). A collector who only keeps Pokémon
// should not have to look at MTG tabs in every corner of the app.
//
// Read from localStorage, which holds a copy of the account's choice: it follows
// the account to other devices (utils/uiPrefs.js), unlike `theme` and the
// scanner's settings, which stay on each one. Hiding a game hides its pickers and
// its cards from the browsing views; nothing is deleted, and export still
// contains everything.
//
// Which games exist at all is not decided here: it is shared/games.json, the one
// registry the backend reads too (the import attribute is what lets the bare-Node
// tests load it). Each entry carries its value and labels plus
// what the game supports — see gameInfo below.
import GAME_TABLE from '../../../shared/games.json' with { type: 'json' };

// A game marked `nativeApp: false` is left out of the store-distributed native
// app. Riftbound is: Riot's fan policy (Legal Jibber Jabber, section 3) does not
// allow projects using its IP on the App Store or Google Play without a licence
// or an approved Riot API key, and Bindarr has neither. Marvel Champions is too: what
// Asmodee, its publisher's owner, allows a fan project does not cover apps. The web app
// is unaffected.
// window.Capacitor is what the native shell injects; bare Node has none.
const isNativeShell = () => !!globalThis.Capacitor?.isNativePlatform?.();
export const GAMES = GAME_TABLE.filter(g => g.nativeApp !== false || !isNativeShell());

const byValue = new Map(GAMES.map(g => [g.value, g]));

// The whole registry entry for a game, or null.
export const gameInfo = (game) => byValue.get(String(game || '')) || null;

// Whether a game's registry entry switches a feature on (shared/games.json
// `features`); mirrors backend/src/utils/games.hasFeature.
export const hasFeature = (game, feature) => {
  const entry = gameInfo(game);
  // Custom cards are scanned from a catalog a server builds. A phone without a
  // server (apiBase.js's device and demo modes) has none to download.
  if (feature === 'scan' && entry?.scan?.source === 'local'
    && ['device', 'demo'].includes(globalThis.localStorage?.getItem('bindarr_mode'))) return false;
  return !!entry?.features?.[feature];
};
// How many copies of one card make a playset (a deck's limit): copies past it are
// spares. 4 where the registry says nothing, as on the server (utils/games.js).
export const playsetFor = (game) => (Number.isInteger(gameInfo(game)?.playset) ? gameInfo(game).playset : 4);

// Games with preconstructed products to import whole (routes/precons.js), and
// switched on here.
export const preconGames = () => enabledGames().filter(g => hasFeature(g, 'precons'));
// Whether the game has any, or with none given (All games) whether one of them does.
export const offersPrecons = (game) => (game ? hasFeature(game, 'precons') : preconGames().length > 0);

// The same for games whose products always hold the same cards, and are added whole
// (routes/packs.js).
export const packGames = () => enabledGames().filter(g => hasFeature(g, 'packs'));
export const offersPacks = (game) => (game ? hasFeature(game, 'packs') : packGames().length > 0);
// The others come in boosters: cards to scan one by one and to grade, and products worth
// keeping sealed.
export const hasBoosters = (game) => !game || !hasFeature(game, 'packs');

// Whether to show what a card, or all of a game's, is worth. Some games' cards nobody
// prices (Marvel Champions, custom cards), and $0.00 would say nothing there: only a value
// the owner gave one is shown.
export const showsWorth = (game, amount) => amount > 0 || gameInfo(game)?.features?.prices !== false;

// The game rows from before multi-game support belong to.
export const LEGACY_GAME = (GAMES.find(g => g.legacy) || GAMES[0]).value;

// The game a card belongs to: its own `game` field when it has one, else what its
// id says (a registered prefix, or the legacy pokemontcg.io id shape). Mirrors
// backend/src/utils/games.gameOfId, from the same table.
const PREFIXES = GAMES
  .flatMap(g => (g.idPrefixes || []).map(prefix => ({ prefix, game: g.value })))
  .sort((a, b) => b.prefix.length - a.prefix.length);
const legacyEntry = gameInfo(LEGACY_GAME);
const LEGACY_ID = legacyEntry?.legacyIdPattern ? new RegExp(legacyEntry.legacyIdPattern) : null;
export function gameOfCard(card) {
  if (card?.game && byValue.has(card.game)) return card.game;
  const id = String(card?.card_id || card?.id || '');
  for (const { prefix, game } of PREFIXES) if (id.startsWith(prefix)) return game;
  return LEGACY_ID && LEGACY_ID.test(id) ? LEGACY_GAME : null;
}

const KEY = 'hidden_games';
// Games switched ON by choice. Needed because some games start switched off
// (`defaultEnabled: false` in the registry: the five served from TCGplayer's
// catalogue), and "never hidden" can no longer mean "shown" for those.
const SHOWN_KEY = 'shown_games';
const ALL = GAMES.map(g => g.value);
// The games the member has cards of, as the server last said (utils/uiPrefs.js).
const OWNED_KEY = 'owned_games';
// What an empty collection shows: every game but the ones the registry starts off.
// Once there are cards, the games they are of take their place. An install upgraded to a release that adds a game does not
// suddenly grow its tabs, filters and pickers; the setup wizard and Settings ->
// Preferences say the others exist and switch them on.
export const DEFAULT_GAMES = GAMES.filter(g => g.defaultEnabled !== false).map(g => g.value);

const readRaw = (key) => {
  try {
    const raw = JSON.parse(localStorage.getItem(key));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return []; // malformed value: fall back to the defaults rather than hide the app
  }
};
const readList = (key) => readRaw(key).filter(g => ALL.includes(g));
const readHidden = () => readList(KEY);
const readShown = () => readList(SHOWN_KEY);
const readOwned = () => readList(OWNED_KEY);

// Enabled games, in GAMES order: switched on by choice, or on by default (the games
// with cards in the collection) and not switched off. Hiding every game would leave
// an app with nothing in it, so a state with none shown falls back to the registry's
// defaults, without those switched off where that leaves any.
export function enabledGames() {
  const hidden = readHidden();
  const chosen = readShown();
  const owned = readOwned();
  const on = (defaults) => ALL.filter(g => chosen.includes(g) || (defaults.includes(g) && !hidden.includes(g)));
  return [on(owned.length ? owned : DEFAULT_GAMES), on(DEFAULT_GAMES), DEFAULT_GAMES].find(list => list.length) || ALL;
}

export const isGameEnabled = (game) => enabledGames().includes(String(game || '').toLowerCase());

// True while more than one game is shown: with a single one there is nothing to choose.
export const showGamePicker = () => enabledGames().length > 1;

// GAMES entries for the enabled games, for rendering a picker.
export const gameOptions = () => GAMES.filter(g => isGameEnabled(g.value));

// Told when the shown games change: chosen here, or taken from the account.
const listeners = new Set();
export const subscribeGames = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const tellGamesChanged = () => listeners.forEach(fn => fn());

// The account's word on which games it has cards of, or undefined from a server that
// does not say. The caller tells the listeners.
export function setOwnedGames(games) {
  if (Array.isArray(games)) localStorage.setItem(OWNED_KEY, JSON.stringify(games));
  else localStorage.removeItem(OWNED_KEY);
}

// The same after cards were added: a game that came in with them is shown from now on.
// None goes away until the next start, so the first card of one game does not take the
// others from under somebody still adding, nor does trashing a game's last card.
export function addOwnedGames(games) {
  if (!Array.isArray(games)) return;
  const before = enabledGames();
  const hidden = readHidden();
  if (!games.some(g => ALL.includes(g) && !before.includes(g) && !hidden.includes(g))) return;
  setOwnedGames([...new Set([...before, ...games])]);
  tellGamesChanged();
}

// Persist the choice. Refuses to hide the last visible game. The games left on are
// written down as chosen too: whoever changes the list has seen all of it, and those
// must not go off later for having no cards.
export function setGameEnabled(game, enabled) {
  if (!ALL.includes(game)) return false;
  // Read unfiltered: the account's choice for a game this build leaves out
  // (Riftbound in the store app) has to survive the write.
  const hidden = new Set(readRaw(KEY));
  const shown = new Set(readRaw(SHOWN_KEY));
  const visible = enabledGames().filter(g => g !== game);
  if (enabled) visible.push(game); else { hidden.add(game); shown.delete(game); }
  if (!visible.length) return false;
  visible.forEach(g => { hidden.delete(g); shown.add(g); });
  localStorage.setItem(KEY, JSON.stringify([...hidden]));
  localStorage.setItem(SHOWN_KEY, JSON.stringify([...shown]));
  tellGamesChanged();
  return true;
}

// The game used last (utils/currentGame.js keeps it) when it is still visible,
// otherwise the first enabled game. Used instead of reading `default_game`
// directly so hiding that game can't leave a view stuck on it.
export function defaultGame() {
  const stored = localStorage.getItem('default_game');
  return isGameEnabled(stored) ? stored : enabledGames()[0];
}

// Whether a container in storage takes cards of a game: most take any, some only one.
export const takesGame = (container, game) => !game || !container.game || container.game === 'any' || container.game === game;

// "Custom cards" is words where the other games have a name, so it follows the app's
// language (utils/i18n.jsx).
export const nameCustomCards = (label, short) => Object.assign(gameInfo('custom') || {}, { label, short });

export const gameLabel = (game, short = false) => {
  const entry = GAMES.find(g => g.value === game);
  return entry ? (short ? entry.short : entry.label) : game;
};
