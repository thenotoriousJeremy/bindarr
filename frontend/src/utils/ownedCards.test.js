import test from 'node:test';
import assert from 'node:assert';
import { ownedCardsUrl, groupOwnedCards, PICKER_FIELDS } from '../components/deck/ownedCards.js';

test('browsing the collection asks for the short form of one game', () => {
  assert.strictEqual(ownedCardsUrl('mtg'), '/api/collection?game=mtg&fields=grid');
});

test('copies of one card are one result that counts them all', () => {
  const [card, other] = groupOwnedCards([
    { card_id: 'a', quantity: 1, name: 'Bolt', oracle_text: 'Deals 3.', rarity: 'uncommon' },
    { card_id: 'b', quantity: 1, name: 'Shock' },
    { card_id: 'a', quantity: 2, name: 'Bolt' },
  ]);
  assert.strictEqual(card.id, 'a');
  assert.strictEqual(card.owned_qty, 3);
  assert.strictEqual(card.name, 'Bolt');
  assert.strictEqual(card.rarity, 'uncommon');
  assert.strictEqual(card.oracle_text, 'Deals 3.');
  assert.strictEqual(other.owned_qty, 1);
});

test('the picker reads no field that PICKER_FIELDS does not name', () => {
  const read = new Set();
  const row = new Proxy({ card_id: 'a', quantity: 1 }, { get: (target, key) => { read.add(key); return target[key]; } });
  groupOwnedCards([row]);
  assert.deepStrictEqual([...read].filter((key) => !PICKER_FIELDS.includes(key)), []);
});
