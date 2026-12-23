// The Edit N copies dialog's logic, apart from its screen: what the form says to
// change (as POST /api/collection/edit takes it), and what that will do to the
// copies chosen, so the dialog can say so before anything is written.
import { getPrintings } from './cardOptions.js';
import { getLanguageNamesForGame } from './languages.js';
import { addedAtFromInput } from './addedAt.js';

// The form as it starts, with nothing filled in: every copy keeps what it has.
export const EMPTY_FORM = Object.freeze({
  condition: '', printing: '', language: '',
  paidMode: 'each', paid: '',      // each, or in all: 'weighted' (by worth) or 'equal'; 'none' clears it
  valueMode: 'set', value: '',     // or 'market', the market price again
  notesMode: 'append', notes: '',  // or 'replace', where nothing written leaves no note
  flags: {},                       // { is_trade: true, … }, the ones that were changed
  addedAt: '',
  tagsAdd: [], tagsRemove: [],
  grader: '', grade: '',
  version: null,
});

// What the copies have of a flag as the form stands: true, false, or null where they differ.
export function flagNow(rows, form, flag) {
  if (flag in form.flags) return form.flags[flag];
  const on = rows.filter(row => Number(row[flag])).length;
  return on === rows.length ? true : on ? null : false;
}

// The form after a flag was pressed. Back to what every copy has, it changes nothing.
export function flagPressed(rows, form, flag) {
  const flags = { ...form.flags };
  delete flags[flag];
  const next = !flagNow(rows, form, flag);
  if (flagNow(rows, { flags }, flag) !== next) flags[flag] = next;
  return { flags };
}

// `changes` for the server, or null when the form changes nothing.
export function changesFromForm(form) {
  const out = {};
  if (form.condition) out.condition = form.condition;
  if (form.printing) out.printing = form.printing;
  if (form.language) out.language = form.language;
  if (form.paidMode === 'none') out.purchase_price = null;
  else if (form.paid !== '' && form.paidMode === 'each') out.purchase_price = Number(form.paid);
  else if (form.paid !== '') out.purchase_split = { total: Number(form.paid), method: form.paidMode };
  if (form.valueMode === 'set' && form.value !== '') out.market_value = Number(form.value);
  if (form.valueMode === 'market') out.market_value = null;
  if (form.notesMode === 'replace') out.notes = { mode: 'replace', text: form.notes };
  if (form.notesMode === 'append' && form.notes.trim()) out.notes = { mode: 'append', text: form.notes };
  Object.assign(out, form.flags);
  if (form.addedAt) {
    const when = addedAtFromInput(form.addedAt);
    if (when) out.added_at = when;
  }
  if (form.tagsAdd.length) out.tags_add = form.tagsAdd;
  if (form.tagsRemove.length) out.tags_remove = form.tagsRemove;
  if (form.grader) out.grader = form.grader;
  if (form.grader && form.grader !== 'Raw' && form.grade !== '') out.grade = Number(form.grade);
  if (form.version) out.card_id = form.version.id;
  return Object.keys(out).length ? out : null;
}

// Whether the form is something the server will refuse: a price that is not a
// number of 0 or more. Returns the field at fault or null.
export function formProblem(form) {
  const bad = (v) => v !== '' && !(Number(v) >= 0 && Number.isFinite(Number(v)));
  if (form.paidMode !== 'none' && bad(form.paid)) return 'paid';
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
      if (['printing', 'language', 'card_id', 'tags_add', 'tags_remove', 'notes', 'purchase_split'].includes(field)) continue;
      const have = row[field];
      if (typeof value === 'boolean' ? Number(have || 0) !== (value ? 1 : 0) : String(have ?? '') !== String(value ?? '')) differs = true;
    }
    if (changes.notes || changes.purchase_split) differs = true;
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
