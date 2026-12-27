import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CARD_FILTERS, chipsOf, findFilters, listFilters, readAmount } from './cardFilters.js';
import { FILTERS, filterCopies, describeCopies, filtersOn, readView } from './cardsView.js';
import { translate } from './translate.js';

const en = JSON.parse(fs.readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));
const t = (key, vars) => translate(en, en, 'en', key, vars);

const copy = (entry_id, more) => ({ entry_id, card_id: `c${entry_id}`, name: `Card ${entry_id}`, game: 'pokemon', quantity: 1, condition: 'Near Mint', printing: 'Normal', language: 'English', added_at: '2026-12-01 10:00:00', ...more });
const ROWS = [
  copy(1, { set_name: '151', rarity: 'Rare', price_trend: 25, quantity: 3 }),
  copy(2, { set_name: '151', rarity: 'Common', price_trend: 2, tag_ids: [3], location_id: 5, grader: 'PSA' }),
  copy(3, { set_name: 'Pokémon GO', rarity: 'Rare', printing: 'Holofoil', favorite: 1, signed: 1 }),
];
const placeNames = new Map([[5, 'Kanto binder'], [6, 'Empty box']]);
const about = (view) => ({ view, rows: ROWS, places: [{ id: 5, name: 'Kanto binder' }, { id: 6, name: 'Empty box' }], tags: [{ id: 3, name: 'Grail' }], game: 'pokemon' });
const look = (change = {}) => { const view = readView(change); return { view, filters: listFilters(t, about(view)) }; };
const find = (typed, change, syntax) => { const { view, filters } = look(change); return findFilters(t, filters, view, typed, syntax); };
const by = (filters, id) => filters.find(f => f.id === id);

test('a filter offers what the cards have, with how many copies', () => {
  const { filters } = look();
  assert.deepEqual(by(filters, 'set').options.map(o => [o.label, o.n]), [['151', 4], ['Pokémon GO', 1]]);
  assert.deepEqual(by(filters, 'place').options.map(o => [o.value, o.n]), [['unassigned', 4], [5, 1]], 'an empty container is not offered');
  assert.deepEqual(by(filters, 'graded').options.map(o => [o.value, o.n]), [['__graded', 1], ['Raw', 4], ['PSA', 1]]);
  assert.equal(by(filters, 'cost'), undefined, 'no card here has a mana value');
  assert.equal(by(filters, 'sealed'), undefined, 'nothing came from a pack');
});

test('a game\'s own words for its filters, and none for what its cards never have', () => {
  const rows = ['Justice', 'Aggression'].map((aspect, i) => copy(i + 1, { game: 'champions', set_name: 'Core Set', types: [aspect], supertype: 'Ally', cmc: i + 2 }));
  const names = (game, more = rows) => listFilters(t, { view: readView({}), rows: more, places: [], tags: [], game }).map(f => f.label);
  const own = names('champions');
  for (const name of ['Aspect', 'Type', 'Cost']) assert.ok(own.includes(name), `${name} in ${own.join(', ')}`);
  for (const id of ['finish', 'graded', 'cost']) assert.equal(by(listFilters(t, { view: readView({}), rows, places: [], tags: [], game: 'champions' }), id) === undefined, id !== 'cost', id);
  const common = names('mtg', rows.map(row => ({ ...row, game: 'mtg' })));
  assert.ok(!common.includes('Aspect') && common.includes(t('sort.by.cmc')) && common.includes('Finish'), common.join(', '));
});

test('a value no card has any more can still be taken off', () => {
  const { filters } = look({ setFilter: ['Gone Set'], tagFilter: [99] });
  assert.deepEqual(by(filters, 'set').options.at(-1), { value: 'Gone Set', label: 'Gone Set', n: 0 });
  assert.deepEqual(by(filters, 'tags').options.map(o => o.value), [3, 99]);
});

test('everything that is on has a chip that takes just that off', () => {
  const change = {
    searchFilter: 'char', setFilter: ['151', 'Pokémon GO'], locationFilter: [5], minPriceFilter: '20', paidMin: '1', paidMax: '9', gainMax: '3', addedFrom: '2026-12-01',
    deckFilter: 'none', minQty: '2', tradeOnly: true, favoriteOnly: true, duplicatesOnly: true, notCheckedOutOnly: true, sparesOnly: true, flagFilter: ['signed'], graderFilter: ['PSA'],
  };
  const { view, filters } = look(change);
  const chips = chipsOf(t, filters, view);
  assert.equal(new Set(chips.map(c => c.id)).size, chips.length);
  const texts = chips.map(c => c.text);
  for (const text of ['"char"', '151', 'Kanto binder', '≥ $20', 'Price paid: $1–$9', 'Gain or loss: ≤ $3', 'Not in a deck', '2+ copies', 'Signed', 'PSA']) assert.ok(texts.includes(text), `${text} in ${texts.join(', ')}`);
  let left = view;
  for (const chip of chips) {
    const now = chipsOf(t, listFilters(t, about(left)), left).find(c => c.id === chip.id);
    left = { ...left, ...now.off };
  }
  assert.equal(filtersOn(left), 0);
});

test('every filter there is can be reached from the list', () => {
  const { filters } = look();
  const keys = new Set(['searchFilter', 'cmcFilter', 'sealedLinkFilter', 'typeFilter', 'supertypeFilter']);
  for (const f of filters) {
    for (const key of [f.key, f.min, f.max, f.least?.key, ...(f.ticks || []).flatMap(x => Object.keys(x.put(true)))]) if (key) keys.add(key);
  }
  for (const key of Object.keys(FILTERS)) assert.ok(keys.has(key), key);
});

test('typing finds a value, a filter, or the cards that say it', () => {
  const [first] = find('holo');
  assert.deepEqual([first.of, first.n, first.change], ['Finish', 1, { printingFilter: ['Holofoil'] }]);
  assert.deepEqual(find('pokemon go')[0].change, { setFilter: ['Pokémon GO'] }, 'accents or not');
  assert.equal(find('binder')[0].label, 'Kanto binder');
  assert.equal(find('rarity')[0].open, 'rarity');
  assert.equal(find('set 151')[0].label, '151', 'with the filter named first');
  assert.deepEqual(find('151', { setFilter: ['151'] })[0], { ...find('151', { setFilter: ['151'] })[0], on: true, change: { setFilter: [] } });
  assert.deepEqual(find('zapdos').map(h => h.id), ['says']);
  assert.equal(find('zapdos')[0].change.searchFilter, 'zapdos');
  assert.equal(find('cond:lp', {}, true)[0].id, 'says');
  assert.deepEqual(find('  '), []);
});

test('typing an amount offers the price, what was paid and the gain', () => {
  assert.deepEqual(readAmount('over $20'), [{ from: '20' }]);
  assert.deepEqual(readAmount('20+'), [{ from: '20' }]);
  assert.deepEqual(readAmount('<2,50'), [{ to: '2.50' }]);
  assert.deepEqual(readAmount('$5-10'), [{ from: '5', to: '10' }]);
  assert.deepEqual(readAmount('151'), [{ from: '151' }, { to: '151' }]);
  for (const not of ['25th anniversary', 'binder 3', 'foil', '1/2/3']) assert.equal(readAmount(not), null, not);

  const [first] = find('over $20');
  assert.deepEqual([first.of, first.label, first.change], ['Price', '≥ $20', { minPriceFilter: '20', maxPriceFilter: '' }]);
  assert.equal(find('151')[0].of, 'Set', 'a set called that comes before a price');
  const all = describeCopies(ROWS, { tagById: new Map(), placeNames });
  assert.deepEqual(filterCopies(all, readView(first.change)).map(r => r.entry_id), [1]);
});

test('an open set offers only what a card has that nobody has to own', () => {
  const view = readView({ rarityFilter: ['Rare'] });
  const cards = [{ name: 'Mew', number: '151', rarity: 'Rare', types: ['Psychic'], supertype: 'Pokémon' }, { name: 'Potion', number: '1', rarity: 'Common', supertype: 'Trainer' }];
  const filters = listFilters(t, { view, rows: cards, places: [], tags: [], game: 'pokemon', only: CARD_FILTERS });
  assert.deepEqual(filters.map(f => f.id), ['words', 'rarity', 'type', 'category', 'price'], 'and none without a value: no card has a cost');
  assert.deepEqual(filterCopies(cards, view).map(c => c.name), ['Mew']);
});
