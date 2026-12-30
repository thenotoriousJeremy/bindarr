// Shared <select> option lists for collection entry fields.
import { LANGUAGE_NAMES, getLanguageNamesForGame, getLanguagesForGame } from './languages.js';
import { gameInfo } from './games.js';

// The stored values, shared with the backend (shared/copyAttributes.mjs): which
// finishes exist, which flags a copy can carry, what a condition is worth.
import { PRINTINGS as ALL_PRINTINGS, CONDITIONS as ALL_CONDITIONS, COPY_FLAGS as ALL_FLAGS } from '../../../shared/copyAttributes.mjs';

export const CONDITIONS = ALL_CONDITIONS;
export const PRINTINGS = ALL_PRINTINGS;
export const COPY_FLAGS = ALL_FLAGS;
// Re-exported from the language registry so the entry forms, the search language
// picker and the backend can never drift out of sync.
export const LANGUAGES = LANGUAGE_NAMES;
export { getLanguageNamesForGame, getLanguagesForGame };

// Every game but Pokémon is Nonfoil or Foil, never the Pokémon finishes — the
// registry says which (shared/games.json `printings`). The foil price is stored
// under the 'Holofoil' value, so we keep that stored value and label it "Foil".
const TWO_FINISH_PRINTINGS = [{ value: 'Normal', label: 'Nonfoil' }, { value: 'Holofoil', label: 'Foil' }];
// Yu-Gi-Oh! prints by edition, not finish (registry `printings: "edition"`): an
// Unlimited copy is stored as 'Normal' and priced from price_normal, a 1st Edition
// one under the existing '1st Edition' value and its own price_1st_edition.
const EDITION_PRINTINGS = [{ value: 'Normal', label: 'Unlimited' }, { value: '1st Edition', label: '1st Edition' }];
// Magic adds the etched foil, which Scryfall prices on its own.
const ETCHED_PRINTINGS = [...TWO_FINISH_PRINTINGS, { value: 'Etched', label: 'Etched' }];
// Pokémon's finishes: every stored value but Etched, which no Pokémon card has.
const POKEMON_PRINTINGS = ALL_PRINTINGS.filter(p => p !== 'Etched').map(p => ({ value: p, label: p }));

// Marvel Champions has no foils: every copy is stored as 'Normal'.
const ONE_PRINTING = [{ value: 'Normal', label: 'Normal' }];

// Printing/finish {value,label} options for a card's game. Value stays within
// the collection.printing CHECK constraint; only the label is game-specific.
export function getPrintings(game) {
  const printings = gameInfo(String(game || '').toLowerCase())?.printings;
  if (printings === 'foil') return TWO_FINISH_PRINTINGS;
  if (printings === 'foil-etched') return ETCHED_PRINTINGS;
  if (printings === 'edition') return EDITION_PRINTINGS;
  if (printings === 'pokemon') return POKEMON_PRINTINGS;
  if (printings === 'plain') return ONE_PRINTING;
  return PRINTINGS.map(p => ({ value: p, label: p }));
}

// Whether a game's cards come in more than one finish. Where they don't, no screen asks
// for it or names it: printingLabel and printingShort say nothing.
export const hasFinishes = (game) => getPrintings(game).length > 1;

// The finishes offered for a set of copies that may span games (a selection, an
// unfiltered grid): every game's finishes together, or one game's when given.
export function printingsFor(games) {
  const list = [...new Set((Array.isArray(games) ? games : [games]).filter(Boolean))];
  if (list.length === 1) return getPrintings(list[0]);
  if (list.length === 0) return PRINTINGS.map(p => ({ value: p, label: p }));
  const seen = new Map();
  for (const g of list) for (const p of getPrintings(g)) if (!seen.has(p.value)) seen.set(p.value, { value: p.value, label: p.value });
  return [...seen.values()];
}

// What a screen shows for a stored condition or printing. The value itself stays
// the English string above — the CHECK constraints, the filing rules, imports and
// exports all match on it — so only the label is translated, by the key paired
// with it here. A value with no key (an older install, a hand-edited row) shows
// as stored rather than as something it is not.
const CONDITION_KEYS = {
  'Near Mint': 'nearMint',
  'Lightly Played': 'lightlyPlayed',
  'Moderately Played': 'moderatelyPlayed',
  'Heavily Played': 'heavilyPlayed',
  'Damaged': 'damaged',
};
// Keyed by the English label getPrintings gives, so Magic's 'Holofoil' reads
// "Foil" here exactly as it does in the picker.
const PRINTING_KEYS = {
  'Normal': 'normal',
  'Holofoil': 'holofoil',
  'Reverse Holofoil': 'reverseHolofoil',
  '1st Edition': 'firstEdition',
  'Promo': 'promo',
  'Etched': 'etched',
  'Nonfoil': 'nonfoil',
  'Foil': 'foil',
  'Unlimited': 'unlimited',
};

export const conditionLabel = (t, condition) => {
  const key = CONDITION_KEYS[condition];
  return key ? t(`condition.${key}`) : (condition || '');
};

// The short grade on a card thumbnail: NM, LP, MP, HP, DMG.
export const conditionShort = (t, condition) => {
  const key = CONDITION_KEYS[condition];
  return key ? t(`condition.short.${key}`) : (condition || '');
};

const printingKey = (printing, game) => PRINTING_KEYS[getPrintings(game).find(p => p.value === printing)?.label || printing];
export const printingLabel = (t, printing, game) => {
  if (!hasFinishes(game)) return '';
  const key = printingKey(printing, game);
  return key ? t(`printing.${key}`) : (printing || '');
};

// The finish among other details on one line, where room is short: "Holo", "Reverse",
// "1st Ed."; the others are short already.
const SHORTER = new Set(['holofoil', 'reverseHolofoil', 'firstEdition']);
export const printingShort = (t, printing, game) => {
  const key = printingKey(printing, game);
  return SHORTER.has(key) ? t(`printing.short.${key}`) : printingLabel(t, printing, game);
};

// Grading companies, mirroring the collection.grader CHECK constraint in
// backend/src/db.js. 'Raw' is the default and means ungraded — not unknown, so it
// is a real option in the picker rather than an empty one.
export const GRADERS = ['Raw', 'PSA', 'BGS', 'CGC', 'SGC', 'TAG', 'AGS'];

// Grades a slab can carry, highest first because that is the order a collector
// reads them in. Not every grader gives every half grade; the list is the union and the
// picker is shared.
export const GRADES = [10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1];

// A binder-family container lays out fixed pockets (Pages); other container
// types (boxes, deck boxes) are continuous (Rows). Kept here so the several
// UI spots that branch on it share one definition.
export const isBinderType = (type) => type === 'Binder' || type === 'Toploader Binder';

// What a page or row is called: the name its owner gave it, else "Page 3" or "Row 3".
// The server's display_label says the same in English only, so it is used just where a
// server older than the app sends nothing else.
export const pageName = (t, page, type) => page?.label
  || (page?.idx == null ? page?.display_label || '' : t(isBinderType(type) ? 'loc.pageName' : 'friends.boxRow', { number: page.idx }));

// A container's pages or rows, their display_label in the app's language.
export const namedPages = (t, pages, type) => (pages || []).map(page => ({ ...page, display_label: pageName(t, page, type) }));

// Which two pages face each other on the desktop spread holding a given page.
// A binder opens on page 1 alone against the inside cover, so pages pair up 2-3,
// 4-5 and so on — and a binder with an even page count ends on a page sitting
// alone on the left. leftIdx is -1 on the opening spread: nothing faces page 1.
export function binderSpread(pageIndex) {
  const spread = Math.floor((Math.max(0, pageIndex) + 1) / 2);
  return { spread, leftIdx: spread * 2 - 1, rightIdx: spread * 2 };
}

// The page a swipe turns to, one on (`by` 1) or back (-1): the next page, or the next two
// that face each other. At either end it stays.
export function turnedTo(pageIndex, by, total, single) {
  const at = Math.min(Math.max(0, pageIndex), total - 1);
  const to = single ? at + by : Math.max(0, binderSpread(at).leftIdx + by * 2);
  return to < 0 || to >= total ? at : to;
}

// Container type labels are translated, but the type itself is the English string
// stored in the database, so the two are paired here rather than in each screen
// that renders one. The label is t(`container.type.${containerTypeKey(type)}`);
// 'misc' is keyed that way and not 'other' because a key ending in a plural
// category is read as a counted phrase by check-locales.mjs.
const CONTAINER_TYPE_KEYS = {
  'Binder': 'binder',
  'Toploader Binder': 'toploaderBinder',
  'Box': 'box',
  'Toploader Box': 'toploaderBox',
  'Graded Slab Box': 'gradedSlabBox',
  'Display Shelf / Stand': 'displayShelf',
  'Deck Box': 'deckBox',
  'Tin / Case': 'tinCase',
  'Other': 'misc',
};

// A type from an older install (or a hand-edited row) has no key; callers fall
// back to showing the stored English rather than mislabelling it "Other".
export const containerTypeKey = (type) => CONTAINER_TYPE_KEYS[type] || null;
