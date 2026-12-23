import test from 'node:test';
import assert from 'node:assert/strict';
import { costBuckets, deckStatus, decksShown, outPlan, usualLands } from './deckView.js';

test('where a deck stands', () => {
  const deck = { game: 'mtg', format: 'Modern', total_cards: 60, target_size: 60, short_count: 0 };
  assert.equal(deckStatus(deck), 'ready');
  assert.equal(deckStatus({ ...deck, short_count: 2 }), 'short');
  assert.equal(deckStatus({ ...deck, total_cards: 41 }), 'unfinished');
  assert.equal(deckStatus({ ...deck, rule_problems: 1 }), 'rules');
  assert.equal(deckStatus({ ...deck, short_count: 2, checked_out: 1 }), 'out');
  assert.equal(deckStatus({ ...deck, short_count: undefined }), null);
});

test('decks are found, filtered and sorted', () => {
  const decks = [
    { id: 1, name: 'Burn', game: 'mtg', format: 'Modern', total_cards: 60, target_size: 60, short_count: 0, created_at: '2026-01-01' },
    { id: 2, name: 'Angels', description: 'burn them all', game: 'mtg', format: 'Modern', total_cards: 10, target_size: 60, short_count: 0, created_at: '2026-01-02' },
  ];
  const ids = (find) => decksShown(decks, find).map(d => d.id);
  assert.deepEqual(ids(), [2, 1]);
  assert.deepEqual(ids({ sort: 'name_asc' }), [2, 1]);
  assert.deepEqual(ids({ sort: 'cards_desc' }), [1, 2]);
  assert.deepEqual(ids({ term: 'burn' }), [2, 1]);
  assert.deepEqual(ids({ status: 'ready' }), [1]);
});

test('the cost curve leaves out lands, the sideboard and an empty zero', () => {
  const cards = [
    { cmc: 1, quantity: 4, subtypes: ['Instant'] },
    { cmc: 7, quantity: 1, subtypes: ['Creature'] },
    { cmc: 0, quantity: 20, subtypes: ['Land'] },
    { cmc: 1, quantity: 2, subtypes: ['Instant'], board: 'side' },
  ];
  assert.deepEqual(costBuckets(cards, 'mtg').map(b => `${b.label}:${b.count}`), ['1:4', '2:0', '3:0', '4:0', '5+:1']);
  assert.deepEqual(costBuckets([], 'mtg'), []);
});

test('the take-out list is by place, copies in one slot as one row', () => {
  const at = (entry_id, position, extra) => ({ entry_id, position, location_id: 2, location_name: 'Box', compartment_id: 5, take: 1, ...extra });
  const plan = outPlan([
    { card_id: 'a', card_name: 'A', required: 4, found: 3, missing: 1, locations: [
      at(1, 1000), at(2, 1001), { entry_id: 3, take: 1, location_id: null, location_name: 'Loose' },
    ] },
  ]);
  assert.deepEqual(plan.places.map(p => [p.name, p.count, p.rows.length]), [['Box', 2, 1], ['Loose', 1, 1]]);
  assert.deepEqual(plan.places[0].rows[0].parts.map(p => p.entry_id), [1, 2]);
  assert.deepEqual(plan.missing, [{ card_id: 'a', name: 'A', count: 1 }]);
  assert.deepEqual([plan.total, plan.found], [4, 3]);
});

test('the usual number of lands in a hand', () => {
  assert.equal(usualLands(60, 24), 3);
  assert.equal(usualLands(40, 0), 0);
});
