import { readRarity } from '../../../shared/cardSort.mjs';

// Confetti for a rare or valuable card. Fetched on first use: most adds never need it.
const special = (card, words, price) => {
  const { words: rarity } = readRarity(card.rarity);
  return words.some(word => rarity.includes(word)) || card.price_trend > price;
};
const shower = (options) => {
  import('canvas-confetti')
    .then(({ default: confetti }) => confetti({ disableForReducedMotion: true, ...options }))
    .catch(() => { /* decoration only */ });
};

export function celebrate(card) {
  if (special(card, ['holo', 'secret', 'ultra'], 10)) shower({ particleCount: 150, spread: 80, origin: { y: 0.6 } });
}

// While scanning, card after card: less of it, and for fewer.
export function celebrateScan(card) {
  if (special(card, ['secret', 'ultra'], 15)) shower({ particleCount: 50, spread: 40, origin: { y: 0.8 } });
}
