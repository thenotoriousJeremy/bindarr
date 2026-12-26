import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bulkResultKey, bulkResultText } from './bulkResult.js';
import { translate } from './translate.js';

const en = JSON.parse(readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));
const tEn = (key, vars) => translate(en, en, 'en', key, vars);
// A German reader with no translation for these yet still gets English, never the
// server's sentence.
const tDe = (key, vars) => translate({}, en, 'de', key, vars);

test('counted actions are phrased here, with plural forms', () => {
  assert.equal(bulkResultText(tEn, 'delete', null, { message: 'Deleted 1 card(s)', affected: 1, trash_batch: 'b' }), '1 card deleted');
  assert.equal(bulkResultText(tEn, 'delete', null, { message: 'Deleted 3 card(s)', affected: 3 }), '3 cards deleted');
  assert.equal(bulkResultText(tEn, 'trade', null, { message: 'Updated 2 card(s)', affected: 2 }), '2 cards marked for trade');
  assert.equal(bulkResultText(tEn, 'untrade', null, { message: 'Updated 1 card(s)', affected: 1 }), '1 card no longer for trade');
  assert.equal(bulkResultText(tEn, 'condition', 'Near Mint', { affected: 4 }), 'Condition changed on 4 cards');
  assert.equal(bulkResultText(tEn, 'printing', 'Holofoil', { affected: 1 }), 'Finish changed on 1 card');
  assert.equal(bulkResultText(tEn, 'language', 'German', { affected: 2 }), 'Language changed on 2 cards');
  assert.equal(bulkResultText(tEn, 'added_at', '2024-03-09T18:30:00.000Z', { message: 'Set the date added on 3 card(s)', affected: 3 }), 'Date changed on 3 cards');
  assert.equal(bulkResultText(tEn, 'add_to_deck', '7', { message: 'Added 5 card(s) to deck', affected: 5, rejected: 0 }), '5 cards added to the deck');
});

test('list_type is no longer phrased here: the Wishlist is a list now, not a move', () => {
  // Only an older app sends it; the server answers what it did (cards on the
  // Wishlist, copies in the trash) in its own words.
  const moved = { message: 'Put 1 card(s) on your wishlist; 1 copy moved to the trash', affected: 1, wishlisted: 1, trash_batch: 'b' };
  assert.equal(bulkResultKey('list_type', 'wishlist', moved), null);
  assert.equal(bulkResultText(tEn, 'list_type', 'wishlist', moved), moved.message);
  assert.equal(en['bulk.result.movedToWishlist.one'], undefined, 'the old phrasing is gone from en.json');
});

test('a move says so when it takes copies out, and unlinking a sealed unit is a count', () => {
  assert.equal(bulkResultText(tEn, 'move', null, { message: 'Moved 2 card(s)', affected: 2, previous: [] }), '2 cards moved to Unsorted');
  assert.equal(bulkResultText(tEn, 'move', '12', { message: 'Moved 1 card(s)', affected: 1, container_full: false }), '1 card moved');
  assert.equal(bulkResultText(tEn, 'set_sealed_unit', null, { message: 'Linked 3 card(s) to the sealed unit', affected: 3 }), '3 cards unlinked from their sealed product');
});

test("what only the server can say is left in the server's words", () => {
  const partialDeck = { message: 'Added 2 card(s). Cannot have more than 4 copies of Sol Ring.', affected: 2, rejected: 1 };
  assert.equal(bulkResultText(tEn, 'add_to_deck', '7', partialDeck), partialDeck.message);
  const full = { message: 'Moved 3 card(s); 2 did not fit because the container is full', affected: 3, container_full: true };
  assert.equal(bulkResultText(tEn, 'move', '12', full), full.message);
  const split = { message: 'Split $12.00 across 3 card(s) (by value)', affected: 3 };
  assert.equal(bulkResultText(tEn, 'purchase_split', { total: 12 }, split), split.message);
  const link = { message: 'Linked 3 card copy/copies; allocated $4.99 across the opened pack', affected: 3 };
  assert.equal(bulkResultText(tEn, 'set_sealed_unit', '9', link), link.message);
  assert.equal(bulkResultText(tEn, 'link_sealed_unit', { unit_id: 9, total: 5 }, { message: 'Linked…', affected: 2 }), 'Linked…');
  assert.equal(bulkResultText(tEn, 'some_future_action', null, { message: 'Did a thing', affected: 1 }), 'Did a thing');
  assert.equal(bulkResultText(tEn, 'move', '12', { message: 'Moved 1, skipped 1', affected: 1, skipped: 1 }), 'Moved 1, skipped 1');
  // A container's rules refused some cards (they stay where they were): the
  // count of what moved alone would hide that.
  const refused = { message: 'Moved 2 card(s); 1 left where it was: the container does not take that card', affected: 2, rule_rejected: 1 };
  assert.equal(bulkResultText(tEn, 'move', '12', refused), refused.message);
});

test('an answer with no count or message still says something', () => {
  assert.equal(bulkResultKey('delete', null, {}), null);
  assert.equal(bulkResultText(tEn, 'delete', null, {}), en['common.done']);
  assert.equal(bulkResultText(tEn, 'delete', null, null), en['common.done']);
  assert.equal(bulkResultText(tEn, 'list_type', 'binder', { message: 'Moved', affected: 1 }), 'Moved');
});

test('the phrasing follows the interface language, not the server', () => {
  // Untranslated keys fall back to English per key; the server's sentence is not used.
  assert.equal(bulkResultText(tDe, 'delete', null, { message: 'Deleted 2 card(s)', affected: 2 }), '2 cards deleted');
});
