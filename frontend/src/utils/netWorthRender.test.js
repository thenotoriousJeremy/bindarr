// What stands under Net Worth, drawn from the timeline the chart draws, through
// the harness renderSmoke.test.js uses.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

const points = [{ at: '2026-11-22T12:00:00.000Z', value: 100 }, { at: '2026-12-22T12:00:00.000Z', value: 350000 }];
const draw = async (change, recordedSince) => {
  const { NetWorthChange } = await renderer.load('/src/components/Dashboard.jsx');
  // React marks where two strings meet; the reader doesn't see it.
  return renderer.render(NetWorthChange, { timeline: { points, change, recordedSince }, currency: 'USD' }).replace(/<!-- -->/g, '');
};

test('the price movement is the headline, and added cards are a line of their own', async () => {
  const html = await draw({ price: -12.5, percent: -1.2, added: 349912.5, addedCopies: 3 }, '2026-10-01T00:00:00.000Z');
  assert.match(html, /metric-footer negative/);
  assert.match(html, /−\$12\.50 \(-1\.2%\)/);
  assert.match(html, /\+\$349,912\.50 in cards added/);
  assert.doesNotMatch(html, /since/);
});

test('recording that began inside the range says since when', async () => {
  const html = await draw({ price: 5, percent: 5, added: 0, addedCopies: 0 }, '2026-12-19T12:00:00.000Z');
  assert.match(html, /\+\$5\.00 \(\+5%\) since (19 Dec|Dec 19)/);
  assert.doesNotMatch(html, /cards added/);
});

test('with no history it says that prices are recorded from now on', async () => {
  const html = await draw({ price: 0, percent: 0, added: 0, addedCopies: 0 }, null);
  assert.match(html, /Bindarr records prices from now on\./);
});

test('a headline figure says how long it is, so it can shrink to its card', async () => {
  const { RealizedGainCard } = await renderer.load('/src/components/Dashboard.jsx');
  const html = renderer.render(RealizedGainCard, { realized: { sold: 1, proceeds: 9999999.99, cost: 0, gain: 9999999.99, unknownCost: 0 } });
  assert.match(html, /class="metric-value" style="--chars:14;[^"]*">\+\$9,999,999\.99</);
});
