import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_FORM, changesFromForm, formProblem, previewEdit, selectionOptions, singleCardOf } from './bulkEdit.js';

const row = (entry_id, extra = {}) => ({
  entry_id, card_id: 'mtg-a', name: 'Sol Ring', game: 'mtg', condition: 'Near Mint', printing: 'Normal', language: 'English',
  is_trade: 0, favorite: 0, tag_ids: [], location_id: null, ...extra,
});

test('an untouched form changes nothing', () => {
  assert.equal(changesFromForm(EMPTY_FORM), null);
});

test('each field becomes what the edit endpoint takes', () => {
  const changes = changesFromForm({
    ...EMPTY_FORM, condition: 'Lightly Played', printing: 'Holofoil', paidMode: 'set', paid: '2.50', valueMode: 'clear',
    notesMode: 'append', notes: 'binder 2', trade: 'yes', proxy: 'no', location: 'unsorted', tagsAdd: [3], grading: 'raw',
  });
  assert.deepEqual(changes, {
    condition: 'Lightly Played', printing: 'Holofoil', purchase_price: 2.5, market_value: null,
    notes: { mode: 'append', text: 'binder 2' }, is_trade: true, proxy: false, location_id: null, tags_add: [3], grader: 'Raw',
  });
  assert.equal(changesFromForm({ ...EMPTY_FORM, notesMode: 'append', notes: '  ' }), null, 'an empty line adds nothing');
  assert.deepEqual(changesFromForm({ ...EMPTY_FORM, location: '7' }), { location_id: 7 });
});

test('a price that is not a number of 0 or more is a problem', () => {
  assert.equal(formProblem({ ...EMPTY_FORM, paidMode: 'set', paid: '-1' }), 'paid');
  assert.equal(formProblem({ ...EMPTY_FORM, valueMode: 'set', value: '' }), 'value');
  assert.equal(formProblem({ ...EMPTY_FORM, paidMode: 'set', paid: '0' }), null);
});

test('the preview counts what will change and what will be skipped', () => {
  const rows = [row(1), row(2, { printing: 'Holofoil' }), row(3, { game: 'pokemon', card_id: 'pk-1', name: 'Pikachu' })];
  const foil = previewEdit(rows, { printing: 'Holofoil' });
  assert.deepEqual(foil, { changing: 2, skipped: {} }, 'one is already foil; a Pokémon card has Holofoil too');
  const reverse = previewEdit(rows, { printing: 'Reverse Holofoil' });
  assert.deepEqual(reverse, { changing: 1, skipped: { printing_not_in_game: 2 } }, 'no Magic card is a reverse holo');
  const version = previewEdit(rows, { card_id: 'mtg-b' }, { version: { name: 'Sol Ring' } });
  assert.deepEqual(version, { changing: 2, skipped: { other_card: 1 } });
  assert.equal(previewEdit(rows, { is_trade: false }).changing, 0, 'already not for trade');
  assert.equal(previewEdit(rows, { tags_remove: [5] }).changing, 0, 'no copy carries the tag');
});

test('options span the games chosen; a version change needs one card', () => {
  const rows = [row(1), row(2, { game: 'pokemon', name: 'Pikachu' })];
  const { printings, games } = selectionOptions(rows);
  assert.deepEqual(games, ['mtg', 'pokemon']);
  assert.ok(printings.some(p => p.value === 'Etched') && printings.some(p => p.value === 'Reverse Holofoil'));
  assert.equal(singleCardOf(rows), null);
  assert.equal(singleCardOf([row(1), row(2, { card_id: 'mtg-a2' })]).name, 'Sol Ring', 'two printings of one card');
});
