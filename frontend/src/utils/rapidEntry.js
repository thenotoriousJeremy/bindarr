// What a line typed into Search & Add's rapid field means: a collector number,
// and optionally its finish and how many copies.
//
//   123      card 123, in the finish and quantity the rapid bar is set to
//   123f     foil                 123e  etched (Magic)
//   123h     holo (Pokémon)       123r  reverse holo (Pokémon)
//   123p     promo (Pokémon)
//   123x3    three copies; 3x123 says the same, and so do 123f x3 and 3x123f
//
// A letter names a finish only right after a digit, so TG05, SV001 or 12a stay
// collector numbers, and only a finish the game has: Magic has no reverse holo.
// With a number on each side of the x (3x12, 12x3) the smaller one is the count:
// counts are a playset or so, collector numbers mostly run higher.
import { finishesOf, MAX_COPIES } from './addFlow.js';

// Letter -> stored finish. f and h are both the foil: a two-finish game stores its
// foil under 'Holofoil' and calls it "Foil", Pokémon calls it "Holofoil".
export const RAPID_SUFFIXES = {
  f: 'Holofoil',
  h: 'Holofoil',
  r: 'Reverse Holofoil',
  e: 'Etched',
  p: 'Promo',
};

// What each letter is called (printing.<name> in the locale files), for saying
// which finish a game lacks in the words that were typed: f is "Foil" even where
// it would be stored as Holofoil.
export const SUFFIX_NAMES = { f: 'foil', h: 'holofoil', r: 'reverseHolofoil', e: 'etched', p: 'promo' };

// Case-blind, but the number keeps the case it was typed in (TG05, SWSH001).
const COUNT_FIRST = /^(\d+)\s*[x×*]\s*(.*\d.*)$/i;
const COUNT_LAST = /^(.*\d.*?)\s*[x×*]\s*(\d+)$/i;
const SUFFIX = /^(.*\d)\s*([a-z])$/i;

// Splits off the "x3" / "3x" part: { rest, count } with count null when none.
function splitCount(text) {
  const first = COUNT_FIRST.exec(text);
  const last = COUNT_LAST.exec(text);
  if (first && last) {
    // Both read ("3x12"). With digits alone on both sides the smaller is the
    // count; otherwise the leading digits are.
    const [, a, b] = first;
    if (/^\d+$/.test(b)) return Number(a) <= Number(b) ? { rest: b, count: Number(a) } : { rest: a, count: Number(b) };
    return { rest: b, count: Number(a) };
  }
  if (first) return { rest: first[2], count: Number(first[1]) };
  if (last) return { rest: last[1], count: Number(last[2]) };
  return { rest: text, count: null };
}

// Read one rapid line for `game`. Returns
//   { number, printing, quantity }   printing / quantity null when not given
//   { error: 'empty' }
//   { error: 'quantity', number }    a count of 0 or past what one add may make
//   { error: 'finish', number, printing, suffix, literal, quantity }
//                                    a finish the game does not have; `literal`
//                                    is the number with its letter, in case the
//                                    letter belongs to it (Magic's promo-pack
//                                    numbers end in p)
export function parseRapidEntry(input, game) {
  const text = String(input == null ? '' : input).trim();
  if (!text) return { error: 'empty' };
  const { rest, count } = splitCount(text);
  const body = rest.trim();
  if (!body) return { error: 'empty' };
  if (count != null && (count < 1 || count > MAX_COPIES)) return { error: 'quantity', number: body };

  const m = SUFFIX.exec(body);
  const suffix = m ? m[2].toLowerCase() : null;
  const printing = suffix ? RAPID_SUFFIXES[suffix] : undefined;
  if (!m || !printing) return { number: body, printing: null, quantity: count };
  const number = m[1].trim();
  if (!finishesOf(game).includes(printing)) {
    return { error: 'finish', number, printing, suffix, literal: body.replace(/\s+/g, ''), quantity: count };
  }
  return { number, printing, quantity: count };
}

// The letters worth showing in the rapid bar's hint for a game: one per finish it
// has, the one its own name for the finish starts with (f for Magic's "Foil", h for
// Pokémon's "Holofoil"). `labelOf(printing)` is the finish's English name for the
// game, as getPrintings gives it.
export function rapidSuffixHints(game, labelOf) {
  const finishes = finishesOf(game);
  const out = [];
  for (const [letter, printing] of Object.entries(RAPID_SUFFIXES)) {
    if (!finishes.includes(printing) || out.some(s => s.printing === printing)) continue;
    const name = String(labelOf(printing) || printing).toLowerCase();
    const own = Object.entries(RAPID_SUFFIXES).find(([l, p]) => p === printing && name.startsWith(l));
    out.push({ letter: own ? own[0] : letter, printing });
  }
  return out;
}
