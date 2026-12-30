// How a game starts, for "Draw a hand": the cards drawn from the shuffled deck, and what is
// set aside from it. The numbers are from each game's own rules, as of December 2026.
//
// A deck is one list here, so `beside` says which of its cards lie next to the deck that is
// shuffled: a leader, a hero's equipment, the Extra Deck.
//
// A game without an entry has no "Draw a hand". Riftbound is one: a champion of the player's
// choice starts beside the deck, and the list doesn't say which.
import { factsOf, isBesideDeck, isOutsideDeck, isSideboard, rulesFor } from './deckRules.js';

const isA = (words) => (card) => words.test(card.supertype || '');

// The first number these cards have under a name. A few of TCGplayer's are wrong, like an
// intellect of 40, so only one that can be true counts.
const printed = (cards, name) => cards.map(card => parseInt(factsOf(card)[name], 10)).find(n => n > 0 && n < 10);

// What may start in a Flesh and Blood deck. An Evo is an action and equipment at once.
const isFabHero = isA(/\bhero\b/i);
const isFabDeckCard = isA(/\b(action|reaction|block|instant|mentor|resource)\b/i);
const isFabArenaCard = isA(/\b(weapon|equipment|companion|token|event|macro)\b/i);

const OPENINGS = {
  pokemon: { hand: 7, aside: { kind: 'prizes', count: 6 } },
  // The only game where a mulligan costs a card. In the others it's a new hand of the same size.
  mtg: { hand: 7, smaller: true },
  lorcana: { hand: 7 },
  yugioh: { hand: 5, beside: isA(/\b(fusion|synchro|xyz|link|token|skill)\b/i) },
  onepiece: { hand: 5, aside: { kind: 'life', count: (cards) => printed(cards, 'Life') }, beside: isA(/\bleader\b/i) },
  digimon: { hand: 5, aside: { kind: 'security', count: 5 }, beside: isA(/\begg\b/i) },
  // Most heroes have an intellect of 4, and most alter-egos a hand of 6.
  fab: { hand: (cards) => printed(cards.filter(isFabHero), 'Intellect') || 4, beside: (card) => isFabHero(card) || (isFabArenaCard(card) && !isFabDeckCard(card)) },
  swu: { hand: 6, beside: isA(/\b(leader|base|token)\b/i) },
  gundam: { hand: 5, aside: { kind: 'shields', count: 6 }, beside: isA(/^ex\b/i) },
  champions: { hand: (cards) => printed(cards, 'hand_size') || 6 },
  // Six to start, and one mulligan to a fresh six.
  cyberpunk: { hand: 6 },
};

export const hasOpening = (game) => !!OPENINGS[game];

// How this deck starts: the cards that are shuffled (`deck`), how many of them are the hand,
// how many more are set aside and as what, and whether a mulligan makes the hand smaller.
export function openingOf({ game, format, cards }) {
  const { hand, aside, beside, smaller = false } = OPENINGS[game];
  const { commander } = rulesFor(game, format);
  const main = cards.filter(card => !isOutsideDeck(card, game) && !isSideboard(card));
  const count = (n) => (typeof n === 'function' ? n(main) : n) || 0;
  return {
    deck: main.filter(card => !isBesideDeck(card, game) && !beside?.(card) && !(commander && card.is_commander)),
    hand: count(hand),
    aside: { kind: aside?.kind, count: count(aside?.count) },
    smaller,
  };
}
