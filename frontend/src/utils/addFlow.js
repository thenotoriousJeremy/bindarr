// The pure half of adding several finishes of a card in one go (FinishQuantities,
// Search & Add's drawer, the scanner's quick add): how many copies of each finish,
// which finish a card starts on, and how the answers of the adds, one request per
// finish, read as one.
import { getPrintings } from './cardOptions.js';

// The most copies one add may ask for: the server's bound (backend
// utils/requestBounds.js), which CardEntryFields stops at too.
export const MAX_COPIES = 9999;

// The finishes (stored values) a game's cards come in, in the game's own order.
export const finishesOf = (game) => getPrintings(game).map(p => p.value);

// What a card's rarity says when it is never printed plain: Pokémon's "Rare Holo",
// "Double rare" (every ex), "Special illustration rare"..., other games' "Secret Rare".
const FOIL_RARITY = /holo|secret|ultra|shin(y|ing)|double rare|illustration|hyper|radiant|amazing|ace spec|full art/;

// The finish a card's rarity speaks for: the foil for such a rarity, else the plain
// finish. Only ever one the card's game has: a Yu-Gi-Oh! Ultra Rare is no Holofoil (the
// game prints by edition), so it is the game's first finish, where the old guess sent a
// finish the server now refuses.
export function guessPrinting(card, game) {
  const finishes = finishesOf(game);
  const guess = FOIL_RARITY.test(String(card?.rarity || '').toLowerCase()) ? 'Holofoil' : 'Normal';
  return finishes.includes(guess) ? guess : finishes[0];
}

// The finish a copy is in where nobody says: the one above, unless what is known of the
// card says that it does not come in it. Then it is the first one it does come in. That is
// known from its set's price data (`variants`, on the Sets page), or from the prices it has:
// a Pokémon "Rare" of today is a holo, and has a price as one only. A reverse holo alone
// says nothing, for the card is always there without the foil pattern as well. Nor does a
// Pokémon card's price in euros: Cardmarket has one whatever the card is printed on, and it
// is kept as the plain one.
export function usualFinish(card, game) {
  const guess = guessPrinting(card, game);
  const listed = Array.isArray(card?.variants) ? card.variants.map(v => v.printing) : [];
  const told = game !== 'pokemon' || card?.price_currency !== 'EUR';
  const known = listed.length ? listed : finishesOf(game).filter(f => told && f !== 'Reverse Holofoil' && finishPrice(card, f));
  return known.length && !known.includes(guess) ? known[0] : guess;
}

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

// A finish's own market price on a card, or null: unlike resolveCardPrice it never
// falls back to another finish's, so a stepper does not show the normal price
// beside a reverse holo nobody has priced.
const PRICE_COLUMNS = {
  'Normal': 'price_normal',
  'Holofoil': 'price_holofoil',
  'Reverse Holofoil': 'price_reverse_holofoil',
  '1st Edition': 'price_1st_edition',
  'Etched': 'price_etched',
};
export function finishPrice(card, printing) {
  const column = PRICE_COLUMNS[printing];
  const price = column && card ? Number(card[column]) : NaN;
  return Number.isFinite(price) && price > 0 ? price : null;
}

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
