// Everything the Cards page can be narrowed down by, as one list to look through or type
// in (components/cards/FilterList.jsx): what each filter is called, the values these cards
// have with how many copies have each, a chip for whatever is on, and what typed words
// mean. Pure functions; what a filter then leaves is utils/cardsView.js filterCopies.
//
// A filter is { id, group, label, kind, ... }:
//   words   the search line: words of the card, or the collection's search syntax
//   choice  `key` holds the values picked, out of `options` [{ value, label, n }]
//   range   `min` and `max` hold its ends; `type` is money or date
//   ticks   `ticks` [{ label, hint?, on, put(checked) }]; `least` one that takes a number
// Whatever turns something on or off is a change to the view, for useCardsView's `set`.
import { CONDITIONS, COPY_FLAGS, GRADERS, conditionLabel, hasFinishes, printingLabel, printingsFor } from './cardOptions.js';
import { LEGACY_GAME, hasFeature, takesGame } from './games.js';
import { activeCurrencySymbol } from './formatPrice.js';
import { dateText } from './friendsView.js';
import { langLabel } from './languages.js';

export const FILTER_GROUPS = ['card', 'copy', 'money', 'shown'];
// What can be asked of a card nobody has to own, as in an open set.
export const CARD_FILTERS = ['words', 'rarity', 'type', 'category', 'cost', 'price'];
// A game's own words for a filter, where the common ones are another game's.
const OWN_WORDS = { champions: { type: 'champions.aspect', category: 'panel.type', cost: 'champions.cost' } };

// The copies that have each value: a Map of the value as text -> { value, n }.
function countBy(rows, read) {
  const found = new Map();
  for (const item of rows) {
    for (const value of read(item)) {
      if (value == null || value === '') continue;
      const one = found.get(String(value)) || { value, n: 0 };
      one.n += item.quantity || 1;
      found.set(String(value), one);
    }
  }
  return found;
}

// What a copy can be linked to: each opened box or pack, by its name, shop and day.
function unitNames(t, rows) {
  const units = new Map();
  for (const item of rows) {
    if (item.sealed_unit_id == null || units.has(item.sealed_unit_id)) continue;
    const details = [item.sealed_product_store, item.sealed_product_date, item.sealed_unit_number ? t('sealed.unitLabel', { n: item.sealed_unit_number }) : null].filter(Boolean);
    units.set(item.sealed_unit_id, [item.sealed_product_name || t('addMenu.sealed'), ...details].join(' · '));
  }
  return [...units].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}

const most = (a, b) => b.n - a.n || a.label.localeCompare(b.label);
const lowest = (a, b) => a.value - b.value;

// `rows` are the copies of the page that is open: a value none of them has is not offered,
// unless it is on. A filter with nothing to offer is not there at all. `only` are the ids
// to choose from where not all of them apply (CARD_FILTERS), or none for every one.
export function listFilters(t, { view, rows, places, tags, game, only }) {
  // Values with names of their own, in their own order; or, with none given, whatever the
  // cards say, most copies first, each called `name(value)`.
  const choice = (id, group, label, key, read, known, order = most, name = String) => {
    const counts = countBy(rows, read);
    const on = view[key].map(String);
    const options = (known || [...counts.values()].map(({ value }) => ({ value: String(value), label: name(value) })))
      .map(o => ({ ...o, n: counts.get(String(o.value))?.n || 0 }))
      .filter(o => o.n > 0 || on.includes(String(o.value)));
    if (!known) options.sort(order);
    // One that is on but that no copy has any more (an old view) can still be taken off.
    for (const value of view[key]) if (!options.some(o => String(o.value) === String(value))) options.push({ value, label: known ? '?' : name(value), n: 0 });
    return { id, group, label, kind: 'choice', key, options };
  };
  const tick = (key, label, hint) => ({ label, hint, on: view[key], put: (on) => ({ [key]: on }) });
  const inDeck = (value, label) => ({ label, on: view.deckFilter === value, put: (on) => ({ deckFilter: on ? value : '' }) });

  const games = game ? [game] : [...countBy(rows, r => [r.game || LEGACY_GAME]).keys()];
  const own = OWN_WORDS[game] || {};
  const isGraded = (r) => !!r.grader && r.grader !== 'Raw';
  return [
    { id: 'words', group: 'card', label: t('filters.words'), kind: 'words' },
    choice('set', 'card', t('panel.set'), 'setFilter', r => [r.set_name]),
    choice('rarity', 'card', t('panel.rarity'), 'rarityFilter', r => [r.rarity]),
    choice('type', 'card', t(own.type || 'collection.fType'), 'typeFilter', r => r.types || []),
    choice('category', 'card', t(own.category || 'filter.field.supertype'), 'supertypeFilter', r => [r.supertype]),
    choice('cost', 'card', t(own.cost || 'sort.by.cmc'), 'cmcFilter', r => [r.cmc], null, lowest),

    choice('condition', 'copy', t('card.condition'), 'conditionFilter', r => [r.condition], CONDITIONS.map(c => ({ value: c, label: conditionLabel(t, c) }))),
    choice('finish', 'copy', t('panel.finish'), 'printingFilter', r => [r.printing], !games.some(hasFinishes) ? [] : printingsFor(games).map(p => ({ value: p.value, label: printingLabel(t, p.value, game || undefined) }))),
    choice('language', 'copy', t('card.language'), 'languageFilter', r => [r.language], null, most, langLabel),
    // Any graded comes first: slabs are asked for more often than one grader's.
    choice('graded', 'copy', t('card.grader'), 'graderFilter', r => (isGraded(r) ? ['__graded', r.grader] : games.some(g => hasFeature(g, 'grading')) ? ['Raw'] : []),
      [{ value: '__graded', label: t('collection.anyGraded') }, ...GRADERS.map(g => ({ value: g, label: g === 'Raw' ? t('card.graderRaw') : g }))]),
    choice('marks', 'copy', t('copyFlag.group'), 'flagFilter', r => COPY_FLAGS.filter(f => Number(r[f])), COPY_FLAGS.map(f => ({ value: f, label: t(`copyFlag.${f}`) }))),
    choice('place', 'copy', t('nav.storage'), 'locationFilter', r => [r.location_id || 'unassigned'],
      [{ value: 'unassigned', label: t('cards.unsorted') }, ...places.filter(l => takesGame(l, game)).map(l => ({ value: l.id, label: l.name }))]),
    choice('tags', 'copy', t('tags.title'), 'tagFilter', r => r.tag_ids || [], tags.map(tag => ({ value: tag.id, label: tag.name }))),
    { id: 'deck', group: 'copy', label: t('nav.decks'), kind: 'ticks', ticks: [
      inDeck('in', t('collection.deckIn')), inDeck('none', t('collection.deckNone')), tick('notCheckedOutOnly', t('collection.notInCheckedOutDeck')),
    ] },
    { id: 'trade', group: 'copy', label: t('cards.trade'), kind: 'ticks', ticks: [tick('tradeOnly', t('cards.trade'))] },
    { id: 'favorites', group: 'copy', label: t('cards.favorites'), kind: 'ticks', ticks: [tick('favoriteOnly', t('cards.favorites'))] },
    { id: 'spares', group: 'copy', label: t('filters.spares'), kind: 'ticks', least: { key: 'minQty', label: t('collection.fMinQty') }, ticks: [
      tick('duplicatesOnly', t('filters.duplicates'), t('collection.duplicatesOnlyHint')), tick('sparesOnly', t('collection.sparesOnly'), t('collection.sparesOnlyHint')),
    ] },
    choice('sealed', 'copy', t('transfer.detailOrigin'), 'sealedLinkFilter', r => [r.sealed_unit_id ?? '__unlinked'],
      [{ value: '__unlinked', label: t('collection.notLinkedToSealed') }, ...unitNames(t, rows)]),

    { id: 'price', group: 'money', label: t('find.price'), kind: 'range', type: 'money', min: 'minPriceFilter', max: 'maxPriceFilter' },
    { id: 'paid', group: 'money', label: t('card.purchasePrice'), kind: 'range', type: 'money', min: 'paidMin', max: 'paidMax' },
    { id: 'gain', group: 'money', label: t('filters.gain'), kind: 'range', type: 'money', min: 'gainMin', max: 'gainMax' },
    { id: 'added', group: 'money', label: t('sort.by.added_at'), kind: 'range', type: 'date', min: 'addedFrom', max: 'addedTo' },

    // How they are drawn: neither a filter nor cleared with them.
    { id: 'stacks', group: 'shown', label: t('filters.stacks'), kind: 'ticks', ticks: [
      tick('stackCards', t('shared.stackDuplicates')),
      ...(view.stackCards ? [tick('stackByCondition', t('shared.separateByCondition')), tick('stackByPrinting', t('shared.separateByPrinting'))] : []),
    ] },
  ].filter(f => !only || only.includes(f.id)).filter(f => f.kind !== 'choice' || f.options.length > (f.id === 'sealed' && !view.sealedLinkFilter.length ? 1 : 0));
}

const said = (type, value) => (type === 'date' ? dateText(new Date(`${value}T12:00:00`)) : `${activeCurrencySymbol()}${value}`);
function rangeText(t, { type }, from, to) {
  if (from && to) return t('find.between', { from: said(type, from), to: said(type, to) });
  if (type === 'date') return from ? t('filters.since', { date: said(type, from) }) : t('filters.until', { date: said(type, to) });
  return from ? t('filters.from', { price: said(type, from) }) : t('filters.upTo', { price: said(type, to) });
}

// What one filter is set to: [{ label, off }], `off` the change that takes it away.
export function setTo(t, filter, view) {
  if (filter.kind === 'words') return view.searchFilter ? [{ label: `"${view.searchFilter}"`, off: { searchFilter: '' } }] : [];
  if (filter.kind === 'choice') {
    return view[filter.key].map(value => ({
      label: filter.options.find(o => String(o.value) === String(value))?.label ?? String(value),
      off: { [filter.key]: view[filter.key].filter(v => v !== value) },
    }));
  }
  if (filter.kind === 'range') {
    const [from, to] = [view[filter.min], view[filter.max]];
    return from || to ? [{ label: rangeText(t, filter, from, to), off: { [filter.min]: '', [filter.max]: '' } }] : [];
  }
  const on = filter.group === 'shown' ? [] : filter.ticks.filter(x => x.on).map(x => ({ label: x.label, off: x.put(false) }));
  if (filter.least && view[filter.least.key]) on.push({ label: t('filters.atLeast', { count: Number(view[filter.least.key]) }), off: { [filter.least.key]: '' } });
  return on;
}

// A chip for everything that is on. A price needs no more words; what was paid does.
export const chipsOf = (t, filters, view) => filters.flatMap(filter => setTo(t, filter, view).map(one => ({
  ...one, id: `${filter.id}|${one.label}`, of: filter.label,
  text: ['paid', 'gain', 'added'].includes(filter.id) ? `${filter.label}: ${one.label}` : one.label,
})));

export const plain = (text) => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// "over 20", ">20", "20+", "$5-10", "under $3": which end of a range a number is. A word
// we don't know ("ab 20") leaves both open. Null with no number in it.
const MORE = /(^|\s)(over|from|above|min|more)\b|[>≥]|\d\s*\+/;
const LESS = /(^|\s)(under|below|up to|max|less)\b|[<≤]/;
export function readAmount(typed) {
  const text = plain(typed);
  const numbers = (text.match(/\d+(?:[.,]\d+)?/g) || []).map(n => n.replace(',', '.'));
  if (!numbers.length || numbers.length > 2) return null;
  // Only an amount: "151" may be one, "25th anniversary" is not.
  const rest = text.replace(/\d+(?:[.,]\d+)?/g, ' ').replace(MORE, ' ').replace(LESS, ' ').replace(/[^\p{L}]/gu, '');
  if (rest) return null;
  if (numbers.length === 2) return [{ from: numbers[0], to: numbers[1] }];
  const [n] = numbers;
  if (MORE.test(text)) return [{ from: n }];
  if (LESS.test(text)) return [{ to: n }];
  return [{ from: n }, { to: n }];
}

const HITS = 12;

// What typed words can mean, best first: a value of some filter, an amount, a filter, and
// always the cards that say it. { id, label, of, n?, on?, change } or { open: filter id }.
// `isSyntax` is whether they read as the collection's search syntax.
export function findFilters(t, filters, view, typed, isSyntax = false) {
  const q = plain(typed);
  if (!q) return [];
  const words = q.split(/\s+/);
  const hits = [];
  const add = (hit, name, of) => {
    const label = plain(name);
    const whole = `${plain(of || '')} ${label}`;
    if (!words.every(w => whole.includes(w))) return;
    const rank = label === q ? 0 : label.startsWith(q) ? 1 : ` ${label}`.includes(` ${q}`) ? 2 : words.every(w => label.includes(w)) ? 3 : 4;
    hits.push({ ...hit, label: name, of, rank });
  };
  for (const filter of filters) {
    if (filter.kind === 'words') continue;
    add({ id: filter.id, open: filter.id }, filter.label);
    for (const o of filter.options || []) {
      const on = view[filter.key].some(v => String(v) === String(o.value));
      add({ id: `${filter.id}|${o.value}`, n: o.n, on, change: { [filter.key]: on ? view[filter.key].filter(v => String(v) !== String(o.value)) : [...view[filter.key], o.value] } }, o.label, filter.label);
    }
    // One tick called what its filter is called would be there twice.
    for (const x of filter.ticks || []) if (x.label !== filter.label) add({ id: `${filter.id}|${x.label}`, on: x.on, change: x.put(!x.on) }, x.label, filter.label);
  }
  hits.sort((a, b) => a.rank - b.rank || (b.n || 0) - (a.n || 0));

  // "over 20" is an amount before it is anything else; "151" is a set first, and of the
  // amounts only the price.
  const sure = !/^\d+$/.test(q);
  const amounts = (readAmount(typed) || []).flatMap(({ from = '', to = '' }) => filters.filter(f => f.type === 'money' && (sure || f.id === 'price')).map(f => ({
    id: `${f.id}|${from}-${to}`, label: rangeText(t, f, from, to), of: f.label, change: { [f.min]: from, [f.max]: to },
  })));
  const text = typed.trim();
  const says = { id: 'says', label: t(isSyntax ? 'filters.syntax' : 'filters.says', { text }), change: { searchFilter: text } };
  const found = sure ? [...amounts, ...hits.slice(0, HITS)] : [...hits.slice(0, HITS), ...amounts];
  return isSyntax ? [says, ...found] : [...found, says];
}
