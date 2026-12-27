// The collection's table view: which columns there are, what each shows and sorts
// by, kept apart from the screen so the sort can be tested. A row is a grid tile
// (one copy, or a stack with `stack` totals from stackCollectionRows).

import { hasFinishes } from './cardOptions.js';
import { langLabel } from './languages.js';

const CONDITION_RANK = { 'Near Mint': 0, 'Lightly Played': 1, 'Moderately Played': 2, 'Heavily Played': 3, 'Damaged': 4 };

const count = (row) => Number(row.quantity) || 1;

// What one copy of a row is worth, and was paid, and the difference: of a stack, what its
// copies come to on average. Copies with no price paid are left out of the last two (null
// when none has one), so a card never shows its whole worth as a gain.
export const eachValue = (row) => (row.stack ? row.stack.value / count(row) : Number(row.price_trend) || 0);
export function eachPaid(row) {
  if (row.stack) return row.stack.pricedPaid > 0 ? row.stack.paid / row.stack.pricedPaid : null;
  return Number(row.purchase_price) > 0 ? Number(row.purchase_price) : null;
}
export function eachGain(row) {
  const paid = eachPaid(row);
  if (paid == null) return null;
  return (row.stack ? row.stack.pricedValue / row.stack.pricedPaid : eachValue(row)) - paid;
}

const numberSort = (v) => {
  const n = parseInt(String(v || '').replace(/^\D+/, ''), 10);
  return Number.isFinite(n) ? n : null;
};

// key -> { label (translation key), short (the heading, where shorter), sort(row) -> comparable,
// align }, in the order they are drawn.
export const COLUMNS = {
  card: { label: 'common.name', sort: r => String(r.name || '').toLowerCase() },
  set: { label: 'panel.set', sort: r => String(r.set_name || '').toLowerCase() },
  number: { label: 'table.number', short: 'table.no', sort: r => numberSort(r.number) },
  finish: { label: 'panel.finish', sort: r => String(r.printing || '') },
  condition: { label: 'card.condition', short: 'table.cond', sort: r => CONDITION_RANK[r.condition] ?? 9 },
  container: { label: 'nav.storage', sort: r => String(r.location_name || '').toLowerCase() },
  qty: { label: 'card.quantity', short: 'table.qty', sort: count, align: 'right' },
  paid: { label: 'panel.paid', sort: eachPaid, align: 'right' },
  value: { label: 'dash.value', sort: eachValue, align: 'right' },
  gain: { label: 'table.gain', sort: eachGain, align: 'right' },
  rarity: { label: 'panel.rarity', sort: r => String(r.rarity || '').toLowerCase() },
  language: { label: 'card.language', sort: r => langLabel(r.language) },
  added: { label: 'sort.by.added_at', sort: r => String(r.added_at || '') },
  tags: { label: 'tags.title', sort: r => (Array.isArray(r.tag_names) ? r.tag_names.join(',').toLowerCase() : '') },
  notes: { label: 'nav.notes', sort: r => String(r.notes || '').toLowerCase() },
};
export const COLUMN_KEYS = Object.keys(COLUMNS);
export const DEFAULT_COLUMNS = ['card', 'set', 'number', 'finish', 'condition', 'container', 'qty', 'paid', 'value', 'gain'];

// The columns `game` has nothing for: a finish where its cards have no other, and worth
// where nobody prices them (`priced`, utils/games.js showsWorth).
export const emptyColumns = (game, priced) => [...(game && !hasFinishes(game) ? ['finish'] : []), ...(priced ? [] : ['value', 'gain'])];

// The columns a saved list names: known ones only, the card always there, in the order above.
export function readColumns(list) {
  const named = new Set(Array.isArray(list) ? list : []);
  const known = COLUMN_KEYS.filter(key => key !== 'card' && named.has(key));
  return known.length ? ['card', ...known] : DEFAULT_COLUMNS;
}

// Rows sorted by one column; a row with no value for it goes last either way.
export function sortRows(rows, { key, dir = 'asc' } = {}) {
  const column = COLUMNS[key];
  if (!column) return rows;
  const sign = dir === 'desc' ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = column.sort(a);
    const y = column.sort(b);
    const xMissing = x == null || x === '';
    const yMissing = y == null || y === '';
    if (xMissing || yMissing) return xMissing === yMissing ? 0 : (xMissing ? 1 : -1);
    if (x < y) return -sign;
    if (x > y) return sign;
    return 0;
  });
}
