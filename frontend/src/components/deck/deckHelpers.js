// Pure pieces the deck views share: no state, no fetches, no JSX.
import { defaultFormat, defaultTargetSize, defaultAnyPrinting, isMtgToken, isSideboard } from '../../utils/deckRules.js';
import { RIFTBOUND_GROUPS, riftboundGroup } from '../../utils/riftbound.js';
import { pageName } from '../../utils/cardOptions.js';

// Total copies of a card (matched by name) already in a deck's card list.
export const deckCountByName = (deckCards, name) =>
  (deckCards || []).filter(c => c.name === name).reduce((s, c) => s + c.quantity, 0);

// What a new deck starts as for a game: the first format the rules table lists for
// it, sized the way that format is (100 for Commander, 60 otherwise).
export const newDeckDefaults = (game) => {
  const format = defaultFormat(game);
  return { format, targetSize: defaultTargetSize(game, format), anyPrinting: defaultAnyPrinting(game) };
};

// Copies a deck has no copy for: what it holds when checked out, what checkout would
// take otherwise. A server older than the app (the mobile app can be) sends only
// owned/locked, so fall back to those.
export const missingCopies = (card) => (card.missing_qty !== undefined
  ? card.missing_qty
  : Math.max(0, card.quantity - ((card.owned_qty || 0) - (card.locked_qty || 0))));

// The page or row a copy of the pull list is on, or '' for one in no box.
export const keptOnPage = (t, at) => pageName(t, { label: at.compartment_label, idx: at.compartment_idx, display_label: at.compartment_display }, at.location_type);

// "×4 Red Binder, Page 1 · Bulk Box": copies kept in one spot are counted together.
export const formatCardLocations = (t, locations) => {
  const spots = new Map();
  for (const at of locations) {
    const spot = at.location_id == null ? t('cards.unsorted') : [at.location_name, keptOnPage(t, at)].filter(Boolean).join(', ');
    spots.set(spot, (spots.get(spot) || 0) + (at.take || 1));
  }
  return [...spots].map(([spot, n]) => `${n > 1 ? `×${n} ` : ''}${spot}`).join(' · ');
};

// The pull list (GET /decks/:id/locations) names a card's copies once, whichever
// board they are for, and the deck page shares them out main deck first
// (allocated_qty). This is the part of a card's `locations` one row of it has: the
// main deck row's copies, or the sideboard row's after them. `mainRow` is the card's
// main deck row, if it has one.
export function rowLocations(locations, card, mainRow) {
  let skip = isSideboard(card) && mainRow ? (mainRow.allocated_qty ?? mainRow.quantity) : 0;
  let want = card.allocated_qty ?? card.quantity;
  const out = [];
  for (const location of locations || []) {
    let take = location.take || 1;
    const skipped = Math.min(skip, take);
    skip -= skipped;
    take -= skipped;
    if (take <= 0 || want <= 0) continue;
    const used = Math.min(take, want);
    want -= used;
    out.push(used === (location.take || 1) ? location : { ...location, take: used });
  }
  return out;
}

export const locationCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Deck Creation Constants. The format lists come from the rules table
// (shared/deckRules.mjs), so a format added there is offered here too.
export const DECK_CATEGORIES = ['Competitive', 'Casual', 'Tournament', 'Theorycraft', 'Proxy', 'Trade'];
// A deck's category is stored as the English name above and shown translated. A
// category not in the list (an older build's, or set through the API) keeps its
// stored text rather than being mislabelled.
export const deckCategoryLabel = (t, category) => (DECK_CATEGORIES.includes(category)
  ? t(`deck.categoryName.${category.toLowerCase()}`)
  : category);

// The heading a group of deck cards is listed under. Groups are the English card
// types the grouping matches on (cardGroup, groupOrder, plus the command zone);
// only the heading is translated. 'Other' is keyed 'misc': a key ending in a
// plural category is read as a counted phrase.
const GROUP_KEYS = {
  Commander: 'commander',
  'Pokémon': 'pokemon', Trainer: 'trainer', Energy: 'energy',
  Creature: 'creature', Planeswalker: 'planeswalker', Instant: 'instant', Sorcery: 'sorcery',
  Enchantment: 'enchantment', Artifact: 'artifact', Battle: 'battle', Land: 'land',
  Character: 'character', Action: 'action', Item: 'item', Location: 'location',
  Legend: 'legend', Champion: 'champion', Unit: 'unit', Spell: 'spell', Gear: 'gear', Rune: 'rune', Battlefield: 'battlefield',
  Token: 'token',
  Other: 'misc',
};
export const deckGroupLabel = (t, group) => (GROUP_KEYS[group] ? t(`deck.group.${GROUP_KEYS[group]}`) : group);

// MTG card-type buckets, read off the parsed type line stored in subtypes.
const MTG_MAIN_TYPES = ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Enchantment', 'Artifact', 'Battle', 'Land'];
const mtgCardType = (card) => {
  // Before the card types: a token creature is a token, not one of the deck's
  // creatures (#184).
  if (isMtgToken(card)) return 'Token';
  const subs = card.subtypes || [];
  for (const t of MTG_MAIN_TYPES) if (subs.includes(t)) return t;
  return 'Other';
};
const LORCANA_MAIN_TYPES = ['Character', 'Action', 'Item', 'Location'];
const lorcanaCardType = (card) => {
  const supertype = card.supertype || 'Character';
  if (LORCANA_MAIN_TYPES.includes(supertype)) return supertype;
  const subs = card.subtypes || [];
  for (const t of LORCANA_MAIN_TYPES) if (subs.includes(t)) return t;
  return 'Character';
};
// The games served from TCGplayer's catalogue: a card's group is read off its
// TCGplayer card type (card.supertype), which each game words its own way
// ('Effect Monster', 'Spell Card'...), so the match is by word, in this order.
const TCGPLAYER_GROUPS = {
  yugioh: [['Monster', /monster/i], ['Spell', /spell/i], ['Trap', /trap/i]],
  onepiece: [['Leader', /leader/i], ['Character', /character/i], ['Event', /event/i], ['Stage', /stage/i]],
  digimon: [['Digi-Egg', /egg/i], ['Digimon', /digimon/i], ['Tamer', /tamer/i], ['Option', /option/i]],
  fab: [['Hero', /hero/i], ['Equipment', /equipment|weapon/i], ['Attack', /attack/i], ['Defense', /defen[cs]e/i],
    ['Action', /action/i], ['Instant', /instant/i]],
  swu: [['Leader', /leader/i], ['Base', /\bbase\b/i], ['Unit', /unit/i], ['Upgrade', /upgrade/i], ['Event', /event/i]],
  // Resources are the separate 10-card resource deck, kept in the same list.
  gundam: [['Unit', /unit/i], ['Pilot', /pilot/i], ['Command', /command/i], ['Base', /\bbase\b/i],
    ['Resource', /resource/i]],
  // Cyberpunk TCG: Legends sit outside the deck's size, Units fight its Gigs.
  cyberpunk: [['Legend', /legend/i], ['Unit', /unit/i], ['Gear', /gear/i], ['Program', /program/i]],
  // Not TCGplayer's, but its types are words too. The type comes before the traits, one
  // of which can be another type's name.
  champions: [['Hero', /^(hero|alter-ego)/i], ['Ally', /^ally/i], ['Event', /^event/i], ['Support', /^support/i], ['Upgrade', /^upgrade/i],
    ['Player Side Scheme', /^player side scheme/i], ['Resource', /^resource/i]],
};
const tcgplayerGroup = (deckGame, card) => {
  const type = `${card.supertype || ''} ${(card.subtypes || []).join(' ')}`;
  const hit = TCGPLAYER_GROUPS[deckGame].find(([, re]) => re.test(type));
  return hit ? hit[0] : 'Other';
};

// The group a card is listed (and charted) under in a deck of the given game.
export const cardGroup = (deckGame, card) => {
  if (deckGame === 'riftbound') return riftboundGroup(card);
  if (deckGame === 'mtg') return mtgCardType(card);
  if (deckGame === 'lorcana') return lorcanaCardType(card);
  if (TCGPLAYER_GROUPS[deckGame]) return tcgplayerGroup(deckGame, card);
  let type = card.supertype || 'Pokémon';
  if (type === 'Pokemon') type = 'Pokémon';
  return ['Pokémon', 'Trainer', 'Energy'].includes(type) ? type : 'Pokémon';
};

// Groups order based on game
export const groupOrder = (deckGame) => (TCGPLAYER_GROUPS[deckGame]
  ? [...TCGPLAYER_GROUPS[deckGame].map(([name]) => name), 'Other']
  : deckGame === 'riftbound' ? RIFTBOUND_GROUPS : deckGame === 'mtg'
  ? ['Creature', 'Planeswalker', 'Instant', 'Sorcery', 'Enchantment', 'Artifact', 'Battle', 'Land', 'Other', 'Token']
  : (deckGame === 'lorcana'
    ? ['Character', 'Action', 'Item', 'Location', 'Other']
    : ['Pokémon', 'Trainer', 'Energy', 'Other']));
