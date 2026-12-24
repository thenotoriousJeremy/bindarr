// The selection bar and the view toggle the Collection, Add Cards search,
// Browse and Sealed screens share (components/SelectionBar.jsx, ViewToggle.jsx),
// rendered with react-dom/server through Vite's SSR loader, the way
// renderSmoke.test.js renders the views.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

const noop = () => {};
let vite;
let React;
let renderToString;
const h = (...args) => React.createElement(...args);

let renderer;
before(async () => {
  renderer = await startRenderer();
  ({ vite, React, renderToString } = renderer);
});

after(async () => { await renderer?.close(); });

test('picking cards says how many of how many, and offers all of them and Done', async () => {
  const { SelectHead } = await vite.ssrLoadModule('/src/components/SelectionBar.jsx');
  const draw = (props) => renderToString(h(SelectHead, { count: 3, total: 12, onAll: noop, onDone: noop, ...props }, h('i', null, 'Select missing')));
  assert.match(draw(), /<h2>Select cards<\/h2>.*3\/12 selected.*Select missing.*Select all 12<.*Done</);
  assert.match(draw({ of: 1284 }), /3\/1,284 selected.*Select all 12</, 'narrowed down, all is what is on the page');
  assert.match(draw({ count: 0, small: true, onDone: null }), /<p role="status">Tap cards to select them<\/p>.*All 12</);
});

test('the bar names what is picked and what can be done with it', async () => {
  const { default: SelectionBar } = await vite.ssrLoadModule('/src/components/SelectionBar.jsx');
  const Icon = (props) => h('svg', props);
  const actions = [
    { key: 'put', label: 'Move to…', Icon, main: true, groups: [{ items: [] }] },
    false,
    { key: 'sell', label: 'Sell', Icon, onSelect: noop },
    { key: 'pack', label: 'From a pack', Icon, rare: true, onSelect: noop },
  ];
  const html = renderToString(h(SelectionBar, { about: '3 cards · $9.00', actions, onClear: noop }));
  assert.match(html, /role="toolbar" aria-label="Selected cards"><b role="status">3 cards · \$9\.00/);
  assert.match(html, /aria-haspopup="menu"[^>]*aria-label="Move to…"/);
  assert.match(html, />Sell<.*aria-label="More".*aria-label="Clear selection"/);
  assert.doesNotMatch(html, /From a pack/, 'under More');
});

test('one bar serves copies wherever they are picked', async () => {
  const { default: CopyBar } = await vite.ssrLoadModule('/src/components/cards/CopyBar.jsx');
  const rows = [1, 2, 3].map(entry_id => ({ entry_id, card_id: 'sv3-6', price_trend: 2, price_currency: 'USD', is_trade: entry_id < 3 ? 1 : 0 }));
  const draw = (...ids) => renderToString(h(CopyBar, { picks: { selectedIds: new Set(ids), clearSelection: noop, runBulk: noop }, rows, places: [], game: 'pokemon', showToast: noop, onChanged: noop }));
  assert.match(draw(2, 3), /2 cards · \$4\.00.*Move to….*Add to list.*Mark for trade.*Edit.*Sell.*Export.*Delete/);
  assert.match(draw(1, 2), /Not for trade/, 'both are already');
  assert.doesNotMatch(draw(), /toolbar/, 'nothing picked, no bar');
});

test('a card in pictures says what is not usual about it, in one label', async () => {
  const { CollectionTile } = await vite.ssrLoadModule('/src/components/cards/CopyTile.jsx');
  const en = (await vite.ssrLoadModule('/src/locales/en.json')).default;
  const say = (key, vars = {}) => String(en[key] ?? en[`${key}.${vars.count === 1 ? 'one' : 'other'}`]).replace(/\{(\w+)\}/g, (m, k) => vars[k]);
  const draw = (item, props) => renderToString(h(CollectionTile, {
    item: { entry_id: 1, card_id: 'a', name: 'Gengar', number: '94', set_name: '151', condition: 'Near Mint', printing: 'Normal', game: 'pokemon', quantity: 1, price_trend: 1, price_currency: 'USD', location_id: 4, ...item },
    selectedCount: 0, filing: true, onActivate: noop, onStep: noop, pressHandlers: () => ({}), t: say, ...props,
  }));
  assert.doesNotMatch(draw({}), /copy-tile-label|copy-tile-n/, 'one ordinary copy, put away');
  const label = (item, props) => /copy-tile-label">([^<]*)/.exec(draw(item, props))?.[1];
  assert.equal(label({ checked_out_qty: 1, is_trade: 1 }), 'Out in a deck');
  assert.equal(label({ grader: 'PSA', grade: 9, location_id: null }), 'PSA 9');
  assert.equal(label({ location_id: null, is_trade: 1 }), 'Unsorted');
  assert.equal(label({ location_id: null, is_trade: 1 }, { filing: false }), 'For trade');
  assert.match(draw({ condition: 'Lightly Played', printing: 'Reverse Holofoil', favorite: 1 }), /aria-label="Favorite".*#94 · [^·]+ · LP/);
  const stack = { quantity: 3, member_ids: [1, 2, 3], stack: { mixedPrinting: true, dominantPrinting: 'Reverse Holofoil', dominantPrice: 2, printings: { Normal: 1, 'Reverse Holofoil': 2 }, conditions: { 'Near Mint': 3 }, flags: {}, trade: 0, favorite: 0 } };
  assert.match(draw(stack, { selectMode: true, selectedCount: 2 }), /aria-pressed="mixed".*2\/3.*×3.*#94 · 2 [^,]+, 1 /);
});

test('the view toggle names each view, marks the current one and follows the theme', async () => {
  const { default: ViewToggle } = await vite.ssrLoadModule('/src/components/ViewToggle.jsx');
  const Icon = (props) => h('svg', props);
  const html = renderToString(h(ViewToggle, {
    value: 'list',
    onChange: noop,
    options: [{ value: 'gallery', label: 'Gallery View', icon: Icon }, { value: 'list', label: 'List Table View', icon: Icon }],
  }));
  assert.match(html, /aria-label="Gallery View"[^>]*aria-pressed="false"/);
  assert.match(html, /aria-label="List Table View"[^>]*aria-pressed="true"/);
  assert.match(html, /background:var\(--surface-2\)/);
  assert.doesNotMatch(html, /rgba\(0, ?0, ?0/, 'no fixed dark tint, which smudged the light theme');
});

// useApi reports `loading` only once its effect has started, so a view that
// read it would paint "nothing here yet" first.
test('the Sealed tab paints Loading, not its empty state, before its first answer', async () => {
  const { default: SealedPage } = await vite.ssrLoadModule('/src/components/sealed/SealedPage.jsx');
  const html = renderToString(h(SealedPage, { showToast: noop, active: true, statsTrigger: 0 }));
  assert.match(html, />Loading…</);
  assert.doesNotMatch(html, /No sealed products yet/);
});

test('the table prices one copy, and each cell and card can be reached by key', async () => {
  const { default: CollectionTable } = await vite.ssrLoadModule('/src/components/CollectionTable.jsx');
  const { DEFAULT_COLUMNS } = await vite.ssrLoadModule('/src/utils/collectionTable.js');
  const row = { entry_id: 7, card_id: 'a', game: 'pokemon', name: 'Mew ex', set_name: '151', number: '151', printing: 'Holofoil', condition: 'Near Mint', language: 'English', quantity: 1, purchase_price: 5, price_trend: 4.22, price_currency: 'USD' };
  const html = renderToString(h(CollectionTable, {
    gridRef: { current: null }, rows: [row], places: [], placeOf: () => 'Main Binder', openId: null, columns: DEFAULT_COLUMNS, onColumns: noop, sort: {}, onSort: noop,
    selectMode: false, selectedIds: new Set(), onActivate: noop, onPick: noop, onPickAll: noop, onEdit: noop, onMove: noop, onQuantity: noop, onExport: noop,
    pressHandlers: () => ({}), tagById: new Map(),
  }));
  assert.match(html, /Prices are per copy/);
  assert.match(html, /<tr[^>]*data-card="7"/);
  assert.match(html, /data-open=""[^>]*>Mew ex/);
  for (const cell of ['finish', 'condition', 'container', 'paid']) assert.match(html, new RegExp(`data-cell="${cell}"`));
  assert.match(html, /home-down">−/, 'a loss has its sign before the amount');
  assert.doesNotMatch(html, /\$-/);
});

test('the filter list opens beside the cards on what is on, and says what each is set to', async () => {
  const { default: FilterList, FilterChips } = await vite.ssrLoadModule('/src/components/cards/FilterList.jsx');
  const { readView } = await vite.ssrLoadModule('/src/utils/cardsView.js');
  const rows = [{ entry_id: 1, name: 'Mew', game: 'pokemon', set_name: '151', rarity: 'Rare', quantity: 2, condition: 'Near Mint', printing: 'Normal', language: 'English' }];
  const view = readView({ rarityFilter: ['Rare'] });
  const draw = (props) => renderToString(h(FilterList, { view, set: noop, clear: noop, rows, places: [], tags: [], game: 'pokemon', on: 1, count: 2, onClose: noop, ...props }));
  const html = draw();
  assert.match(html, /aria-current="true"><span>Rarity<\/span><b>Rare<\/b>/);
  assert.match(html, /<h3>Rarity<\/h3>.*checked=""\/><span>Rare<\/span><span class="find-choice-n">2</);
  assert.match(html, /Clear filters<.*Show 2 cards</);

  const chips = [{ id: 'rarity|Rare', of: 'Rarity', label: 'Rare', text: 'Rare', off: {} }];
  assert.match(renderToString(h(FilterChips, { chips, set: noop })), /aria-label="Remove Rarity: Rare"/);
});
