// The form that changes copies (components/card/CopyForm.jsx), apart from drawing it: which
// copies it is for, what it starts on and what of it changed. Pure.
import { COPY_FLAGS } from './cardOptions.js';
import { addedAtFromInput, addedAtInputValue } from './addedAt.js';

// "Leave each copy where it is", for copies in several places.
export const KEEP = '__keep';

const READ = {
  condition: (c) => c.condition || 'Near Mint',
  printing: (c) => c.printing || 'Normal',
  language: (c) => c.language || 'English',
  grader: (c) => c.grader || 'Raw',
  grade: (c) => String(c.grade ?? ''),
  cert_number: (c) => c.cert_number || '',
  location_id: (c) => String(c.location_id ?? ''),
  added_at: (c) => addedAtInputValue(c.added_at),
  purchase_price: (c) => String(c.purchase_price ?? ''),
  market_value: (c) => String(c.market_value ?? ''),
  notes: (c) => c.notes || '',
  ...Object.fromEntries(COPY_FLAGS.map(flag => [flag, (c) => !!Number(c[flag])])),
};

// `n` of the copies, those it disturbs least to touch: in no container first, then the
// newest. The server picks alike (backend routes/collection/edit.js).
export function pickCopies(rows, n) {
  return [...rows].sort((a, b) => (a.location_id ? 1 : 0) - (b.location_id ? 1 : 0) || b.entry_id - a.entry_id).slice(0, n);
}

// Those of the copies that are still the card they were. One moved to another printing is
// another card's, unless they all are.
export function sameCard(rows, cardId) {
  const stayed = rows.filter(row => row.card_id === cardId);
  return stayed.length ? stayed : rows;
}

// Which copies "just this one", "some", "these" and "all" are. `pool` is the ids of the
// kind that was pressed, `all` those of every copy. { ids, count }, as POST
// /collection/edit takes them: `count` of `ids`, or every one when null.
export function reachOf({ how, n }, pool, all) {
  if (how === 'all') return { ids: all, count: null };
  if (how === 'these') return { ids: pool, count: null };
  const count = how === 'some' ? Math.max(1, Math.min(n, pool.length)) : 1;
  return { ids: pool, count: count < pool.length ? count : null };
}

// What there is to choose between; one copy leaves nothing to ask.
export function reaches(pool, all) {
  if (all < 2) return [];
  return ['one', ...(pool > 2 ? ['some'] : []), ...(pool > 1 && pool < all ? ['these'] : []), 'all'];
}

// What the fields start on for these copies. A field they differ in starts empty (null for
// a flag) and is named in `mixed`.
export function formOf(copies) {
  const values = {};
  const mixed = new Set();
  for (const [field, read] of Object.entries(READ)) {
    const [first, ...rest] = copies.map(read);
    if (rest.some(v => v !== first)) {
      mixed.add(field);
      values[field] = field === 'location_id' ? KEEP : COPY_FLAGS.includes(field) ? null : '';
    } else values[field] = first;
  }
  return { values, mixed };
}

const amount = (text) => (String(text).trim() === '' ? null : parseFloat(text));

// The fields that were given another value than they started on, as the server takes them.
// One left on "Mixed" is not among them, and each copy keeps its own.
export function changesOf(touched, { values, mixed }) {
  const out = {};
  const changed = (field) => field in touched && touched[field] !== values[field] && !(mixed.has(field) && touched[field] === (field === 'location_id' ? KEEP : ''));
  for (const field of ['condition', 'printing', 'language', ...COPY_FLAGS]) if (changed(field)) out[field] = touched[field];
  for (const field of ['purchase_price', 'market_value']) if (changed(field)) out[field] = amount(touched[field]);
  if (changed('location_id')) out.location_id = touched.location_id === '' ? null : Number(touched.location_id);
  if (changed('notes')) out.notes = { mode: 'replace', text: touched.notes };
  if (changed('added_at')) {
    const when = addedAtFromInput(touched.added_at);
    if (when) out.added_at = when;
  }
  if (['grader', 'grade', 'cert_number'].some(changed)) {
    const now = { ...values, ...touched };
    out.grader = now.grader || 'Raw';
    out.grade = out.grader === 'Raw' ? null : amount(now.grade);
    if (out.grader !== 'Raw' && now.cert_number.trim()) out.cert_number = now.cert_number.trim();
  }
  return out;
}
