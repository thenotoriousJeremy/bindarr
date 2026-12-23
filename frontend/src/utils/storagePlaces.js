// What the Storage page says about a container, from its row of GET /api/locations.
import sortSchemes from '../../../shared/sortSchemes.json' with { type: 'json' };
import { containerTypeKey, isBinderType } from './cardOptions.js';

// The head of a tile and of its square in the phone's list. Two binders side by side are
// told apart by color; every other kind has one of its own.
const BINDERS = ['#a62b1c', '#23407f', '#1c6147', '#6a3480', '#8a4b08'];
const KINDS = {
  'Toploader Binder': '#0f6c87',
  'Toploader Box': '#0f6c87',
  'Graded Slab Box': '#3b4252',
  'Deck Box': '#7a5410',
  Box: '#6b4a2b',
};
export function placeColor(location, locations) {
  if (location.type !== 'Binder') return KINDS[location.type] || '#4a5568';
  const binders = locations.filter(l => l.type === 'Binder').sort((a, b) => a.id - b.id);
  return BINDERS[Math.max(0, binders.findIndex(l => l.id === location.id)) % BINDERS.length];
}

export const fillPercent = (location) => (location.total_capacity > 0
  ? Math.min(100, Math.round((location.total_cards || 0) / location.total_capacity * 100)) : 0);

const FIELDS = ['favorite', 'name', 'price', 'set', 'number', 'printing', 'type', 'color', 'cmc', 'rarity', 'language', 'added_at', 'entry_id'];

// "By set, number", or how the owner keeps it when nothing sorts it.
export function sortText(t, location) {
  const order = location.sort_order;
  let rules = sortSchemes[order] || null;
  if (!rules && typeof order === 'string' && order.startsWith('[')) {
    try { rules = JSON.parse(order); } catch { rules = null; }
  }
  const by = [...new Set((rules || []).map(r => (r.by === 'color_identity' ? 'color' : r.by)).filter(field => FIELDS.includes(field)))];
  if (!by.length) return t(isBinderType(location.type) ? 'places.ownPockets' : 'places.ownOrder');
  if (by[0] === 'price' && rules[0].dir === 'desc') return t('places.dearest');
  return t('places.sortedBy', { fields: by.map(field => t(`places.field.${field}`)).join(', ') });
}

// "Binder, 20 pages of 9". Pages of several sizes are only counted.
export function kindText(t, location) {
  const key = containerTypeKey(location.type);
  const kind = key ? t(`container.type.${key}`) : location.type;
  const count = location.compartment_count || 0;
  if (!count) return kind;
  const each = (location.total_capacity || 0) / count;
  const part = isBinderType(location.type) ? 'pages' : 'rows';
  return Number.isInteger(each) ? t(`places.${part}Of`, { kind, count, each }) : t(`places.${part}`, { kind, count });
}
