// Deck construction rules for every game and format — ONE implementation, server
// and browser alike.
//
// The server enforces the copy limit with it (backend/src/utils/deckRules.js, which
// reaches this ES module through import() because the backend is CommonJS) and the
// deck builder uses it for the same limit, its format lists and the warnings in
// Deck Health. Both used to keep their own copy of isBasicEnergyOrLand, and the
// copies had the same bug: any land with a basic land TYPE counted as basic, so
// Breeding Pool ("Land — Forest Island") skipped the copy limit entirely.
//
// Pure: cards in, answers out. A card is a card_cache row as either side holds it —
// `subtypes` and `color_identity` may be JSON strings or already-parsed arrays.

const parseList = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw) {
    try {
      const value = JSON.parse(raw);
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }
  return [];
};

// scryfallApi.normalizeCard keeps a Magic card's whole type line, split into words,
// in `subtypes` — so the supertypes (Basic, Legendary) are in there too.
const typeWords = (card) => parseList(card && card.subtypes);

// One spelling of a name for comparisons. Nazgûl and Nazgul are the same card; which
// one a cache row holds is not something the user can see or control.
const foldName = (name) => String(name || '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

const SNOW_BASICS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes'].map(n => `Snow-Covered ${n}`);
const BASIC_LAND_NAMES = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes', ...SNOW_BASICS]);

// Basic is a supertype, printed only on basic lands ("Basic Land — Forest",
// "Basic Snow Land — Island"). A basic land TYPE is not enough: Breeding Pool and
// Tropical Island are both "Land — Forest Island", and both are four-ofs.
export function isBasicLand(card) {
  if (!card) return false;
  const words = typeWords(card);
  if (words.length) return words.includes('Basic') && (words.includes('Land') || card.supertype === 'Land');
  // A row cached without its type line: only the basics' own names can say.
  return BASIC_LAND_NAMES.has(String(card.name || ''));
}

// Pokémon: Energy that is not Special.
export function isBasicEnergy(card) {
  return !!card && card.supertype === 'Energy' && !typeWords(card).includes('Special');
}

// Magic: a token or an emblem ("Token Creature — Goblin", "Emblem — Elspeth"), read
// off the type line. Made in play, never decked, though a list may keep them handy
// (#184: a token with power and toughness was counted as a creature of the deck).
export function isMtgToken(card) {
  if (!card) return false;
  const words = typeWords(card);
  return words.includes('Token') || words.includes('Emblem');
}

// Cards whose own text overrides the copy limit. Read from oracle_text when the row
// has it, so a card printed next year is covered without an edit here; this list is
// for rows cached before oracle_text was (they gain it on their next re-cache, which
// the daily price sweep does for every owned and decked card).
const PRINTED_LIMITS = {
  'relentless rats': Infinity,
  'shadowborn apostle': Infinity,
  'rat colony': Infinity,
  'persistent petitioners': Infinity,
  "dragon's approach": Infinity,
  'slime against humanity': Infinity,
  'templar knight': Infinity,
  'hare apparent': Infinity,
  'tempest hawk': Infinity,
  'cid, timeless artificer': Infinity,
  'seven dwarves': 7,
  'nazgul': 9,
};
const COUNT_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

// "A deck can have any number of cards named Relentless Rats." / "A deck can have up
// to seven cards named Seven Dwarves." Returns Infinity, a number, or null for a
// card that sets no limit of its own.
export function printedCopyLimit(card) {
  const text = String((card && card.oracle_text) || '');
  if (/\bA deck can have any number of cards named\b/i.test(text)) return Infinity;
  const upTo = /\bA deck can have up to (\w+) cards named\b/i.exec(text);
  if (upTo) {
    const n = COUNT_WORDS[upTo[1].toLowerCase()] || parseInt(upTo[1], 10);
    if (n > 0) return n;
  }
  const listed = PRINTED_LIMITS[foldName(card && card.name)];
  return listed === undefined ? null : listed;
}

// Two printings are the same card for a deck that accepts any printing when their
// oracle ids match. A row cached before oracle_id existed has none until its next
// re-cache; Magic's English name is unique per oracle card, so the name stands in
// until then rather than calling every older row a different card.
const sameOracleCard = (a, b) => (a.oracle_id && b.oracle_id
  ? a.oracle_id === b.oracle_id
  : foldName(a.name) === foldName(b.name));

// A Lorcana card's full name is its name plus version ("Mickey Mouse - Brave Little
// Tailor"), and lorcastApi.normalizeCard stores exactly that as `name` — the same
// string its reprints and enchanted printings carry, and the one the copy limit is
// counted by.
const sameFullName = (a, b) => foldName(a.name) === foldName(b.name);

// --- Riftbound -----------------------------------------------------------------
//
// From Riot's own material (the Deckbuilding Primer and the Core Rules patch notes
// on riftbound.leagueoflegends.com; the Core Rules document itself could not be
// fetched to read): one Champion Legend, which sets the deck's domains; a Main Deck
// of at least 40 units, spells and gear including the Chosen Champion (a Champion
// unit of the Legend's champion); at most 3 copies of a card; Signature cards only
// of the Legend's champion, at most 3 in all; a Rune Deck of exactly 12; 3
// Battlefields, all different; every card inside the Legend's domains (Colorless
// fits any). Bindarr keeps a deck as one list, so a card's zone is its type, and
// tokens are made in play, never decked.

// RiftCodex's own supertypes; the rest of `subtypes` is tags (riftcodexApi).
const RB_SUPERTYPES = new Set(['Champion', 'Signature', 'Token', 'Basic']);
const RB = { mainMin: 40, copies: 3, runes: 12, battlefields: 3, signatures: 3 };

export function riftboundZone(card) {
  if (typeWords(card).includes('Token')) return 'token';
  const type = card && card.supertype;
  if (type === 'Legend') return 'legend';
  if (type === 'Rune') return 'rune';
  if (type === 'Battlefield') return 'battlefield';
  return 'main';
}

// One card for the copy rule, whatever the printing: RiftCodex names printings
// 'Vi - Piltover Enforcer (Signature)' / '(Overnumbered)', and writes the same card
// 'Rengar - Trophy Hunter' in one set and 'Rengar, Trophy Hunter' in another.
export function riftboundName(name) {
  return foldName(String(name || '')
    .replace(/(\s*\([^()]*\))+\s*$/, '')
    .replace(/\s*(?:,|\s-\s|\s–\s)\s*/g, ' - ')
    .replace(/\s+/g, ' '));
}
const rbKey = (card) => `${riftboundZone(card)}:${riftboundName(card && card.name)}`;

// One card for the copy rule across TCGplayer printings. TCGplayer names a
// printing by suffix — 'Dark Magician (Alternate Art)', 'Luke Skywalker
// (Hyperspace)', 'Omnimon (Parallel)' — and those are the same card. Flesh and
// Blood is the exception: its pitch colour, '(Red)' / '(Yellow)' / '(Blue)', names
// a different card, so a colour suffix stays.
const PITCH_COLOUR = /^\((red|yellow|blue)\)$/i;
export function tcgplayerCardName(name) {
  let s = String(name || '').trim();
  const keep = [];
  for (;;) {
    const m = /\s*(\([^()]*\))\s*$/.exec(s);
    if (!m) break;
    if (PITCH_COLOUR.test(m[1])) keep.unshift(m[1].toLowerCase());
    s = s.slice(0, m.index);
  }
  return foldName([s, ...keep].join(' ').replace(/\s+/g, ' '));
}

// The Gundam Card Game limits copies by card NUMBER (GD01-001), not by name: a
// dozen different Units are all called "Gundam". A parallel printing keeps its
// number; a card without one falls back to its name. Resources fill the separate
// 10-card resource deck and have no copy limit.
const gundamCardKey = (card) => {
  const number = String((card && card.number) || '').trim().toUpperCase();
  return number || tcgplayerCardName(card && card.name);
};
const isGundamResource = (card) => /\bresource\b/i.test(String((card && card.supertype) || ''));

// Cyberpunk TCG: exactly 3 Legends set the deck's per-color RAM ceiling; they
// ride in the same list but outside the 40-50 card size rule (7.3, 7.3.4).
const isCyberpunkLegend = (card) => /\blegend\b/i.test(String((card && card.supertype) || ''));

// The champion a Legend or champion unit belongs to: the name before its title,
// else its first tag.
function rbChampion(card) {
  const name = String((card && card.name) || '');
  const head = name.split(/\s-\s|,\s/)[0].replace(/\s*\([^()]*\)\s*$/, '').trim();
  if (head && head !== name) return head.toLowerCase();
  const tags = typeWords(card).filter(t => !RB_SUPERTYPES.has(t));
  return tags.length ? String(tags[0]).toLowerCase() : null;
}
const rbTags = (card) => typeWords(card).filter(t => !RB_SUPERTYPES.has(t)).map(t => String(t).toLowerCase());
const rbDomains = (card) => parseList(card && (card.types || card.color_identity)).filter(d => d && d !== 'Colorless');

function riftboundCopyLimit(card) {
  const zone = riftboundZone(card);
  if (zone === 'token') return 0;
  if (zone === 'legend' || zone === 'battlefield') return 1;
  if (zone === 'rune') return RB.runes;
  return RB.copies;
}

// Everything a Riftbound deck still breaks, each { code: 'rb_*', ...details }. The
// sideboard's cards are Main Deck cards brought in between games, so their copies
// count with the Main Deck's toward the copy limit, and toward nothing else.
function riftboundWarnings(list, side = []) {
  const warnings = [];
  const add = (code, details = {}) => warnings.push({ code: `rb_${code}`, ...details });
  const by = { legend: [], main: [], rune: [], battlefield: [], token: [] };
  for (const c of list) by[riftboundZone(c)].push(c);
  const count = (cards) => cards.reduce((n, c) => n + Number(c.quantity), 0);

  const legends = count(by.legend);
  if (legends !== 1) add('legendCount', { count: legends });
  const legend = by.legend[0] || null;
  const champion = legend ? rbChampion(legend) : null;
  const championLabel = legend ? String(legend.name).split(/\s-\s|,\s/)[0] : '';
  const allowed = legend ? new Set(rbDomains(legend)) : null;

  const main = count(by.main);
  if (main < RB.mainMin) add('mainDeckSize', { count: main, min: RB.mainMin });
  if (champion && !by.main.some(c => c.supertype === 'Unit' && typeWords(c).includes('Champion')
    && (rbChampion(c) === champion || rbTags(c).includes(champion)))) {
    add('noChosenChampion', { champion: championLabel });
  }
  const copies = new Map();
  for (const c of [...by.main, ...side.filter(s => riftboundZone(s) === 'main')]) {
    const e = copies.get(rbKey(c)) || { name: c.name, n: 0 };
    e.n += Number(c.quantity);
    copies.set(rbKey(c), e);
  }
  for (const { name, n } of copies.values()) if (n > RB.copies) add('tooManyCopies', { name, count: n, max: RB.copies });

  const signatures = by.main.filter(c => typeWords(c).includes('Signature'));
  const signatureCount = count(signatures);
  if (signatureCount > RB.signatures) add('tooManySignatures', { count: signatureCount, max: RB.signatures });
  if (champion) {
    for (const c of signatures) if (!rbTags(c).includes(champion)) add('signatureMismatch', { name: c.name, champion: championLabel });
  }

  const runes = count(by.rune);
  if (runes !== RB.runes) add('runeCount', { count: runes, required: RB.runes });
  const battlefields = count(by.battlefield);
  if (battlefields !== RB.battlefields) add('battlefieldCount', { count: battlefields, required: RB.battlefields });
  const fields = new Map();
  for (const c of by.battlefield) {
    const e = fields.get(rbKey(c)) || { name: c.name, n: 0 };
    e.n += Number(c.quantity);
    fields.set(rbKey(c), e);
  }
  for (const { name, n } of fields.values()) if (n > 1) add('duplicateBattlefield', { name });

  if (allowed) {
    for (const c of [...by.main, ...by.rune]) {
      const outside = rbDomains(c).filter(d => !allowed.has(d));
      if (outside.length) add('offDomain', { name: c.name, domains: outside.join(', ') });
    }
  }
  for (const c of by.token) add('tokenInDeck', { name: c.name });
  return warnings;
}

// --- Marvel Champions ----------------------------------------------------------
//
// One hero with every card of their own, and 40 to 50 cards besides the hero card:
// the hero's, basic cards and those of one aspect, no more copies of a card than it
// allows itself (three of most). What a hero may do differently, like Spider-Woman's
// two aspects, comes with the hero's card (`attributes`, backend/src/marvelcdbApi.js).

// The numbers and facts on a card (`attributes`), parsed or as the database keeps them.
export const factsOf = (card) => {
  const raw = card && card.attributes;
  if (typeof raw !== 'string') return raw || {};
  try { return JSON.parse(raw) || {}; } catch { return {}; }
};
// 'Hero', an aspect, 'Basic', 'Campaign' or 'Encounter'.
const chColor = (card) => parseList(card && card.types)[0] || '';
const chAspect = (card) => (/^(hero|basic|campaign|encounter)?$/i.test(chColor(card)) ? null : chColor(card));
const isChHero = (card) => /^(hero|alter-ego)$/i.test(String((card && card.supertype) || ''));
const isChEncounter = (card) => chColor(card) === 'Encounter';
// In the box with the deck, but not among its 40 to 50 cards: what starts in play, the
// second deck some heroes have, and what a campaign hands out.
const isBesideChDeck = (card) => {
  const { permanent, set_type: kind } = factsOf(card);
  return isChHero(card) || isChEncounter(card) || !!permanent || kind === 'hero_special' || chColor(card) === 'Campaign';
};
const championsCopyLimit = (card) => (isChHero(card) ? 1 : factsOf(card).deck_limit || null);
const championsKey = (card) => (card && card.oracle_id) || foldName(card && card.name);

// What a list calls a card by where the game's full names say more: "Vex - Gloomist"
// for one with a printing after it, "Black Cat" for "Black Cat (Felicia Hardy)".
export const LIST_NAMES = {
  riftbound: riftboundName,
  champions: (name) => foldName(String(name || '').replace(/(\s*\([^()]*\))+\s*$/, '')),
};

// The hero cards a list leaves out: MarvelCDB writes the hero without a count, so it is
// read off their own cards. `heroes` are the hero cards to choose from.
export function heroLeftOut(cards, heroes) {
  if (cards.some(isChHero)) return [];
  const own = new Set(cards.filter(c => factsOf(c).set_type === 'hero' && !isChEncounter(c)).map(c => factsOf(c).set_code));
  return own.size === 1 ? heroes.filter(c => isChHero(c) && own.has(factsOf(c).set_code)) : [];
}

// Whether a hero's own rule lets this card in from an aspect the deck is not of:
// { type: ['event'], trait: ['attack', 'thwart'], resource: ['energy'] }.
function chRuleTakes(rule, card) {
  const type = String(card.supertype || '').toLowerCase().replace(/ /g, '_');
  const traits = typeWords(card).map(t => String(t).toLowerCase());
  return (!rule.type || rule.type.includes(type))
    && (!rule.trait || rule.trait.some(t => traits.includes(String(t).toLowerCase())))
    && (!rule.resource || rule.resource.some(r => factsOf(card)[r] > 0));
}

// What a Marvel Champions deck breaks besides its size and copies, each
// { code: 'ch_*', ...details }.
function championsWarnings(list) {
  const warnings = [];
  const add = (code, details) => warnings.push({ code: `ch_${code}`, ...details });
  const count = (cards) => cards.reduce((n, c) => n + Number(c.quantity), 0);
  const names = (cards) => [...new Set(cards.map(c => c.name))];

  const encounter = list.filter(isChEncounter);
  if (encounter.length) add('encounter', { names: names(encounter) });

  // Told apart by their set: Ironheart has three hero cards.
  const heroes = new Map(list.filter(isChHero).map(c => [factsOf(c).set_code || c.name, c]));
  if (heroes.size !== 1) add('heroes', { count: heroes.size });
  if (heroes.size !== 1) return warnings;
  const [[own, card]] = heroes;
  const hero = String(card.name).replace(/\s*\([^()]*\)$/, '');
  const { own_cards: ownCards = 0, options = [], requirements } = factsOf(card);
  const { aspects: most = 1, limit } = (requirements || [])[0] || {};

  const deck = list.filter(c => !isBesideChDeck(c));
  const ofAHero = deck.filter(c => factsOf(c).set_type === 'hero');
  const mine = ofAHero.filter(c => factsOf(c).set_code === own);
  if (count(mine) < ownCards) add('ownCards', { hero, count: count(mine), all: ownCards });
  const others = ofAHero.filter(c => !mine.includes(c));
  if (others.length) add('otherHero', { hero, names: names(others) });

  // An aspect with a card no rule lets in is one the deck is of; after those, the
  // ones with most cards.
  const rest = deck.filter(c => !ofAHero.includes(c));
  const cards = new Map();
  for (const c of rest.filter(chAspect)) cards.set(chAspect(c), [...(cards.get(chAspect(c)) || []), c]);
  const letIn = (c) => options.some(rule => chRuleTakes(rule, c));
  const bound = [...cards.keys()].filter(a => !cards.get(a).every(letIn));
  if (bound.length > most) {
    add('aspects', { hero, count: most, aspects: bound });
  } else {
    const byCount = [...cards.keys()].sort((a, b) => count(cards.get(b)) - count(cards.get(a)));
    const chosen = [...new Set([...bound, ...byCount])].slice(0, most);
    for (const rule of options) {
      const extra = rest.filter(c => chAspect(c) && !chosen.includes(chAspect(c)) && chRuleTakes(rule, c));
      if (rule.limit && count(extra) > rule.limit) add('extraCards', { hero, count: count(extra), max: rule.limit });
      if (rule.name_limit && names(extra).length > rule.name_limit) add('extraNames', { hero, count: names(extra).length, max: rule.name_limit });
    }
    // Two aspects or four go in with as many cards each.
    const each = chosen.map(a => count(cards.get(a)));
    if (most > 1 && each.length && (each.length < most || new Set(each).size > 1)) {
      add('equalAspects', { hero, count: most, aspects: chosen.map((a, i) => `${a} ×${each[i]}`) });
    }
  }

  if (limit) {
    for (const key of new Set(rest.map(championsKey))) {
      const copies = rest.filter(c => championsKey(c) === key);
      if (count(copies) > limit) warnings.push({ code: 'copy_limit', name: copies[0].name, count: count(copies), limit });
    }
  }
  return warnings;
}

// The table. One entry per game, one row per format: adding either is one entry.
//
//   rules        what every format of the game uses unless its row says otherwise —
//                size ({ exact } | { min, max }) and copies (per card name).
//   formats      what the deck builder offers, in order; the first is the default.
//                `match` catches free-text names stored before the lists existed.
//   commander    a command zone: { max } commanders, every card inside their
//                combined colour identity. `planeswalkers` lets any legendary
//                planeswalker lead, as Brawl does.
//   unlimited    cards exempt from the copy limit (basic lands, basic Energy).
//   printedLimit cards that set their own limit in their text.
//   sameCard     what "any printing" means for the game. A game without one is
//                always matched by exact printing: Pokémon reprints differ in
//                legality, and its players expect exact.
//   anyPrinting  whether a new deck accepts any printing by default.
//   cardLimit    a per-card copy limit, replacing `copies` (Riftbound, by zone).
//   copyKey      what counts as one card for the copy limit (default: its name).
//   warnings     the game's own construction rules, replacing the generic size
//                and copy checks: (main deck, sideboard) -> warnings.
//   moreWarnings the same, for rules a game has on top of the generic ones.
//   sizeExcludes cards kept in the list that the size rule does not count (Gundam's
//                separate resource deck, Marvel Champions' hero card).
//   outsideDeck  cards a list may hold that are not part of the deck at all
//                (Magic's tokens and emblems, which are made in play): no size,
//                copy, commander or colour rule counts them, and they are listed
//                under their own heading.
//   targetSize   a new deck's target when the list holds more than `size` counts:
//                the whole list a player assembles.
// How big a sideboard each format allows is not here but in the game registry
// (shared/games.json deck.sideboard), as data; sideboardRule below reads it.
export const DECK_GAMES = {
  pokemon: {
    rules: { size: { exact: 60 }, copies: 4 },
    unlimited: isBasicEnergy,
    formats: [
      { name: 'Standard' },
      { name: 'Expanded' },
      { name: 'GLC (Gym Leader Challenge)' },
      { name: 'Unlimited' },
      { name: 'Retro' },
    ],
  },
  mtg: {
    rules: { size: { min: 60 }, copies: 4 },
    unlimited: isBasicLand,
    outsideDeck: isMtgToken,
    printedLimit: printedCopyLimit,
    sameCard: sameOracleCard,
    anyPrinting: true,
    formats: [
      { name: 'Commander / EDH', match: /commander|\bedh\b/i, size: { exact: 100 }, copies: 1, commander: { max: 2 } },
      { name: 'Brawl', size: { exact: 100 }, copies: 1, commander: { max: 2, planeswalkers: true } },
      { name: 'Standard' },
      { name: 'Modern' },
      { name: 'Pioneer' },
      { name: 'Legacy' },
      { name: 'Vintage' },
      { name: 'Pauper' },
    ],
  },
  lorcana: {
    rules: { size: { min: 60 }, copies: 4 },
    sameCard: sameFullName,
    anyPrinting: true,
    formats: [
      { name: 'Core (Constructed)' },
      { name: 'Casual' },
      { name: 'Draft / Sealed' },
    ],
  },
  riftbound: {
    rules: { size: {}, copies: RB.copies },
    cardLimit: riftboundCopyLimit,
    copyKey: rbKey,
    // Exact printing by default; a deck that opts in accepts any printing of the card.
    sameCard: (a, b) => rbKey(a) === rbKey(b),
    warnings: riftboundWarnings,
    // 56 = Legend + 40 Main Deck + 12 runes + 3 battlefields, in one list.
    formats: [
      { name: 'Constructed', size: { min: 56 } },
      { name: 'Casual' },
    ],
  },
  // The games served from TCGplayer's catalogue (tcgcsvGameApi). Basic
  // constructed rules only — deck size and the copy limit — counted by card
  // name with TCGplayer's printing suffixes taken off (tcgplayerCardName).
  yugioh: {
    // Main Deck 40-60; the Extra Deck is kept in the same list, so only the
    // minimum is checked. The Side Deck is the deck's sideboard.
    rules: { size: { min: 40 }, copies: 3 },
    copyKey: (card) => tcgplayerCardName(card && card.name),
    sameCard: (a, b) => tcgplayerCardName(a && a.name) === tcgplayerCardName(b && b.name),
    anyPrinting: true,
    formats: [{ name: 'Advanced' }, { name: 'Traditional' }, { name: 'Casual' }],
  },
  onepiece: {
    // 50 cards plus the Leader, in one list.
    rules: { size: { min: 51 }, copies: 4 },
    copyKey: (card) => tcgplayerCardName(card && card.name),
    sameCard: (a, b) => tcgplayerCardName(a && a.name) === tcgplayerCardName(b && b.name),
    anyPrinting: true,
    formats: [{ name: 'Standard' }, { name: 'Casual' }],
  },
  digimon: {
    // 50 in the main deck; up to 5 Digi-Eggs ride in the same list.
    rules: { size: { min: 50 }, copies: 4 },
    copyKey: (card) => tcgplayerCardName(card && card.name),
    sameCard: (a, b) => tcgplayerCardName(a && a.name) === tcgplayerCardName(b && b.name),
    anyPrinting: true,
    formats: [{ name: 'Standard' }, { name: 'Casual' }],
  },
  fab: {
    // Classic Constructed: 60 cards plus the hero and equipment; Blitz: 40, two
    // copies. A card's pitch colour is part of its name here — '(Red)' and
    // '(Blue)' are different cards — and tcgplayerCardName keeps it.
    rules: { size: { min: 60 }, copies: 3 },
    copyKey: (card) => tcgplayerCardName(card && card.name),
    sameCard: (a, b) => tcgplayerCardName(a && a.name) === tcgplayerCardName(b && b.name),
    anyPrinting: true,
    formats: [
      { name: 'Classic Constructed' },
      { name: 'Blitz', size: { min: 40 }, copies: 2 },
      { name: 'Casual' },
    ],
  },
  swu: {
    // 50 cards plus a Leader and a Base.
    rules: { size: { min: 50 }, copies: 3 },
    copyKey: (card) => tcgplayerCardName(card && card.name),
    sameCard: (a, b) => tcgplayerCardName(a && a.name) === tcgplayerCardName(b && b.name),
    anyPrinting: true,
    formats: [{ name: 'Premier' }, { name: 'Twin Suns' }, { name: 'Casual' }],
  },
  gundam: {
    // Exactly 50 in the main deck, at most 4 of a card number. The 10-card
    // resource deck rides in the same list, outside the size and copy rules, so a
    // finished list is 60. The two-colour limit is not checked.
    rules: { size: { exact: 50 }, copies: 4 },
    sizeExcludes: isGundamResource,
    targetSize: 60,
    unlimited: isGundamResource,
    copyKey: gundamCardKey,
    sameCard: (a, b) => gundamCardKey(a) === gundamCardKey(b),
    anyPrinting: true,
    formats: [{ name: 'Standard' }, { name: 'Casual' }],
  },
  champions: {
    rules: { size: { min: 40, max: 50 }, copies: 3 },
    sizeExcludes: isBesideChDeck,
    targetSize: 41,   // with the hero card
    printedLimit: championsCopyLimit,
    copyKey: championsKey,
    sameCard: sameOracleCard,
    anyPrinting: true,
    moreWarnings: championsWarnings,
    formats: [{ name: 'Standard' }, { name: 'Casual' }],
  },
  cyberpunk: {
    // Comprehensive rules 7.3: exactly 3 Legends and a main deck of 40-50.
    // The Legends ride in the same list outside the size rule, as Gundam's
    // resources do, so a finished list is 43-53. The copy rule (7.3.3) is 3 of
    // a card with an identical name and subtitle, "even if they have different
    // card numbers": an Epic or Iconic printing shares its base card's limit,
    // and tcgplayerCardName's printing-suffix cut is exactly that pair. Not
    // checked: the per-color RAM ceiling the Legends set (7.3.4) and the rule
    // against two Legends of one name (7.3.1) — the same stance Gundam takes
    // on its two-colour limit.
    rules: { size: { min: 40, max: 50 }, copies: 3 },
    sizeExcludes: isCyberpunkLegend,
    targetSize: 53,
    copyKey: (card) => tcgplayerCardName(card && card.name),
    sameCard: (a, b) => tcgplayerCardName(a && a.name) === tcgplayerCardName(b && b.name),
    anyPrinting: true,
    formats: [{ name: 'Standard' }, { name: 'Casual' }],
  },
};

// A game this table does not know yet still gets the copy limit every game here
// shares, and no size rule it might not have.
const UNKNOWN_GAME = { rules: { size: {}, copies: 4 }, formats: [] };
const gameEntry = (game) => DECK_GAMES[game] || UNKNOWN_GAME;

function findFormat(entry, format) {
  const wanted = String(format || '').trim().toLowerCase();
  if (!wanted) return null;
  return entry.formats.find(f => f.name.toLowerCase() === wanted)
    || entry.formats.find(f => f.match && f.match.test(wanted))
    || null;
}

// The rules a deck is held to. An unrecognised format gets the game's own rules.
export function rulesFor(game, format) {
  const entry = gameEntry(game);
  const row = findFormat(entry, format);
  return {
    game,
    format: row ? row.name : (format || defaultFormat(game)),
    size: (row && row.size) || entry.rules.size || {},
    copies: row && row.copies != null ? row.copies : entry.rules.copies,
    commander: (row && row.commander) || null,
  };
}

export const formatNames = (game) => gameEntry(game).formats.map(f => f.name);
export const defaultFormat = (game) => formatNames(game)[0] || 'Standard';
export const supportsAnyPrinting = (game) => !!gameEntry(game).sameCard;
export const defaultAnyPrinting = (game) => supportsAnyPrinting(game) && !!gameEntry(game).anyPrinting;

// What a new deck's target size starts at: the whole list where the size rule
// counts only part of it (targetSize), else the format's own size, else 60.
export function defaultTargetSize(game, format) {
  const { size } = rulesFor(game, format);
  return gameEntry(game).targetSize || size.exact || size.min || 60;
}

// Basic lands and basic Energy — exempt from the copy limit in every format.
export function isBasicEnergyOrLand(card, game) {
  const entry = gameEntry(game || (card && card.game));
  return !!(card && entry.unlimited && entry.unlimited(card));
}

// Whether a card in a deck's list is outside the deck itself (the game's
// `outsideDeck`: Magic's tokens and emblems).
export function isOutsideDeck(card, game) {
  const entry = gameEntry(game || (card && card.game));
  return !!(card && entry.outsideDeck && entry.outsideDeck(card));
}

// Whether a card in a deck's list lies beside the deck itself (the game's
// `sizeExcludes`: Gundam's resource deck, a Marvel Champions hero).
export function isBesideDeck(card, game) {
  const entry = gameEntry(game || (card && card.game));
  return !!(card && entry.sizeExcludes && entry.sizeExcludes(card));
}

// Whether a deck card is in the deck's sideboard (deck_cards.board) rather than
// the deck itself. A card from a server older than sideboards has no board: main.
export const isSideboard = (card) => !!card && card.board === 'side';

// The sideboard a deck's format allows, read from the game's registry entry
// (shared/games.json deck.sideboard). Handed in rather than imported, as every
// table this module reads from elsewhere is: the backend import()s this file, and
// bare Node cannot import JSON without an import attribute. `format` is the rules'
// own format name (rulesFor(...).format). The answer:
//   null                     no sideboard Bindarr knows of: none is offered, and
//                            a list that has one anyway is not judged on it
//   { max: n }               up to n cards; 0 for a format that uses none
//   { max: null }            a sideboard of any size
//   { companionOnly: true }  only a companion may wait outside the deck
// A format the registry names takes its own entry (null there is "none known"),
// any other the game's.
export function sideboardRule(spec, format) {
  if (!spec) return null;
  const formats = spec.formats || {};
  const rule = Object.prototype.hasOwnProperty.call(formats, format) ? formats[format] : spec;
  if (!rule) return null;
  return { max: Number.isInteger(rule.max) ? rule.max : null, companionOnly: !!rule.companionOnly };
}

// Whether a deck under `rule` keeps a sideboard at all, so the deck builder
// offers one.
export const offersSideboard = (rule) => !!rule && rule.max !== 0;

// How many copies of this card (by name, across printings) a deck under `rules`
// may hold. Infinity for the exempt.
export function copyLimit(card, rules) {
  const entry = gameEntry(rules.game);
  if (isBasicEnergyOrLand(card, rules.game) || isOutsideDeck(card, rules.game)) return Infinity;
  if (entry.cardLimit) return entry.cardLimit(card);
  const printed = entry.printedLimit ? entry.printedLimit(card) : null;
  return printed != null ? printed : rules.copies;
}

// What counts as one card for the copy limit: by default its name, folded.
export const copyKey = (card, game) => {
  const entry = gameEntry(game || (card && card.game));
  return entry.copyKey ? entry.copyKey(card) : foldName(card && card.name);
};

// Does `copy` fill a deck slot listing `card`? The same printing always does; another
// printing only for a deck that accepts any, in a game that defines what that means.
export function sameCard(card, copy, game, anyPrinting) {
  if (!card || !copy) return false;
  const cardId = card.card_id || card.id;
  const copyId = copy.card_id || copy.id;
  if (cardId && cardId === copyId) return true;
  const entry = gameEntry(game);
  return !!(anyPrinting && entry.sameCard && entry.sameCard(card, copy));
}

// --- Commander -------------------------------------------------------------

const COLOR_CODES = { W: 'W', U: 'U', B: 'B', R: 'R', G: 'G', WHITE: 'W', BLUE: 'U', BLACK: 'B', RED: 'R', GREEN: 'G' };
const WUBRG = ['W', 'U', 'B', 'R', 'G'];

// A card's colour identity as letters. Scryfall rows store colour names (White,
// Blue); letters are accepted too, and anything else (Colorless) adds nothing.
export function colorIdentity(card) {
  const out = new Set();
  for (const c of parseList(card && card.color_identity)) {
    const code = COLOR_CODES[String(c).trim().toUpperCase()];
    if (code) out.add(code);
  }
  return out;
}
const inWubrg = (set) => WUBRG.filter(c => set.has(c));

// The keyword lines of a card's text, reminder text stripped.
const keywordLines = (card) => String((card && card.oracle_text) || '')
  .split('\n')
  .map(line => line.replace(/\([^)]*\)/g, '').trim())
  .filter(Boolean);

// The abilities that let a deck have a second commander (rule 702.124), read from
// the card's own text so a new variant of one does not need a release to be seen.
export function pairingAbilities(card) {
  const out = {};
  for (const line of keywordLines(card)) {
    let m;
    if ((m = /^partner with (.+)$/i.exec(line))) { out.partnerWith = m[1].trim(); continue; }
    if ((m = /^partner\s*[—–-]\s*(.+)$/i.exec(line))) { out.partnerGroup = m[1].trim().toLowerCase(); continue; }
    const keywords = line.split(',').map(k => k.trim().toLowerCase());
    if (keywords.includes('partner')) out.partner = true;
    if (keywords.includes('friends forever')) out.friendsForever = true;
    if (keywords.includes('choose a background')) out.chooseBackground = true;
    if (keywords.includes("doctor's companion")) out.doctorsCompanion = true;
  }
  const words = typeWords(card);
  out.background = words.includes('Background');
  out.doctor = words.includes('Time') && words.includes('Lord') && words.includes('Doctor');
  return out;
}

// A companion ("Companion — Each permanent card in your starting deck has mana value
// 2 or less."): the one card a Commander deck may keep outside it. Read from the
// card's own text, so a companion printed next year needs no edit here.
export const isCompanion = (card) => keywordLines(card).some(line => /^companion\s*[—–-]/i.test(line));

// May these two lead one deck together? Only judged from text the cache actually
// holds — see deckWarnings.
export function isLegalPair(a, b) {
  const pa = pairingAbilities(a);
  const pb = pairingAbilities(b);
  // "Partner with" names one card, and pairs with nothing else even though it says
  // Partner — so it is decided before the general rule could wave it through.
  if (pa.partnerWith || pb.partnerWith) {
    return (!!pa.partnerWith && foldName(pa.partnerWith) === foldName(b.name))
      || (!!pb.partnerWith && foldName(pb.partnerWith) === foldName(a.name));
  }
  if (pa.partner && pb.partner) return true;
  if (pa.partnerGroup && pa.partnerGroup === pb.partnerGroup) return true;
  if (pa.friendsForever && pb.friendsForever) return true;
  if ((pa.chooseBackground && pb.background) || (pb.chooseBackground && pa.background)) return true;
  if ((pa.doctorsCompanion && pb.doctor) || (pb.doctorsCompanion && pa.doctor)) return true;
  return false;
}

// Can this card lead a deck under `rules`? true, false, or null when the row is too
// thin to say — no type line, or a legendary noncreature whose text was never read.
export function canBeCommander(card, rules) {
  const words = typeWords(card);
  if (!words.length) return null;
  const legendary = words.includes('Legendary');
  if (legendary && words.includes('Creature')) return true;
  if (legendary && rules && rules.commander && rules.commander.planeswalkers && words.includes('Planeswalker')) return true;
  // A Background leads as the second half of a "Choose a Background" pair, which
  // the pairing check judges.
  if (words.includes('Background')) return true;
  if (/\bcan be your commander\b/i.test(String(card.oracle_text || ''))) return true;
  // Every commander is legendary, so that much is known without the text.
  if (!legendary) return false;
  return card.oracle_text ? false : null;
}

// Everything wrong with a deck under its format, as warnings: an unfinished deck is
// the normal state of one being built, so nothing here refuses a write. Each is
// { code, ...details } for the deck builder to put into words.
//
// `cards` are the deck's rows, its sideboard's among them (`board`), and `sideboard`
// is what the format allows of one (sideboardRule). The sideboard never counts
// toward the deck's size; a card's copies are counted in the deck and its sideboard
// together, as every game with a sideboard counts them (Magic's rule 100.4a); and
// in a Commander deck a companion waiting outside it still keeps to the commander's
// colours.
export function deckWarnings({ game, format, cards, sideboard = null }) {
  const rules = rulesFor(game, format);
  // Tokens and the like ride in the list but are no part of the deck.
  const inList = (cards || []).filter(c => c && Number(c.quantity) > 0 && !isOutsideDeck(c, game));
  const list = inList.filter(c => !isSideboard(c));
  const side = inList.filter(isSideboard);
  const { warnings: own, moreWarnings: more } = gameEntry(game);
  const warnings = own ? own(list, side) : formatWarnings(rules, game, list, side);
  return [...warnings, ...(more ? more(list, side) : []), ...sideboardWarnings(sideboard, side)];
}

// What a sideboard breaks of `rule` (sideboardRule). A format with no rule says
// nothing about a sideboard it does not know.
function sideboardWarnings(rule, side) {
  if (!rule) return [];
  const warnings = [];
  const count = side.reduce((n, c) => n + Number(c.quantity), 0);
  if (rule.max != null && count > rule.max) {
    warnings.push({ code: 'sideboard_size', max: rule.max, count, ...(rule.companionOnly ? { companionOnly: true } : {}) });
  }
  if (rule.companionOnly) {
    // Judged only where the cache holds the card's text, as a commander's pairing is.
    const names = side.filter(c => c.oracle_text && !isCompanion(c)).map(c => c.name);
    if (names.length) warnings.push({ code: 'sideboard_not_companion', names });
  }
  return warnings;
}

// The generic rules: size, copies per card, and a command zone where the format
// has one.
function formatWarnings(rules, game, list, side) {
  const warnings = [];

  const excluded = gameEntry(game).sizeExcludes;
  const total = list.reduce((sum, c) => sum + (excluded && excluded(c) ? 0 : Number(c.quantity)), 0);
  const { exact, min, max } = rules.size;
  if (exact != null) {
    if (total !== exact) warnings.push({ code: 'size_exact', expected: exact, actual: total });
  } else {
    if (min != null && total < min) warnings.push({ code: 'size_min', min, actual: total });
    if (max != null && total > max) warnings.push({ code: 'size_max', max, actual: total });
  }

  // Copies are counted per card as the game defines one, across every printing of
  // it and both boards: by name (copyKey's default), by name less TCGplayer's
  // printing suffix for the TCGplayer-catalogue games, by card number for Gundam.
  // The same key the server enforces additions with
  // (utils/deckRules.validateDeckAddition), so a warning never disagrees with what
  // an add was allowed to do.
  const byCard = new Map();
  for (const c of [...list, ...side]) {
    const key = copyKey(c, game);
    const seen = byCard.get(key);
    if (seen) seen.count += Number(c.quantity);
    else byCard.set(key, { card: c, count: Number(c.quantity) });
  }
  for (const { card, count } of byCard.values()) {
    const limit = copyLimit(card, rules);
    if (count > limit) warnings.push({ code: 'copy_limit', name: card.name, count, limit });
  }

  if (!rules.commander) return warnings;

  const commanders = list.filter(c => c.is_commander);
  if (!commanders.length) {
    warnings.push({ code: 'commander_missing' });
    return warnings;
  }
  if (commanders.length > rules.commander.max) {
    warnings.push({ code: 'commander_too_many', count: commanders.length, max: rules.commander.max });
  }
  for (const c of commanders) {
    // A Background only ever leads beside a commander that chooses one.
    const lonelyBackground = commanders.length === 1 && pairingAbilities(c).background && !typeWords(c).includes('Creature');
    if (canBeCommander(c, rules) === false || lonelyBackground) {
      warnings.push({ code: 'commander_not_legal', name: c.name });
    }
  }
  if (commanders.length === 2) {
    const [a, b] = commanders;
    // Pairing is read from the text, so a row without any cannot be judged — saying
    // nothing beats calling a legal partner pair illegal.
    if (a.oracle_text && b.oracle_text && !isLegalPair(a, b)) {
      warnings.push({ code: 'commander_pair', names: [a.name, b.name] });
    }
  }

  const identity = new Set();
  for (const c of commanders) for (const color of colorIdentity(c)) identity.add(color);
  const outside = [];
  for (const c of [...list, ...side]) {
    if (c.is_commander) continue;
    const off = inWubrg(colorIdentity(c)).filter(color => !identity.has(color));
    if (off.length) outside.push({ name: c.name, colors: off });
  }
  if (outside.length) warnings.push({ code: 'color_identity', identity: inWubrg(identity), cards: outside });

  return warnings;
}
