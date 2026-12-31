import test from 'node:test';
import assert from 'node:assert/strict';
import {
  entriesOf, isComplete, coveredNames, filterCards, purchaseList, valueParts,
  adjustOwned, addsFor, bulkAddBatches,
} from './setCompletion.js';

// Shaped like GET /api/set-completion cards.
const cards = [
  { id: 'a', name: 'Pineco', number: '001', owned: 2, price: 0.1, tcgplayer_product_id: 1,
    variants: [{ printing: 'Normal', owned: 1, price: 0.1 }, { printing: 'Reverse Holofoil', owned: 1, price: 0.3 }] },
  { id: 'b', name: 'Heracross', number: '002', owned: 1, price: 0.2, tcgplayer_product_id: 2,
    variants: [{ printing: 'Normal', owned: 1, price: 0.2 }, { printing: 'Reverse Holofoil', owned: 0, price: 0.5 }] },
  { id: 'c', name: 'Shroomish', number: '003', owned: 0, price: null, tcgplayer_product_id: null,
    variants: [{ printing: 'Normal', owned: 0, price: null }, { printing: 'Reverse Holofoil', owned: 0, price: null }] },
  { id: 'd', name: 'Youngster', number: '198', owned: 0, price: 0.4, tcgplayer_product_id: 4, variants: [] },
];

test('a card is one entry, or one per finish in the variant view', () => {
  assert.equal(entriesOf(cards[1]).length, 1);
  assert.equal(entriesOf(cards[1], true).length, 2);
  assert.equal(entriesOf(cards[3], true).length, 1, 'no finish data: the card itself');
  assert.equal(isComplete(cards[1]), true, 'one copy completes the card');
  assert.equal(isComplete(cards[1], true), false, 'but not its reverse holo');
});

test('owned and missing filters follow the view', () => {
  const ids = (list) => list.map(c => c.id);
  assert.deepEqual(ids(filterCards(cards, { show: 'all' })), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(filterCards(cards, { show: 'owned' })), ['a', 'b']);
  assert.deepEqual(ids(filterCards(cards, { show: 'missing' })), ['c', 'd']);
  assert.deepEqual(ids(filterCards(cards, { show: 'owned', variants: true })), ['a']);
  assert.deepEqual(ids(filterCards(cards, { show: 'missing', variants: true })), ['b', 'c', 'd']);
  assert.deepEqual(filterCards(undefined), []);
});

test('wishlisted is every card wanted, had or not', () => {
  const wanted = (card) => ['b', 'd'].includes(card.id);
  assert.deepEqual(filterCards(cards, { show: 'listed', wanted }).map(c => c.id), ['b', 'd']);
  assert.deepEqual(filterCards(cards, { show: 'listed', variants: true, wanted }).map(c => c.id), ['b', 'd']);
  assert.deepEqual(filterCards(undefined, { show: 'listed', wanted }), []);
});

test('not wishlisted leaves out what is had or wanted, and any version of it if asked', () => {
  const ids = (list) => list.map(c => c.id);
  const set = [...cards, { id: 'e', name: 'Youngster', number: '199', owned: 0 }, { id: 'f', name: 'Pineco', number: '200', owned: 0 }];
  const wanted = (card) => card.id === 'e';
  const of = (options) => ids(filterCards(set, { show: 'unlisted', wanted, ...options }));
  assert.deepEqual(of(), ['c', 'd', 'f']);
  assert.deepEqual(of({ variants: true }), ['b', 'c', 'd', 'f']);
  // The wishlisted 199 accounts for 198, the owned Pineco for its other number.
  assert.deepEqual(of({ covered: coveredNames(set, { wanted }) }), ['c']);
  // Names are read from the whole set, also when only some of its cards are asked for.
  assert.deepEqual(ids(filterCards(set.slice(3, 4), { show: 'unlisted', wanted, covered: coveredNames(set, { wanted }) })), []);
});

test('the purchase list is one line per card, quantity = finishes still to get', () => {
  assert.deepEqual(purchaseList(cards, { setCode: 'SV01' }), [
    { quantity: 1, name: 'Shroomish', setCode: 'SV01', number: '003', productId: null },
    { quantity: 1, name: 'Youngster', setCode: 'SV01', number: '198', productId: 4 },
  ]);
  assert.deepEqual(purchaseList(cards, { variants: true }).map(i => [i.name, i.quantity]),
    [['Heracross', 1], ['Shroomish', 2], ['Youngster', 1]]);
});

test('missing value parts never add currencies together', () => {
  assert.deepEqual(valueParts({ EUR: 4.1, USD: 12.3, GBP: 0 }), [['USD', 12.3], ['EUR', 4.1]]);
  assert.deepEqual(valueParts(null), []);
});

test('the counts on screen move before the server answers, never below zero', () => {
  const plus = adjustOwned(cards, 'b', 'Reverse Holofoil', 1);
  const b = plus.find(c => c.id === 'b');
  assert.equal(b.owned, 2);
  assert.deepEqual(b.variants.map(v => v.owned), [1, 1]);
  assert.equal(b.owned_printings['Reverse Holofoil'], 1);
  assert.equal(plus.find(c => c.id === 'a'), cards[0], 'the other cards are left as they were');
  assert.equal(cards[1].variants[1].owned, 0, 'the answer itself is not changed');

  const anyFinish = adjustOwned(cards, 'a', null, -1).find(c => c.id === 'a');
  assert.equal(anyFinish.owned, 1);
  assert.deepEqual(anyFinish.variants, cards[0].variants, 'which finish went is the server\'s to say');
  assert.equal(adjustOwned(cards, 'c', 'Normal', -1).find(c => c.id === 'c').owned, 0);
});

test('the bar adds one copy each: the selection, or whatever is missing', () => {
  const pairs = (adds) => adds.map(a => `${a.card_id}:${a.printing}`);
  assert.deepEqual(pairs(addsFor(cards, { mode: 'missing', game: 'pokemon' })), ['c:Normal', 'd:Normal']);
  assert.deepEqual(pairs(addsFor(cards, { mode: 'missing', variants: true, game: 'pokemon' })),
    ['b:Reverse Holofoil', 'c:Normal', 'c:Reverse Holofoil', 'd:Normal'], 'each missing printing; no finish data: the card');
  const selected = new Set(['a', 'b']);
  assert.deepEqual(pairs(addsFor(cards, { mode: 'selected', selected, game: 'pokemon' })), ['a:Normal', 'b:Normal']);
  assert.deepEqual(pairs(addsFor(cards, { mode: 'selected', selected, variants: true, game: 'pokemon' })),
    ['a:Normal', 'b:Reverse Holofoil'], 'in the variant view, the first printing still missing');
  assert.deepEqual(addsFor(cards, { mode: 'selected', game: 'pokemon' }), []);
});

test('bulk adds go one finish per request, at most 250 cards each', () => {
  const adds = [
    { card_id: 'a', printing: 'Normal' },
    { card_id: 'b', printing: 'Reverse Holofoil' },
    { card_id: 'c', printing: 'Normal' },
  ];
  assert.deepEqual(bulkAddBatches(adds), [
    { printing: 'Normal', card_ids: ['a', 'c'] },
    { printing: 'Reverse Holofoil', card_ids: ['b'] },
  ]);
  const many = Array.from({ length: 501 }, (_, i) => ({ card_id: `x${i}`, printing: 'Normal' }));
  assert.deepEqual(bulkAddBatches(many).map(b => b.card_ids.length), [250, 250, 1]);
  assert.deepEqual(bulkAddBatches([]), []);
});
