// Every chart carries its figures in words for a screen reader and can be
// focused, through the harness renderSmoke.test.js uses. (A first paint has no
// size, so nothing is drawn: the words are what is there.)
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

const draw = async (file, name, props) => {
  const mod = await renderer.load(`/src/components/charts/${file}.jsx`);
  return renderer.render(name === 'default' ? mod.default : mod[name], props);
};

const focusable = (html) => assert.match(html, /tabindex="0"/);

test('the value line says where it starts, ends and ranges', async () => {
  const html = await draw('DashboardCharts', 'ValueTimeline', {
    data: [{ date: '1 Dec', value: 1000000 }, { date: '2 Dec', value: 999 }], symbol: '$',
  });
  focusable(html);
  assert.match(html, /from \$1,000,000\.00 on 1 Dec to \$999\.00 on 2 Dec, between \$999\.00 and \$1,000,000\.00/);
});

test('bars and donuts list every value', async () => {
  const sets = await draw('DashboardCharts', 'SetValueBars', { data: [{ name: 'Base', value: 1700 }], symbol: '€' });
  focusable(sets);
  assert.match(sets, /Base: €1,700\.00/);
  const shared = await draw('SharedCharts', 'SharedSetBars', { data: [{ name: 'Fossil', value: 5 }] });
  assert.match(shared, /Fossil: \$5\.00/);
  const donut = await draw('DashboardCharts', 'DistributionDonut', { data: [{ name: 'Fire', value: 3, color: 'red' }], colorKey: 'color', innerRadius: 50, outerRadius: 80 });
  focusable(donut);
  assert.match(donut, /Fire: 3/);
  assert.match(donut, /class="chart-legend"/);
  assert.match(await draw('SharedCharts', 'SharedDonut', { data: [{ name: 'Rare', value: 2, fill: 'blue' }], colorKey: 'fill' }), /Rare: 2/);
  assert.match(await draw('DeckCharts', 'CostCurveBars', { data: [{ cost: '7+', count: 4 }] }), /7\+: 4/);
  assert.match(await draw('DeckCharts', 'TypeBars', { data: [{ name: 'Water', value: 9 }] }), /Water: 9/);
  assert.match(await draw('DeckCharts', 'SupertypeDonut', { data: [{ name: 'Trainer', value: 12 }], colors: ['red'] }), /Trainer: 12/);
});

test('the price chart is in words too', async () => {
  const html = await draw('PriceAreaChart', 'default', { data: [{ ts: Date.UTC(2026, 11, 1, 12), price: 2 }, { ts: Date.UTC(2026, 11, 2, 12), price: 3 }], currency: 'USD' });
  focusable(html);
  assert.match(html, /from \$2\.00 on .* to \$3\.00 on /);
});
