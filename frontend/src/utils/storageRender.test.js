// The Storage pages: every binder and box, one of them open, a card on its way to its
// place, a new one, and what they work out.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';

installBrowserGlobals();

let renderer;
const load = (path) => renderer.load(path);
const render = (Component, props) => renderer.render(Component, props).replace(/<!-- -->/g, '');
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const noop = () => {};
const picks = { selectMode: false, selectedIds: new Set(), setSelectMode: noop, exitSelectMode: noop, setSelectedIds: noop, clearSelection: noop, runBulk: noop };

before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

const kanto = { id: 3, name: 'Kanto', type: 'Binder', game: 'pokemon', sort_order: 'custom', total_cards: 9, total_capacity: 18, compartment_count: 2, games: { pokemon: 9 }, worth: { USD: 12.5 } };
const card = (id, more) => ({ entry_id: id, card_id: `base1-${id}`, name: `Card ${id}`, set_name: 'Base', number: String(id), game: 'pokemon', quantity: 1, printing: 'Normal', condition: 'Near Mint', ...more });

test('the overview says how full a place is, what it is worth and what is not put away', async () => {
  const { default: StorageOverview } = await load('/src/components/storage/StorageOverview.jsx');
  const draw = (props) => plain(render(StorageOverview, { locations: [kanto], loose: [], onOpen: noop, onOpenLoose: noop, onPutAway: noop, onNew: noop, onImport: noop, ...props }));
  assert.match(draw(), /1 binder or box .*Kanto 9\/18 \$12\.50.*Arranged by hand/);
  assert.doesNotMatch(draw(), /unsorted/i);
  assert.match(draw({ loose: [card(1)] }), /1 unsorted card.*Put away/);
  assert.match(draw({ locations: [] }), /New binder or box$/);
});

test('an open binder can be arranged and selected from, unless it is locked', async () => {
  const { default: ContainerHead } = await load('/src/components/storage/ContainerHead.jsx');
  const draw = (props) => render(ContainerHead, { location: kanto, locations: [kanto], cards: [card(1)], shownCards: [card(1)], isBinder: true, isCustom: true, looks: [], storage: picks, looseCount: 4, showToast: noop, ...props });
  const open = plain(draw());
  assert.match(open, /Storage Kanto 9\/18 · \$12\.50 Unsorted \(4\) Arrange Select Binder options/);
  assert.equal(draw({ location: { ...kanto, locked: 1 } }).match(/disabled=""/g).length, 2);
  assert.doesNotMatch(plain(draw({ isCustom: false, looseCount: 0 })), /Arrange|Unsorted/);
  assert.match(plain(draw({ storage: { ...picks, selectMode: true, selectedIds: new Set([1]) } })), /1\/1 selected/);
});

test('a card being put away shows which one it is and how many are left', async () => {
  const { default: PutAway } = await load('/src/components/storage/PutAway.jsx');
  const draw = (cards, more) => plain(render(PutAway, { walk: { cards, ...more }, locations: [kanto], onStop: noop, onAll: noop, showToast: noop }));
  const spot = { location_id: 3, compartment_id: 1, position: 2000 };
  assert.match(draw([{ entry: card(1), recommended: spot, choices: [] }, { entry: card(2), recommended: spot, choices: [] }]), /Put all 2 away.*1\/2.*Card 1.*Kanto.*Done.*Skip.*Choose another spot.*Next/);
  const none = draw([{ entry: card(1), recommended: null, choices: [3] }]);
  assert.match(none, /Where does it go\? Kanto/);
  assert.doesNotMatch(none, /Done/);
  assert.doesNotMatch(draw([{ entry: card(1), recommended: spot, choices: [] }], { into: 3, review: true }), /Skip|another spot/);
});

test('every kind of container can still be made', async () => {
  const { default: CreateContainerModal } = await load('/src/components/CreateContainerModal.jsx');
  const html = plain(render(CreateContainerModal, { onClose: noop, onCreate: noop }));
  assert.match(html, /Binder Box Toploaders Slab box Deck box Other.*Name.*Pages.*Pockets per page.*Order.*Allowed cards.*Create/);
});

test('a preset is known by its rules', async () => {
  const { SORT_PRESETS, presetOf } = await load('/src/utils/sortPresets.js');
  for (const [key, rules] of Object.entries(SORT_PRESETS)) assert.equal(presetOf(rules), key);
  assert.equal(presetOf([{ by: 'set', dir: 'desc' }]), 'own');
});

test('a pocket is kept for the number its place in the binder gives it', async () => {
  const { pocketNumbers } = await load('/src/utils/keptPockets.js');
  const pages = [{ id: 7, capacity: 2 }, { id: 8, capacity: 3 }];
  const { sets, pockets } = pocketNumbers({ fixed_slots: '[{"set_id":"b","start_slot":4},{"set_id":"a","max_number":2}]' }, pages);
  assert.deepEqual(sets, ['a', 'b']);
  assert.deepEqual(pockets.map(p => [p.page, p.pocket, p.set, p.number]), [[7, 0, 'a', 1], [7, 1, 'a', 2], [8, 1, 'b', 1], [8, 2, 'b', 2]]);
  assert.deepEqual(pocketNumbers({ fixed_slots: null }, pages).pockets, []);
  // The card list of a set is read in the language it was picked from; English when none is kept.
  assert.deepEqual(pocketNumbers({ fixed_slots: [{ set_id: 'SV2a', lang: 'ja' }, { set_id: 'b', start_slot: 3 }] }, pages).langs, { SV2a: 'ja', b: 'en' });
});

test('places keep apart by color, and say how full and how sorted they are', async () => {
  const { placeColor, fillPercent, sortText } = await load('/src/utils/storagePlaces.js');
  const two = [{ ...kanto, id: 1 }, { ...kanto, id: 2 }];
  assert.notEqual(placeColor(two[0], two), placeColor(two[1], two));
  assert.equal(fillPercent({ total_cards: 30, total_capacity: 20 }), 100);
  assert.equal(fillPercent({}), 0);
  const t = (key, vars) => (vars ? `${key} ${vars.fields}` : key);
  assert.equal(sortText(t, { type: 'Box', sort_order: '[{"by":"price","dir":"desc"}]' }), 'places.dearest');
  assert.equal(sortText(t, { type: 'Box', sort_order: '[{"by":"set","dir":"asc"},{"by":"number","dir":"asc"}]' }), 'places.sortedBy places.field.set, places.field.number');
});

test('the demo has a place for each loose card, worked out from its own cards', async () => {
  const { demoLocations, demoPutAway } = await load('/src/demo/storage.js');
  const sample = { locations: [kanto], collection: [card(1, { location_id: 3, compartment_id: 5, position: 2000, price_trend: 2 }), card(2)] };
  assert.deepEqual([demoLocations(sample)[0].games, demoLocations(sample)[0].worth], [{ pokemon: 1 }, { USD: 2 }]);
  const plan = demoPutAway('/api/locations/put-away', {}, sample);
  assert.deepEqual([plan.obvious, plan.cards[0].entry.entry_id, plan.cards[0].recommended.position], [1, 2, 3000]);
});
