import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_COPIES, finishesOf, guessPrinting, usualFinish, initialFinishCounts, setFinishCount, stepFinishCount,
  finishAdds, copiesIn, leadFinish, finishPrice, mergeAddResults, finishSummary,
} from './addFlow.js';

test('a card starts on the finish its rarity suggests, and only one its game has', () => {
  assert.equal(guessPrinting({ rarity: 'Rare Holo' }, 'pokemon'), 'Holofoil');
  assert.equal(guessPrinting({ rarity: 'Ultra Rare' }, 'pokemon'), 'Holofoil');
  assert.equal(guessPrinting({ rarity: 'Double rare' }, 'pokemon'), 'Holofoil', 'every ex is one');
  assert.equal(guessPrinting({ rarity: 'Special illustration rare' }, 'pokemon'), 'Holofoil');
  assert.equal(guessPrinting({ rarity: 'Rare' }, 'pokemon'), 'Normal');
  assert.equal(guessPrinting({ rarity: 'Common' }, 'pokemon'), 'Normal');
  assert.equal(guessPrinting({ rarity: 'mythic' }, 'mtg'), 'Normal');
  assert.equal(guessPrinting({ rarity: 'Secret Rare' }, 'mtg'), 'Holofoil', "Magic's foil");
  assert.equal(guessPrinting({ rarity: 'SEC' }, 'onepiece'), 'Holofoil', "One Piece's code for a Secret Rare");
  assert.equal(guessPrinting({ rarity: 'Ultra Rare' }, 'yugioh'), 'Normal', 'Yu-Gi-Oh! prints by edition: no Holofoil to start on');
  assert.equal(guessPrinting(null, 'pokemon'), 'Normal');
  assert.deepEqual(finishesOf('yugioh'), ['Normal', '1st Edition']);
});

test('the usual finish is the one the rarity speaks for, unless the card does not come in it', () => {
  const variants = (...printings) => printings.map(printing => ({ printing, owned: 0 }));
  assert.equal(usualFinish({ variants: variants('Normal', 'Reverse Holofoil') }, 'pokemon'), 'Normal');
  assert.equal(usualFinish({ rarity: 'Rare', variants: variants('Holofoil', 'Reverse Holofoil') }, 'pokemon'), 'Holofoil', 'a holo rare has no Normal copy');
  assert.equal(usualFinish({ variants: [] }, 'mtg'), 'Normal', "nothing known: the game's first");
  assert.equal(usualFinish({ rarity: 'Double rare', variants: [] }, 'pokemon'), 'Holofoil', 'an ex, without price data');
  assert.equal(usualFinish(null, 'pokemon'), 'Normal');
  // The prices on the card itself, where its set's are not at hand: a scan, a search.
  assert.equal(usualFinish({ rarity: 'Rare', price_holofoil: 0.21 }, 'pokemon'), 'Holofoil');
  assert.equal(usualFinish({ rarity: 'Rare', price_normal: 0.1, price_holofoil: 0.4 }, 'pokemon'), 'Normal');
  assert.equal(usualFinish({ rarity: 'Rare Holo', price_normal: 0.1 }, 'pokemon'), 'Normal');
  assert.equal(usualFinish({ rarity: 'mythic', price_holofoil: 12 }, 'mtg'), 'Holofoil', 'sold in foil only');
  assert.equal(usualFinish({ rarity: 'rare', price_currency: 'EUR', price_holofoil: 9 }, 'mtg'), 'Holofoil', 'Magic has both prices in euros too');
  assert.equal(usualFinish({ rarity: 'Special illustration rare', price_currency: 'EUR', price_normal: 38.67, price_holofoil: 0 }, 'pokemon'), 'Holofoil', "Cardmarket's one price is no plain card");
  assert.equal(usualFinish({ rarity: 'Rare', price_currency: 'USD', price_normal: 0.3 }, 'pokemon'), 'Normal');
  assert.equal(usualFinish({ rarity: 'Common', price_reverse_holofoil: 0.2 }, 'pokemon'), 'Normal', 'there is no reverse holo without the plain card');
});

test('the counts start at one copy of the guess', () => {
  assert.deepEqual(initialFinishCounts('pokemon', 'Reverse Holofoil'), { 'Reverse Holofoil': 1 });
  assert.deepEqual(initialFinishCounts('mtg', 'Reverse Holofoil'), { Normal: 1 }, 'not a Magic finish');
});

test('steps and typed counts stay between 0 and the most one add may make', () => {
  let counts = { Normal: 1 };
  counts = stepFinishCount(counts, 'Reverse Holofoil', 1);
  counts = stepFinishCount(counts, 'Reverse Holofoil', 1);
  counts = stepFinishCount(counts, 'Normal', -1);
  counts = stepFinishCount(counts, 'Normal', -1);
  assert.deepEqual(counts, { Normal: 0, 'Reverse Holofoil': 2 });
  assert.deepEqual(setFinishCount(counts, 'Holofoil', '12'), { Normal: 0, 'Reverse Holofoil': 2, Holofoil: 12 });
  assert.equal(setFinishCount(counts, 'Holofoil', '').Holofoil, 0, 'a cleared field is 0');
  assert.equal(setFinishCount(counts, 'Holofoil', 'abc').Holofoil, 0);
  assert.equal(setFinishCount(counts, 'Holofoil', -4).Holofoil, 0);
  assert.equal(setFinishCount(counts, 'Holofoil', '2.7').Holofoil, 2);
  assert.equal(setFinishCount(counts, 'Holofoil', 1e9).Holofoil, MAX_COPIES);
});

test('what to add follows the game: its finishes, in its order, counts above 0', () => {
  const counts = { 'Reverse Holofoil': 1, Normal: 2, Holofoil: 0, Etched: 3 };
  assert.deepEqual(finishAdds(counts, 'pokemon'), [
    { printing: 'Normal', quantity: 2 },
    { printing: 'Reverse Holofoil', quantity: 1 },
  ], 'Etched is no Pokémon finish and is never sent');
  assert.deepEqual(finishAdds(counts, 'mtg'), [{ printing: 'Normal', quantity: 2 }, { printing: 'Etched', quantity: 3 }]);
  assert.deepEqual(finishAdds({}, 'mtg'), []);
  assert.equal(copiesIn(counts), 6);
  assert.equal(copiesIn(null), 0);
  assert.equal(leadFinish(counts, 'pokemon', 'Holofoil'), 'Normal');
  assert.equal(leadFinish({ Normal: 0 }, 'pokemon', 'Holofoil'), 'Holofoil', 'nothing being added: the fallback');
});

test("a finish's price is its own, never another finish's", () => {
  const card = { price_trend: 5, price_normal: 0.2, price_reverse_holofoil: 1.5, price_holofoil: 0 };
  assert.equal(finishPrice(card, 'Normal'), 0.2);
  assert.equal(finishPrice(card, 'Reverse Holofoil'), 1.5);
  assert.equal(finishPrice(card, 'Holofoil'), null, 'unpriced is not 0, and not price_trend');
  assert.equal(finishPrice(card, 'Promo'), null);
  assert.equal(finishPrice(null, 'Normal'), null);
});

test("one add's answers read as one", () => {
  const merged = mergeAddResults([
    { id: 3, ids: [2, 3], placement: null, unplaced: 0, container_full: false },
    { id: 7, ids: [7], placement: { label: 'Binder · Page 2' }, unplaced: 1, container_full: true },
    { id: 9 },
    null,
  ]);
  assert.deepEqual(merged, { ids: [2, 3, 7, 9], placement: { label: 'Binder · Page 2' }, unplaced: 1, container_full: true });
  assert.deepEqual(mergeAddResults([]), { ids: [], placement: null, unplaced: 0, container_full: false });
});

test('the toast names each finish with its count', () => {
  const label = (p) => ({ Normal: 'Normal', 'Reverse Holofoil': 'Reverse Holo' })[p];
  assert.equal(finishSummary([{ printing: 'Normal', quantity: 2 }, { printing: 'Reverse Holofoil', quantity: 1 }], label), '2× Normal, 1× Reverse Holo');
  assert.equal(finishSummary([], label), '');
});
