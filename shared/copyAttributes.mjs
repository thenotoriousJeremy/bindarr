// What a single owned copy can be, for the backend and the frontend alike: its
// finish (printing), its condition, the flags a collector marks it with, and what
// its condition takes off its value when the owner values copies by condition.
//
// The stored strings are English and stay so: the collection table's CHECK
// constraints, container filing rules, imports and exports all match on them.
// Screens translate the label, never the value (frontend/src/utils/cardOptions.js).
import { readRarity } from './cardSort.mjs';

// Every finish a copy may be stored with (collection.printing). Which of them a
// game offers is its registry entry's `printings` kind (shared/games.json), below.
export const PRINTINGS = ['Normal', 'Holofoil', 'Reverse Holofoil', '1st Edition', 'Promo', 'Etched'];

// A game's finishes, as stored values. A two-finish game files its foil under
// 'Holofoil' (the column its foil price lives in) and labels it "Foil"; Yu-Gi-Oh!
// prints by edition; Magic adds the etched foil, which Scryfall prices on its own; and
// Marvel Champions has no foils at all.
export const PRINTING_KINDS = {
  pokemon: ['Normal', 'Holofoil', 'Reverse Holofoil', '1st Edition', 'Promo'],
  foil: ['Normal', 'Holofoil'],
  'foil-etched': ['Normal', 'Holofoil', 'Etched'],
  edition: ['Normal', '1st Edition'],
  plain: ['Normal'],
};

// The stored finishes a game offers, by its registry entry (or kind name). An
// unknown game gets every finish, as the app always has, so nothing old is refused.
export function printingsForKind(kind) {
  return PRINTING_KINDS[kind] || PRINTINGS;
}

// What a card's rarity says when it is never printed plain: Pokémon's "Rare Holo",
// "Double rare" (every ex), "Special illustration rare"..., other games' "Secret Rare".
const FOIL_RARITY = /holo|secret|ultra|shin(y|ing)|double rare|illustration|hyper|radiant|amazing|ace spec|full art/;

// The finish a card's rarity speaks for: the foil for such a rarity, else the plain
// finish. Only ever one of `finishes`, the ones the card's game has: a Yu-Gi-Oh! Ultra
// Rare is no Holofoil (the game prints by edition), so it is the game's first.
export function guessFinish(card, finishes) {
  const guess = FOIL_RARITY.test(readRarity(card?.rarity).words) ? 'Holofoil' : 'Normal';
  return finishes.includes(guess) ? guess : finishes[0];
}

// A finish's own market price on a card, or null. It never falls back to another
// finish's, so a reverse holo nobody has priced does not show the normal price.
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

// The finish a copy is in where nobody says: the one above, unless what is known of the
// card says that it does not come in it. Then it is the first one it does come in. That is
// known from its set's price data (`variants`, on the Sets page), or from the prices it has:
// a Pokémon "Rare" of today is a holo, and has a price as one only. A reverse holo alone
// says nothing, for the card is always there without the foil pattern as well. Nor does a
// Pokémon card's price in euros: Cardmarket has one whatever the card is printed on, and it
// is kept as the plain one.
export function usualFinish(card, game, finishes) {
  const guess = guessFinish(card, finishes);
  const listed = Array.isArray(card?.variants) ? card.variants.map(v => v.printing) : [];
  const told = game !== 'pokemon' || card?.price_currency !== 'EUR';
  const known = listed.length ? listed : finishes.filter(f => told && f !== 'Reverse Holofoil' && finishPrice(card, f));
  return known.length && !known.includes(guess) ? known[0] : guess;
}

export const CONDITIONS = ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'];

// Flags a copy can carry on top of its finish and condition. A proxy is a
// stand-in, worth nothing, so every value total leaves it out.
export const COPY_FLAGS = ['signed', 'altered', 'misprint', 'proxy'];

// What a copy in each condition is worth against the Near Mint price every source
// quotes, when the owner values copies by condition (users.value_by_condition, on
// by default). No source prices a played copy, so this is the usual market
// discount: Lightly Played 15% off, Moderately Played 25%, Heavily Played 40%,
// Damaged 60%. The owner can change any of them (users.condition_factors).
export const DEFAULT_CONDITION_FACTORS = {
  'Near Mint': 1,
  'Lightly Played': 0.85,
  'Moderately Played': 0.75,
  'Heavily Played': 0.6,
  'Damaged': 0.4,
};

// The owner's factors over the defaults: only known conditions, only numbers from
// 0 to 1. Accepts the stored JSON text or an object; anything unreadable is the
// defaults. Near Mint is always 1, since it is the price itself.
export function readConditionFactors(raw) {
  let given = raw;
  if (typeof raw === 'string') {
    try { given = JSON.parse(raw); } catch { given = null; }
  }
  const out = { ...DEFAULT_CONDITION_FACTORS };
  if (given && typeof given === 'object') {
    for (const condition of CONDITIONS) {
      const n = Number(given[condition]);
      if (condition !== 'Near Mint' && given[condition] != null && Number.isFinite(n) && n >= 0 && n <= 1) out[condition] = n;
    }
  }
  return out;
}

// How the owner values copies: { byCondition, factors }. From a user row or the
// session user (value_by_condition, condition_factors); a missing setting is on,
// the default.
export function valuationOf(user) {
  const flag = user ? user.value_by_condition : undefined;
  return {
    byCondition: flag == null ? true : !!Number(flag),
    factors: readConditionFactors(user ? user.condition_factors : null),
  };
}

// The share of the Near Mint price a copy in `condition` is worth.
export function conditionFactor(condition, factors = DEFAULT_CONDITION_FACTORS) {
  const f = factors && factors[condition];
  return typeof f === 'number' && Number.isFinite(f) ? f : 1;
}

const roundCents = (n) => Math.round(n * 100) / 100;

// What one owned copy is worth, from the market price of its finish (`marketPrice`,
// as resolveCardPrice gives it) and the copy itself:
//   · a proxy is worth nothing;
//   · a value set on the copy (typed by the owner, or a graded price for this
//     exact slab) is what it is worth, untouched;
//   · a slab is valued at the raw price as before: its grade, not a condition,
//     says what it is, and a graded value is what prices it properly;
//   · otherwise, valued by condition, the Near Mint price times the condition's
//     factor; not valued by condition, the market price as it stands.
export function copyValueFrom(marketPrice, copy, valuation) {
  if (!copy) return marketPrice || 0;
  if (Number(copy.proxy)) return 0;
  if (copy.market_value > 0) return copy.market_value;
  const price = Number(marketPrice) || 0;
  if (!valuation || !valuation.byCondition) return price;
  if (copy.grader && copy.grader !== 'Raw') return price;
  return roundCents(price * conditionFactor(copy.condition || 'Near Mint', valuation.factors));
}
