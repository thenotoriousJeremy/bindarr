// The collection's table view: which columns there are, what each shows and sorts
// by, kept apart from the screen so the sort can be tested. A row is a grid tile
// (one copy, or a stack with `stack` totals from stackCollectionRows).

const CONDITION_RANK = { 'Near Mint': 0, 'Lightly Played': 1, 'Moderately Played': 2, 'Heavily Played': 3, 'Damaged': 4 };

// What a row is worth and cost in all: a stack's totals, or one copy's own.
export function rowValue(row) {
  if (row.stack) return row.stack.value;
  return (Number(row.price_trend) || 0) * (Number(row.quantity) || 1);
}
export function rowPaid(row) {
  if (row.stack) return row.stack.paid;
  return (Number(row.purchase_price) || 0) * (Number(row.quantity) || 1);
}
// Value less cost, for rows where a price paid is known; null otherwise, so a
// card never shows its whole value as "gain" just because nothing was entered.
export function rowGain(row) {
  const known = row.stack ? row.stack.pricedPaid > 0 : Number(row.purchase_price) > 0;
  return known ? rowValue(row) - rowPaid(row) : null;
}

const numberSort = (v) => {
  const n = parseInt(String(v || '').replace(/^\D+/, ''), 10);
  return Number.isFinite(n) ? n : null;
};

// key -> { label (translation key), sort(row) -> comparable, numeric, align }
export const COLUMNS = {
  card: { label: 'table.card', sort: r => String(r.name || '').toLowerCase() },
  set: { label: 'table.set', sort: r => String(r.set_name || '').toLowerCase() },
  number: { label: 'table.number', sort: r => numberSort(r.number), numeric: true },
  rarity: { label: 'table.rarity', sort: r => String(r.rarity || '').toLowerCase() },
  finish: { label: 'card.printing', sort: r => String(r.printing || '') },
  condition: { label: 'card.condition', sort: r => CONDITION_RANK[r.condition] ?? 9 },
  language: { label: 'card.language', sort: r => String(r.language || '') },
  qty: { label: 'table.qty', sort: r => Number(r.quantity) || 1, numeric: true, align: 'right' },
  value: { label: 'table.value', sort: r => rowValue(r), numeric: true, align: 'right' },
  paid: { label: 'table.paid', sort: r => rowPaid(r), numeric: true, align: 'right' },
  gain: { label: 'table.gain', sort: r => rowGain(r), numeric: true, align: 'right' },
  container: { label: 'table.container', sort: r => String(r.location_name || '').toLowerCase() },
  added: { label: 'inspector.dateAdded', sort: r => String(r.added_at || '') },
  tags: { label: 'tags.title', sort: r => (Array.isArray(r.tag_names) ? r.tag_names.join(',').toLowerCase() : '') },
};
export const COLUMN_KEYS = Object.keys(COLUMNS);
export const DEFAULT_COLUMNS = ['card', 'set', 'number', 'finish', 'condition', 'qty', 'value', 'paid', 'gain', 'container'];

// The columns a saved list names, known ones only, the card always first.
export function readColumns(list) {
  const known = (Array.isArray(list) ? list : []).filter(k => COLUMNS[k] && k !== 'card');
  return known.length ? ['card', ...new Set(known)] : DEFAULT_COLUMNS;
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
