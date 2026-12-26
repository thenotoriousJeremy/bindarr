// Planned pockets as Storage draws them (GET /planned-pockets): a card planned into a
// pocket shows there until a copy of it does. The server has the same rule
// (backend/src/utils/plannedPockets.js).
import { resolveCardPrice } from './resolveCardPrice.js';

const pocketOf = (card) => Math.floor((card.position || 0) / 1000);

// What a picked or dragged plan goes by where an entry id would.
export const planPickId = (plan) => `plan:${plan.id}`;
export const planIdOf = (picked) => (String(picked).startsWith('plan:') ? Number(String(picked).slice(5)) : null);

// The plans by page, and what they still need: Map of compartment id -> Map of pocket ->
// plan with `empty` (no card there) and `filled` (its own card is there). `cards` are the
// binder's copies and the ones in Unsorted. `toBuy` are the plans no copy fills, less the
// ones a copy in Unsorted is waiting for.
export function planView(plans, cards, locationId) {
  const there = new Map();
  const loose = new Map();
  for (const card of cards) {
    if (card.location_id == null) loose.set(card.card_id, (loose.get(card.card_id) || 0) + (card.quantity || 1));
    if (card.location_id !== locationId || !card.compartment_id) continue;
    const key = `${card.compartment_id}:${pocketOf(card)}`;
    there.set(key, [...(there.get(key) || []), card.card_id]);
  }
  const pages = new Map();
  const toBuy = [];
  for (const plan of plans) {
    const held = there.get(`${plan.compartment_id}:${plan.pocket}`) || [];
    const shown = { ...plan, empty: held.length === 0, filled: held.includes(plan.card_id) };
    if (!pages.has(plan.compartment_id)) pages.set(plan.compartment_id, new Map());
    pages.get(plan.compartment_id).set(plan.pocket, shown);
    if (shown.filled) continue;
    if (loose.get(plan.card_id) > 0) loose.set(plan.card_id, loose.get(plan.card_id) - 1);
    else toBuy.push(shown);
  }
  return { pages, toBuy };
}

// What those cost, as a location's `worth` is: { currency: amount }.
export function planCost(plans) {
  const cost = {};
  for (const plan of plans) {
    const price = resolveCardPrice(plan);
    const currency = plan.price_currency || 'USD';
    if (price > 0) cost[currency] = (cost[currency] || 0) + price;
  }
  return cost;
}

// The picker's search: every word in the card's name, number or set.
export function matchingChoices(cards, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return cards;
  return cards.filter((card) => {
    const text = [card.name, card.printed_name, card.set_name, card.set_id, card.number, card.number && `#${card.number}`]
      .filter(Boolean).join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}
