// The client half of the set view: which tiles to show, what is left to buy, and
// what its add buttons add.
//
// The counting itself (owned, missing, percent, missing value per currency) is
// done once, on the server (backend/src/utils/setCompletion.js), for both the card
// view and the variant view. This only filters and groups that answer, so the two
// toggles can change the grid without another request.
import { guessPrinting } from './addFlow.js';

// What a card contributes in the chosen view. With variants on, a Pokémon card
// with finish data is one entry per finish (Normal, Reverse Holofoil, ...); any
// other card is the card itself, owned if any copy is.
export function entriesOf(card, variants = false) {
  if (variants && Array.isArray(card.variants) && card.variants.length) {
    return card.variants.map(v => ({ printing: v.printing, owned: v.owned > 0, price: v.price }));
  }
  return [{ printing: null, owned: card.owned > 0, price: card.price }];
}

// Complete: nothing left to get for this card in this view.
export const isComplete = (card, variants = false) => entriesOf(card, variants).every(e => e.owned);

// show: 'all' | 'owned' | 'missing'. In the variant view a card with one finish
// still to get is "missing" — there is something to buy — and only a card with
// every finish is "owned".
export function filterCards(cards, { show = 'all', variants = false } = {}) {
  if (show === 'owned') return (cards || []).filter(c => isComplete(c, variants));
  if (show === 'missing') return (cards || []).filter(c => !isComplete(c, variants));
  return cards || [];
}

// The missing entries as Mass Entry items: one per card, quantity = the finishes
// still to get. TCGplayer sells every finish of a card under one product (the
// finish is picked per listing, not per line), so two missing finishes are the
// same product bought twice. `setCode` is TCGplayer's code for the set, or null.
export function purchaseList(cards, { variants = false, setCode = null } = {}) {
  const out = [];
  for (const card of cards || []) {
    const missing = entriesOf(card, variants).filter(e => !e.owned).length;
    if (!missing) continue;
    out.push({
      quantity: missing,
      name: card.name,
      setCode,
      number: card.number,
      productId: card.tcgplayer_product_id || null,
    });
  }
  return out;
}

// [[currency, amount], ...] for the missing value, largest first, so the view can
// write "$12.30 + €4.10" without ever adding the two.
export function valueParts(missingValue) {
  return Object.entries(missingValue || {})
    .filter(([, v]) => Number(v) > 0)
    .sort((a, b) => b[1] - a[1]);
}

// The finish a + on a card tile adds (outside the variant view), and a number typed
// without one: the one its rarity speaks for, unless the set's price data says the
// card does not come in it, when it is the first finish the card does come in. A holo
// rare has no plain copy, and a Normal one added for it would show up in the master
// set as a printing that does not exist.
export function defaultFinish(card, game) {
  const guess = guessPrinting(card, game);
  const known = Array.isArray(card?.variants) ? card.variants.map(v => v.printing) : [];
  return known.length && !known.includes(guess) ? known[0] : guess;
}

// The view's own copy of the answer with `delta` copies of `printing` on card
// `cardId`, before the server has confirmed it (the view reads the set again
// afterwards). Null printing: a copy of any finish, so only the card's total moves.
// Never below zero.
export function adjustOwned(cards, cardId, printing, delta) {
  const step = (n) => Math.max(0, (Number(n) || 0) + delta);
  return (cards || []).map(card => {
    if (card.id !== cardId) return card;
    const next = { ...card, owned: step(card.owned) };
    if (printing) {
      next.owned_printings = { ...(card.owned_printings || {}), [printing]: step(card.owned_printings?.[printing]) };
      next.variants = (card.variants || []).map(v => (v.printing === printing ? { ...v, owned: step(v.owned) } : v));
    }
    return next;
  });
}

// What the selection bar's add buttons add, one copy each, as
// [{ card_id, printing }]:
//   'selected'  one copy of each card in `selected` (a Set of ids): in the
//               variant view its first finish still missing, otherwise (or with
//               none missing) the finish its + adds;
//   'missing'   each card not owned at all, or in the variant view each finish
//               not owned (a card with no finish data counts as itself).
export function addsFor(cards, { mode, selected = new Set(), variants = false, game } = {}) {
  const out = [];
  for (const card of cards || []) {
    if (mode === 'selected') {
      if (!selected.has(card.id)) continue;
      const gap = variants && Array.isArray(card.variants) ? card.variants.find(v => !(v.owned > 0)) : null;
      out.push({ card_id: card.id, printing: gap ? gap.printing : defaultFinish(card, game) });
      continue;
    }
    if (variants && Array.isArray(card.variants) && card.variants.length) {
      for (const v of card.variants) if (!(v.owned > 0)) out.push({ card_id: card.id, printing: v.printing });
    } else if (!(card.owned > 0)) {
      out.push({ card_id: card.id, printing: defaultFinish(card, game) });
    }
  }
  return out;
}

// `adds` as POST /collection/bulk-add requests, which take one finish for all their
// cards and at most 250 of them: [{ printing, card_ids }].
export function bulkAddBatches(adds, size = 250) {
  const byFinish = new Map();
  for (const { card_id: id, printing } of adds || []) {
    if (!byFinish.has(printing)) byFinish.set(printing, []);
    byFinish.get(printing).push(id);
  }
  const out = [];
  for (const [printing, ids] of byFinish) {
    for (let i = 0; i < ids.length; i += size) out.push({ printing, card_ids: ids.slice(i, i + size) });
  }
  return out;
}
