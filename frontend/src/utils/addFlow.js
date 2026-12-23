// The pure half of adding several finishes of a card in one go (FinishQuantities,
// Search & Add's drawer, the scanner's quick add): how many copies of each finish,
// which finish a card starts on, and how the answers of the adds, one request per
// finish, read as one.
import { getPrintings } from './cardOptions.js';
import { finishPrice, guessFinish, usualFinish as usualOf } from '../../../shared/copyAttributes.mjs';

// The most copies one add may ask for: the server's bound (backend
// utils/requestBounds.js), which CardEntryFields stops at too.
export const MAX_COPIES = 9999;

// The finishes (stored values) a game's cards come in, in the game's own order.
export const finishesOf = (game) => getPrintings(game).map(p => p.value);

// The finish a card's rarity speaks for, and the one a copy is in where nobody says
// (shared/copyAttributes.mjs, which the import reads as well).
export const guessPrinting = (card, game) => guessFinish(card, finishesOf(game));
export const usualFinish = (card, game) => usualOf(card, game, finishesOf(game));

// The form's starting counts: one copy of `printing` ({ Holofoil: 1 }), or of the
// game's first finish when the game has no such finish.
export function initialFinishCounts(game, printing) {
  const finishes = finishesOf(game);
  return { [finishes.includes(printing) ? printing : finishes[0]]: 1 };
}

const clampCopies = (n) => Math.min(MAX_COPIES, Math.max(0, n));

// `counts` with one finish set to `value`: a number or what a field holds. Blank
// or unreadable is 0; nothing goes below 0 or past MAX_COPIES.
export function setFinishCount(counts, printing, value) {
  const n = typeof value === 'number' ? value : parseInt(value, 10);
  return { ...counts, [printing]: clampCopies(Number.isFinite(n) ? Math.trunc(n) : 0) };
}

// One step of a −/+ button.
export const stepFinishCount = (counts, printing, delta) =>
  setFinishCount(counts, printing, ((counts && counts[printing]) || 0) + delta);

// What to add: [{ printing, quantity }] for each finish with a count above 0, in
// the game's order. A finish the game lacks is left out rather than sent to be
// refused.
export const finishAdds = (counts, game) => finishesOf(game)
  .filter(p => ((counts && counts[p]) || 0) > 0)
  .map(p => ({ printing: p, quantity: counts[p] }));

// Copies in all, across finishes.
export const copiesIn = (counts) => Object.values(counts || {}).reduce((sum, n) => sum + (n > 0 ? n : 0), 0);

// The finish whose price an add form shows: the first one being added, or
// `fallback` while none is.
export const leadFinish = (counts, game, fallback) => finishAdds(counts, game)[0]?.printing || fallback;

export { finishPrice };

// The answers of one add's requests (POST /api/collection, one per finish) as one:
// every new entry id, the last place a copy was filed, and how many found no room.
export function mergeAddResults(results) {
  const ids = [];
  let placement = null;
  let unplaced = 0;
  let containerFull = false;
  for (const r of results || []) {
    if (!r) continue;
    if (Array.isArray(r.ids) && r.ids.length) ids.push(...r.ids);
    else if (r.id != null) ids.push(r.id);
    if (r.placement && r.placement.label) placement = r.placement;
    unplaced += Number(r.unplaced) || 0;
    containerFull = containerFull || !!r.container_full;
  }
  return { ids, placement, unplaced, container_full: containerFull };
}

// "2× Normal, 1× Reverse Holofoil": what an add of several finishes made, for its
// toast. `label(printing)` names a finish in the interface language.
export const finishSummary = (adds, label) => (adds || [])
  .map(a => `${a.quantity}× ${label(a.printing)}`)
  .join(', ');
