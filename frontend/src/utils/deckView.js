// What the deck screens work out from the answers they get: no state, no JSX.
import { rulesFor, isOutsideDeck, isSideboard } from './deckRules.js';
import { cardGroup, groupOrder, locationCollator } from '../components/deck/deckHelpers.js';
import { displayName } from './languages.js';

// Where a deck of the overview stands, worked out from what is owned: 'out',
// 'short', 'unfinished', 'rules' (it breaks one) or 'ready'. null if the server
// is older than the app and does not say what is short.
export function deckStatus(deck) {
  if (deck.checked_out) return 'out';
  if (deck.short_count === undefined) return null;
  if (deck.short_count > 0) return 'short';
  const total = deck.total_cards || 0;
  const { size } = rulesFor(deck.game || 'pokemon', deck.format);
  if (!total || total < (deck.target_size || size.exact || size.min || 0)) return 'unfinished';
  if (deck.rule_problems > 0 || (size.exact && total > size.exact)) return 'rules';
  return 'ready';
}

export const DECK_SORTS = ['created_desc', 'created_asc', 'name_asc', 'cards_desc'];

export function decksShown(decks, { term = '', status = 'all', sort = 'created_desc' } = {}) {
  const wanted = term.trim().toLowerCase();
  const made = (d) => new Date(d.created_at).getTime() || 0;
  return (decks || [])
    .filter(d => !wanted || [d.name, d.description, d.category].some(v => (v || '').toLowerCase().includes(wanted)))
    .filter(d => status === 'all' || deckStatus(d) === status)
    .sort((a, b) => {
      if (sort === 'created_asc') return made(a) - made(b);
      if (sort === 'name_asc') return a.name.localeCompare(b.name);
      if (sort === 'cards_desc') return (b.total_cards || 0) - (a.total_cards || 0);
      return made(b) - made(a);
    });
}

// Whether a deck kept in one place is kept in a box of its own.
export const inOwnBox = (deck) => deck.place?.type === 'Deck Box'
  && deck.place.name.toLowerCase().includes(deck.name.trim().toLowerCase());

// The main deck under its headings: by kind (commanders first), or in the order
// the cards are kept. `locations` is card id -> the pull list's places.
export function deckGroups(cards, { game, commandZone, by = 'kind', locations = {} }) {
  if (by === 'place') {
    const at = (card) => locations[card.id]?.find(l => l.location_id);
    const sorted = [...cards].sort((a, b) => {
      const [x, y] = [at(a), at(b)];
      if (!x || !y) return x ? -1 : y ? 1 : displayName(a).localeCompare(displayName(b));
      return locationCollator.compare(x.location_name, y.location_name)
        || locationCollator.compare(x.compartment_display || '', y.compartment_display || '')
        || (x.position || 0) - (y.position || 0)
        || displayName(a).localeCompare(displayName(b));
    });
    return sorted.length ? [{ name: 'location', cards: sorted }] : [];
  }
  const leads = (card) => commandZone && card.is_commander;
  return [
    ...(commandZone ? [{ name: 'Commander', cards: cards.filter(leads) }] : []),
    ...groupOrder(game).map(name => ({
      name,
      cards: cards.filter(c => !leads(c) && cardGroup(game, c).toLowerCase() === name.toLowerCase()),
    })),
  ].filter(g => g.cards.length);
}

// The sideboard is one list, in the order the main deck's headings come in.
export function sideSorted(cards, game) {
  const order = groupOrder(game).map(name => name.toLowerCase());
  const at = (card) => {
    const i = order.indexOf(cardGroup(game, card).toLowerCase());
    return i === -1 ? order.length : i;
  };
  return [...cards].sort((a, b) => at(a) - at(b) || displayName(a).localeCompare(displayName(b)));
}

// Copies that count toward the deck: not tokens.
export const copiesIn = (cards, game) => cards.reduce((n, c) => n + (isOutsideDeck(c, game) ? 0 : c.quantity), 0);

// Groups whose cards cost nothing to play, so their 0 says nothing.
const NO_COST = ['Land', 'Token', 'Rune', 'Battlefield'];
export function cardCost(card, game) {
  if (card.cmc == null || card.cmc === '' || NO_COST.includes(cardGroup(game, card))) return null;
  const value = Number(card.cmc);
  return Number.isFinite(value) ? value : null;
}

// The main deck's copies by cost: 1 to 4 and "5+", with 0 first where a card has it.
export function costBuckets(cards, game) {
  const counts = [0, 0, 0, 0, 0, 0];
  let any = false;
  for (const card of cards) {
    const cost = isSideboard(card) ? null : cardCost(card, game);
    if (cost == null) continue;
    counts[Math.min(5, Math.max(0, Math.floor(cost)))] += card.quantity;
    any = true;
  }
  if (!any) return [];
  return counts.map((count, i) => ({ label: i === 5 ? '5+' : String(i), count })).slice(counts[0] ? 0 : 1);
}

// The pull list (GET /decks/:id/locations) by place, for taking a deck out or
// putting it back. Copies of a card in one slot are one row; `parts` names them.
export function outPlan(locations) {
  const places = new Map();
  const missing = [];
  let total = 0;
  let found = 0;
  for (const card of locations || []) {
    total += card.required || 0;
    found += card.found || 0;
    if (card.missing > 0) missing.push({ card_id: card.card_id, name: card.card_name || card.card_id, count: card.missing });
    for (const at of card.locations || []) {
      const key = at.location_id ? `loc-${at.location_id}` : 'none';
      if (!places.has(key)) {
        places.set(key, { key, id: at.location_id || null, name: at.location_name, type: at.location_type, rows: [] });
      }
      const { rows } = places.get(key);
      const take = at.take || 1;
      const spot = `${card.card_id}:${at.compartment_id || ''}:${Math.floor((at.position || 0) / 1000)}`;
      const row = rows.find(r => r.spot === spot);
      if (row) {
        row.take += take;
        row.parts.push({ entry_id: at.entry_id, take });
      } else rows.push({ ...at, spot, card_id: card.card_id, take, parts: [{ entry_id: at.entry_id, take }] });
    }
  }
  const list = [...places.values()].sort((a, b) => (!a.id - !b.id) || locationCollator.compare(a.name, b.name));
  for (const place of list) {
    place.rows.sort((a, b) => (a.compartment_id || 0) - (b.compartment_id || 0) || (a.position || 0) - (b.position || 0));
    place.count = place.rows.reduce((n, r) => n + r.take, 0);
  }
  return { places: list, missing, total, found };
}

// How many of a `size`-card hand are most often lands, for a deck of `total`
// cards with `lands` of them (the mode of the hypergeometric distribution).
export const usualLands = (total, lands, size = 7) => Math.floor(((size + 1) * (lands + 1)) / (total + 2));

// A card's colours: Magic's letters, the other games' types.
export function coloursOf(card, game) {
  const raw = game === 'mtg' ? card.color_identity : card.types;
  if (Array.isArray(raw)) return raw;
  return raw ? String(raw).split(game === 'mtg' ? /[^WUBRG]*/ : /\s*,\s*/).filter(Boolean) : [];
}
