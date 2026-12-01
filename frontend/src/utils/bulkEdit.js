// The Edit N copies dialog's logic, apart from its screen: what the form says to
// change (as POST /api/collection/edit takes it), and what that will do to the
// copies chosen, so the dialog can say so before anything is written.
import { getPrintings } from './cardOptions.js';
import { getLanguageNamesForGame } from './languages.js';
import { addedAtFromInput } from './addedAt.js';

// The form as it starts: every field "leave as is".
export const EMPTY_FORM = Object.freeze({
  condition: '', printing: '', language: '',
  paidMode: 'leave', paid: '',
  valueMode: 'leave', value: '',
  notesMode: 'leave', notes: '',
  trade: 'leave', favorite: 'leave',
  signed: 'leave', altered: 'leave', misprint: 'leave', proxy: 'leave',
  addedAt: '',
  location: 'leave',
  tagsAdd: [], tagsRemove: [],
  grading: 'leave', grader: 'PSA', grade: '',
  version: null,
});

const FLAGS = ['signed', 'altered', 'misprint', 'proxy'];

// `changes` for the server, or null when the form changes nothing.
export function changesFromForm(form) {
  const out = {};
  if (form.condition) out.condition = form.condition;
  if (form.printing) out.printing = form.printing;
  if (form.language) out.language = form.language;
  if (form.paidMode === 'set' && form.paid !== '') out.purchase_price = Number(form.paid);
  if (form.paidMode === 'clear') out.purchase_price = null;
  if (form.valueMode === 'set' && form.value !== '') out.market_value = Number(form.value);
  if (form.valueMode === 'clear') out.market_value = null;
  if (form.notesMode === 'replace') out.notes = { mode: 'replace', text: form.notes };
  if (form.notesMode === 'append' && form.notes.trim()) out.notes = { mode: 'append', text: form.notes };
  if (form.trade !== 'leave') out.is_trade = form.trade === 'yes';
  if (form.favorite !== 'leave') out.favorite = form.favorite === 'yes';
  for (const flag of FLAGS) if (form[flag] !== 'leave') out[flag] = form[flag] === 'yes';
  if (form.addedAt) {
    const when = addedAtFromInput(form.addedAt);
    if (when) out.added_at = when;
  }
  if (form.location !== 'leave') out.location_id = form.location === 'unsorted' ? null : Number(form.location);
  if (form.tagsAdd.length) out.tags_add = form.tagsAdd;
  if (form.tagsRemove.length) out.tags_remove = form.tagsRemove;
  if (form.grading === 'raw') out.grader = 'Raw';
  if (form.grading === 'set') {
    out.grader = form.grader;
    if (form.grade !== '') out.grade = Number(form.grade);
  }
  if (form.version) out.card_id = form.version.id;
  return Object.keys(out).length ? out : null;
}

// Whether the form is something the server will refuse: a price that is not a
// number of 0 or more. Returns the field at fault or null.
export function formProblem(form) {
  const bad = (v) => v === '' || !Number.isFinite(Number(v)) || Number(v) < 0;
  if (form.paidMode === 'set' && bad(form.paid)) return 'paid';
  if (form.valueMode === 'set' && bad(form.value)) return 'value';
  return null;
}

// What `changes` will do to `rows` (the chosen copies as the grid holds them):
// { changing, skipped: { reason: n } }, counting a copy as changing when any
// field would differ, and as skipped (per reason) when its game has no such
// finish or language, or the new version is another card. Mirrors the server's
// rules (routes/collection/edit.js) closely enough to warn before applying.
// `version` is the printing a version change picked (name, printed_name).
export function previewEdit(rows, changes, { version = null } = {}) {
  const skipped = {};
  let changing = 0;
  if (!changes) return { changing: 0, skipped };
  const skip = (reason) => { skipped[reason] = (skipped[reason] || 0) + 1; };
  for (const row of rows) {
    const game = row.game || 'pokemon';
    let differs = false;
    if (changes.printing) {
      const has = getPrintings(game).some(p => p.value === changes.printing);
      if (!has) skip('printing_not_in_game');
      else if (row.printing !== changes.printing) differs = true;
    }
    if (changes.language && changes.language !== row.language) {
      if (!getLanguageNamesForGame(game).includes(changes.language)) skip('language_not_printed');
      else differs = true;
    }
    if (changes.card_id && changes.card_id !== row.card_id) {
      const names = (c) => [c.name, c.printed_name].filter(Boolean).map(n => String(n).trim().toLowerCase());
      if (!names(version || {}).some(n => names(row).includes(n))) skip('other_card');
      else differs = true;
    }
    for (const [field, value] of Object.entries(changes)) {
      if (['printing', 'language', 'card_id', 'tags_add', 'tags_remove', 'notes', 'location_id'].includes(field)) continue;
      const have = row[field];
      if (typeof value === 'boolean' ? Number(have || 0) !== (value ? 1 : 0) : String(have ?? '') !== String(value ?? '')) differs = true;
    }
    if (changes.notes) differs = true;
    if (changes.location_id !== undefined && (row.location_id ?? null) !== changes.location_id) differs = true;
    if (changes.tags_add && changes.tags_add.some(id => !(row.tag_ids || []).includes(id))) differs = true;
    if (changes.tags_remove && changes.tags_remove.some(id => (row.tag_ids || []).includes(id))) differs = true;
    if (differs) changing++;
  }
  return { changing, skipped };
}

// The finishes and languages the dialog offers for a selection that may span
// games: every game's, so nothing a copy could take is missing.
export function selectionOptions(rows) {
  const games = [...new Set(rows.map(r => r.game || 'pokemon'))];
  const printings = new Map();
  const languages = new Set();
  for (const game of games) {
    for (const p of getPrintings(game)) if (!printings.has(p.value)) printings.set(p.value, { value: p.value, game });
    for (const l of getLanguageNamesForGame(game)) languages.add(l);
  }
  return { games, printings: [...printings.values()], languages: [...languages] };
}

// One card for a version change: every chosen copy a printing of the same card
// in one game, or null (a mixed selection cannot move to one printing).
export function singleCardOf(rows) {
  if (!rows.length) return null;
  const first = rows[0];
  const key = (r) => `${r.game || 'pokemon'}|${String(r.name || '').trim().toLowerCase()}`;
  return rows.every(r => key(r) === key(first)) ? first : null;
}
