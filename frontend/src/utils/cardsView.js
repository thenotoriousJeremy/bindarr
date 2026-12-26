// What the Cards page shows of the copies someone owns: which of them (filters), in what
// order and drawn how (display). Pure functions over the loaded rows, so the page, and
// the count beside each saved view, answer from the same rules.
import { sortCardsByOrder } from './cardSort.js';
import { compileCollectionFilter } from './scryfallSyntax.js';
import { duplicateRowFilter, spareCopyIds, stackCounts, stackKeyOf } from './stackTiles.js';
import { readColumns } from './collectionTable.js';
import { playsetFor } from './games.js';

// Every filter, with nothing asked for.
export const FILTERS = {
  searchFilter: '', locationFilter: [], rarityFilter: [], conditionFilter: [], graderFilter: [], printingFilter: [],
  setFilter: [], typeFilter: [], supertypeFilter: [], cmcFilter: [], languageFilter: [], sealedLinkFilter: [],
  tagFilter: [], flagFilter: [], minPriceFilter: '', maxPriceFilter: '', paidMin: '', paidMax: '', gainMin: '', gainMax: '',
  addedFrom: '', addedTo: '', deckFilter: '', minQty: '',
  tradeOnly: false, favoriteOnly: false, duplicatesOnly: false, notCheckedOutOnly: false, sparesOnly: false,
};
export const DISPLAY = {
  sortBy: 'added-newest', stackCards: true, stackByCondition: false, stackByPrinting: false, viewMode: 'gallery', columns: null, tableSort: null,
};

const pick = (keys, from) => Object.fromEntries(Object.keys(keys).map(key => [key, from[key]]));
export const filtersOf = (view) => pick(FILTERS, view);
export const displayOf = (view) => pick(DISPLAY, view);

// A whole view from a saved one: the default for what it does not name (it was saved
// before that filter existed) and nothing it names that is no longer known.
export function readView(config) {
  const view = pick({ ...FILTERS, ...DISPLAY }, { ...FILTERS, ...DISPLAY, ...(config && typeof config === 'object' ? config : {}) });
  for (const key of Object.keys(FILTERS)) if (Array.isArray(FILTERS[key]) !== Array.isArray(view[key]) || view[key] == null) view[key] = FILTERS[key];
  if (!SORT_KEYS.includes(view.sortBy)) view.sortBy = DISPLAY.sortBy;
  if (!['gallery', 'list', 'table'].includes(view.viewMode)) view.viewMode = DISPLAY.viewMode;
  view.columns = readColumns(view.columns);
  return view;
}

export const sameView = (a, b) => JSON.stringify(readView(a)) === JSON.stringify(readView(b));

const isOn = (value) => (Array.isArray(value) ? value.length > 0 : value !== '' && value !== false);
export const filtersOn = (view) => Object.keys(FILTERS).filter(key => isOn(view[key])).length;

// Each order as sortCardsByOrder criteria, so it matches the storage engine's (a set is
// chronological, a type Pokémon's or Magic's own order, a colour WUBRG).
const SORT_CRITERIA = {
  'added-newest': [{ by: 'added_at', dir: 'desc' }, { by: 'entry_id', dir: 'desc' }],
  'added-oldest': [{ by: 'added_at', dir: 'asc' }],
  'name-asc': [{ by: 'name', dir: 'asc' }],
  'name-desc': [{ by: 'name', dir: 'desc' }],
  'price-desc': [{ by: 'price', dir: 'desc' }],
  'price-asc': [{ by: 'price', dir: 'asc' }],
  'set-asc': [{ by: 'set', dir: 'asc' }, { by: 'number', dir: 'asc' }],
  'number-asc': [{ by: 'number', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'rarity-desc': [{ by: 'rarity', dir: 'desc' }, { by: 'name', dir: 'asc' }],
  'rarity-asc': [{ by: 'rarity', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  // Magic: card type (Creature, Instant, Land...); Pokémon: energy type.
  'type-asc': [{ by: 'type', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  // Colour identity in WUBRG order, then Multicolor, then Colorless.
  'color-asc': [{ by: 'color', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'language-asc': [{ by: 'language', dir: 'asc' }, { by: 'name', dir: 'asc' }],
  'favorite-first': [{ by: 'favorite', dir: 'desc' }, { by: 'added_at', dir: 'desc' }],
};
const CONDITION_RANK = { 'Near Mint': 0, 'Lightly Played': 1, 'Moderately Played': 2, 'Heavily Played': 3, 'Damaged': 4 };
const paidFor = (item) => Number(item.purchase_price) || null;
const gainOf = (item) => (paidFor(item) > 0 ? (Number(item.price_trend) || 0) - paidFor(item) : null);
const nullsLast = (x, y, dir) => (x == null ? (y == null ? 0 : 1) : y == null ? -1 : (x - y) * dir);
// What a copy cost and what it gained are no card's order.
const CUSTOM_SORTS = {
  'paid-desc': (a, b) => nullsLast(paidFor(a), paidFor(b), -1),
  'paid-asc': (a, b) => nullsLast(paidFor(a), paidFor(b), 1),
  'gain-desc': (a, b) => nullsLast(gainOf(a), gainOf(b), -1),
  'gain-asc': (a, b) => nullsLast(gainOf(a), gainOf(b), 1),
  'condition-asc': (a, b) => (CONDITION_RANK[a.condition] ?? 9) - (CONDITION_RANK[b.condition] ?? 9),
};
export const SORT_KEYS = ['added-newest', 'added-oldest', 'name-asc', 'name-desc', 'price-desc', 'price-asc', 'qty-desc', 'set-asc',
  'number-asc', 'type-asc', 'color-asc', 'rarity-desc', 'rarity-asc', 'language-asc', 'favorite-first', 'condition-asc',
  'paid-desc', 'paid-asc', 'gain-desc', 'gain-asc'];

const NO_STACKS = {};

// `stacks` are the page's stack options (stackOptionsOf): "Quantity" orders by how many of
// these copies each stack holds. A row is one copy (db/migrations.js splitStackedRows), so
// its own quantity says nothing.
export function sortCopies(rows, sortBy, sets, stacks = NO_STACKS) {
  if (sortBy === 'qty-desc') {
    const counts = stackCounts(rows, stacks);
    const keys = new Map(rows.map(item => [item, stackKeyOf(item, stacks)]));
    const copies = (item) => counts.get(keys.get(item)) || 0;
    // Stacks of one size keep the order they came in, and the copies of a stack stay next
    // to each other: with stacking off every copy is a tile of its own.
    const first = new Map();
    for (const item of rows) if (!first.has(keys.get(item))) first.set(keys.get(item), first.size);
    rows.sort((a, b) => copies(b) - copies(a) || first.get(keys.get(a)) - first.get(keys.get(b)));
  } else if (CUSTOM_SORTS[sortBy]) rows.sort(CUSTOM_SORTS[sortBy]);
  else sortCardsByOrder(rows, SORT_CRITERIA[sortBy] || SORT_CRITERIA['added-newest'], undefined, sets);
  return rows;
}

export const stackOptionsOf = (view) => (view.stackCards ? { byCondition: view.stackByCondition, byPrinting: view.stackByPrinting } : NO_STACKS);

// Every row with what the search terms and the table read beyond the row itself: how many
// copies its stack holds (over all of them), its tags' names and its container's name.
export function describeCopies(rows, { stacks = NO_STACKS, tagById, placeNames }) {
  const counts = stackCounts(rows, stacks);
  return rows.map(item => ({
    ...item,
    stack_count: counts.get(stackKeyOf(item, stacks)) || 1,
    tag_names: (item.tag_ids || []).map(id => tagById.get(id)?.name).filter(Boolean),
    location_name: item.location_id ? (placeNames.get(item.location_id) || null) : null,
  }));
}

const number = (v) => (v === '' || v == null ? null : parseFloat(v));

// The copies a view's filters leave. `all` is every copy, which duplicates and spares are
// counted over; `english` turns a Japanese name into the English one, if there is any.
export function filterCopies(rows, view, { all = rows, english = () => null, syntax = compileCollectionFilter(view.searchFilter) } = {}) {
  const has = (key, test) => { const wanted = view[key]; return wanted.length ? (item) => wanted.some(v => test(item, v)) : null; };
  const [pMin, pMax, gMin, gMax, qMin, vMin, vMax] = ['paidMin', 'paidMax', 'gainMin', 'gainMax', 'minQty', 'minPriceFilter', 'maxPriceFilter'].map(key => number(view[key]));
  const { addedFrom, addedTo, deckFilter } = view;
  const day = (item) => String(item.added_at || '').slice(0, 10);
  const spares = view.sparesOnly ? spareCopyIds(all, playsetFor) : null;

  // The typed words are looked for in the name as printed too: a Japanese Magic card is
  // kept under its English name.
  const typed = view.searchFilter;
  const raw = typed.toLowerCase();
  const words = typed ? (english(typed) || typed).toLowerCase() : '';
  const says = (item) => item.name.toLowerCase().includes(words)
    || (item.printed_name || '').toLowerCase().includes(raw)
    || (item.set_name || '').toLowerCase().includes(words)
    || (item.number || '').includes(typed)
    || (item.notes || '').toLowerCase().includes(raw);

  const tests = [
    syntax ? syntax.matches : typed && says,
    has('locationFilter', (item, v) => (v === 'unassigned' ? !item.location_id : item.location_id == v)),
    has('rarityFilter', (item, v) => item.rarity === v),
    has('conditionFilter', (item, v) => item.condition === v),
    has('printingFilter', (item, v) => item.printing === v),
    has('setFilter', (item, v) => item.set_name === v),
    has('typeFilter', (item, v) => (item.types || []).includes(v)),
    has('supertypeFilter', (item, v) => item.supertype === v),
    has('cmcFilter', (item, v) => String(item.cmc) === v),
    has('languageFilter', (item, v) => item.language === v),
    has('tagFilter', (item, v) => (item.tag_ids || []).includes(v)),
    has('flagFilter', (item, v) => Number(item[v])),
    has('sealedLinkFilter', (item, v) => (item.sealed_unit_id == null ? v === '__unlinked' : item.sealed_unit_id === v)),
    // Rows written before grading existed have no grader, which means raw.
    has('graderFilter', (item, v) => (v === '__graded' ? (item.grader || 'Raw') !== 'Raw' : (item.grader || 'Raw') === v)),
    view.tradeOnly && (item => !!Number(item.is_trade)),
    view.favoriteOnly && (item => item.favorite === 1),
    view.duplicatesOnly && duplicateRowFilter(all, stackOptionsOf(view)),
    spares && (item => spares.has(item.entry_id)),
    vMin != null && (item => (item.price_trend || 0) >= vMin),
    vMax != null && (item => (item.price_trend || 0) <= vMax),
    pMin != null && (item => (Number(item.purchase_price) || 0) >= pMin),
    pMax != null && (item => (Number(item.purchase_price) || 0) <= pMax),
    gMin != null && (item => { const gain = gainOf(item); return gain != null && gain >= gMin; }),
    gMax != null && (item => { const gain = gainOf(item); return gain != null && gain <= gMax; }),
    addedFrom && (item => day(item) >= addedFrom),
    addedTo && (item => day(item) <= addedTo),
    deckFilter === 'in' && (item => item.deck_count > 0),
    deckFilter === 'none' && (item => !(item.deck_count > 0)),
    qMin != null && (item => item.stack_count >= qMin),
    view.notCheckedOutOnly && (item => !item.checked_out_qty),
  ].filter(Boolean);
  return rows.filter(item => tests.every(test => test(item)));
}

export const copiesIn = (rows) => rows.reduce((n, item) => n + (item.quantity || 1), 0);

// ------------------------------------------------ which of the cards the page is on

// A page's part of the address <-> what it shows: { kind, id }.
//   null 'unsorted' 'for-trade' 'favorites' 'wishlist' 'trash' 'lists/7' 'tags/3' 'views/2'
const KINDS = { unsorted: 'unsorted', 'for-trade': 'trade', favorites: 'favorites', wishlist: 'wishlist', trash: 'trash', lists: 'list', tags: 'tag', views: 'view' };
export function parseScope(param) {
  if (!param) return { kind: 'all', id: null };
  const [segment, id] = param.split('/');
  return { kind: KINDS[segment] || 'all', id: id == null ? null : Number(id) };
}
// The others show something else than copies: what is wanted, or what was deleted.
export const showsCopies = ({ kind }) => !['wishlist', 'list', 'trash'].includes(kind);

const IN = {
  unsorted: (item) => !item.location_id,
  trade: (item) => !!Number(item.is_trade),
  favorites: (item) => item.favorite === 1,
  tag: (item, id) => (item.tag_ids || []).includes(id),
};
export const inScope = (rows, { kind, id }) => (IN[kind] ? rows.filter(item => IN[kind](item, id)) : rows);

// The view to save from a page of a tag, or of what is for trade: what makes it that page
// becomes one of its filters.
const AS_FILTER = {
  unsorted: () => ({ locationFilter: ['unassigned'] }),
  trade: () => ({ tradeOnly: true }),
  favorites: () => ({ favoriteOnly: true }),
  tag: (id) => ({ tagFilter: [id] }),
};
export const viewToSave = (view, { kind, id }) => ({ ...view, ...AS_FILTER[kind]?.(id) });
