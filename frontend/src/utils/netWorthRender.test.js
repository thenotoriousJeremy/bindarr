// Home's words about what the cards are worth, drawn from the timeline its chart draws,
// and its page of numbers from what /api/stats sends, through the harness
// renderSmoke.test.js uses.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

const noop = () => {};
const words = (html) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const points = [{ at: '2026-11-22T12:00:00.000Z', value: 100 }, { at: '2026-12-22T12:00:00.000Z', value: 350000 }];
const moved = async (price, recordedSince) => {
  const { default: Moved } = await renderer.load('/src/components/home/Moved.jsx');
  return renderer.render(Moved, { timeline: { points, change: { price, added: 9, addedCopies: 1 }, recordedSince }, period: '30d', currency: 'USD' });
};

test('what prices did is said in words, without the cards bought meanwhile', async () => {
  const down = await moved(-12.5, '2026-10-01T00:00:00.000Z');
  assert.equal(words(down), '−$12.50 in 30 days');
  assert.match(down, /home-down/);
  assert.match(words(await moved(0, '2026-10-01T00:00:00.000Z')), /^No change in 30 days$/);
});

test('recording that began inside the period says since when, and none that it begins now', async (t) => {
  // A date says its year once that year is over.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-25T12:00:00Z') });
  assert.match(words(await moved(5, '2026-12-19T12:00:00.000Z')), /^\+\$5\.00 since (19 Dec|Dec 19)$/);
  assert.equal(words(await moved(0, null)), 'Price history starts today');
});

const summary = {
  totalCards: 10, totalValue: 500, valueCurrency: 'USD', valueByCurrency: { USD: 500 }, totalSpent: 200, setCount: 9,
  paid: { cards: 6, worth: 450, gain: 250 }, realized: { sold: 0 },
};
const numbers = async (change, rest = {}) => {
  const { default: HomeNumbers } = await renderer.load('/src/components/home/HomeNumbers.jsx');
  const sets = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, name: `Set ${i}`, value: 60 - i }));
  return renderer.render(HomeNumbers, {
    stats: { summary: { ...summary, ...change }, sets, types: [{ name: 'Fire', value: 2 }, { name: 'Trainer', value: 7 }], rarities: [{ name: 'Unknown', value: 1 }, { name: 'Rare', value: 9 }], ...rest },
    game: 'pokemon', timeline: null, periods: null, chart: null, nav: { showCards: noop },
  });
};

test('the gain is of the copies with a price paid, and the others are counted', async () => {
  const said = words(await numbers());
  assert.match(said, /Paid \$200\.00 for 6 cards Gain \+\$250\.00 now \$450\.00/);
  assert.match(said, /4 cards have no price paid/);
  assert.doesNotMatch(said, /Profit from sales/, 'nothing was sold');
  assert.doesNotMatch(words(await numbers({ paid: { cards: 10, worth: 500, gain: -5 } })), /no price paid/);
});

test('what was sold is a tile of its own, and a gain that needs a rate says so', async () => {
  const sold = words(await numbers({ realized: { sold: 3, proceeds: 52, cost: 22, gain: 30, unknownCost: 1 } }));
  assert.match(sold, /Profit from sales \+\$30\.00 3 cards sold for \$52\.00 · 1 with no price paid counts in full/);
  const loss = await numbers({ realized: { sold: 1, proceeds: 1, cost: 5, gain: -4, unknownCost: 0 } });
  assert.match(loss, /home-down[^>]*>−\$4\.00/);
  const noRate = words(await numbers({ paid: { cards: 6, worth: null, gain: null }, realized: { sold: 2, proceeds: null, gain: null, unknownCost: 0 } }));
  assert.equal(noRate.match(/No exchange rate yet/g).length, 2);
});

test('the bars are the largest first, with the rest as one, and open their cards', async () => {
  const html = await numbers();
  const said = words(html);
  assert.match(said, /Set 5 \$55\.00 3 other sets \$155\.00/, 'the total less the six shown');
  assert.match(said, /Trainers and energy 7 Fire 2/);
  assert.equal((html.match(/<li><button/g) || []).length, 6 + 2 + 1, 'not the other sets, nor cards of no known rarity');
});

test('a headline figure says how long it is, so it can shrink to its tile', async () => {
  assert.match(await numbers({ totalValue: 9999999.99 }), /style="--chars:13">\$9,999,999\.99</);
});
