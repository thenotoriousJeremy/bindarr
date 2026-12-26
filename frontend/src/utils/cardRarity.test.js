// Rarity tiers and badge labels across the three games.
// Run: `node --test src/utils/cardRarity.test.js`
import test from 'node:test';
import assert from 'node:assert/strict';
import { getRarityTier, getRarityBadgeLabel, getRarityRank } from './cardRarity.js';

test('Pokémon rarities keep their tiers', () => {
  assert.equal(getRarityTier('Common'), 'common');
  assert.equal(getRarityTier('Uncommon'), 'uncommon');
  assert.equal(getRarityTier('Rare Holo'), 'rare');
  assert.equal(getRarityTier('Special Illustration Rare'), 'top');
  assert.equal(getRarityBadgeLabel('Double Rare'), 'DR');
});

test("Magic's mythic is top tier, not common", () => {
  assert.equal(getRarityTier('Mythic'), 'top');
  assert.equal(getRarityBadgeLabel('Mythic'), 'MYTHIC');
  assert.equal(getRarityTier('Rare'), 'rare');
});

test("Lorcana's top rarities are top tier with their own labels", () => {
  for (const [rarity, label] of [['Legendary', 'LEG'], ['Enchanted', 'ENCH'], ['Epic', 'EPIC'], ['Iconic', 'ICONIC']]) {
    assert.equal(getRarityTier(rarity), 'top', rarity);
    assert.equal(getRarityBadgeLabel(rarity), label, rarity);
  }
  assert.equal(getRarityTier('Super Rare'), 'rare');
  assert.equal(getRarityBadgeLabel('Super Rare'), 'RARE');
});

test("Gundam's Legend Rare is top tier, labelled as Gundam prints it", () => {
  assert.equal(getRarityTier('Legend Rare'), 'top');
  assert.equal(getRarityBadgeLabel('Legend Rare'), 'LR');
  assert.equal(getRarityTier('Rare'), 'rare');
});

// One Piece's cards and Gundam's special printings come with codes, not words. They
// held none of the words looked for, so a Secret Rare had no border and said COM.
test("One Piece's codes have the tier of the rarity they stand for", () => {
  const tiers = { C: 'common', UC: 'uncommon', R: 'rare', SR: 'rare', L: 'rare', PR: 'rare', SEC: 'top', TR: 'top' };
  for (const [code, tier] of Object.entries(tiers)) {
    assert.equal(getRarityTier(code), tier, code);
    assert.equal(getRarityBadgeLabel(code), code, 'a code is its own label');
  }
});

test("Gundam's plus printings are top tier, a common's too", () => {
  for (const code of ['C+', 'C++', 'U+', 'R+', 'LR+', 'LR++']) {
    assert.equal(getRarityTier(code), 'top', code);
    assert.equal(getRarityBadgeLabel(code), code, code);
  }
});

test('only a whole value is a code', () => {
  assert.equal(getRarityTier('Special'), 'common');
  assert.equal(getRarityBadgeLabel('Rare'), 'RARE');
  for (const nothing of ['', null, undefined, '+', 'constructor']) assert.equal(getRarityTier(nothing), 'common', String(nothing));
});

test("Flesh and Blood's top rarities have their own labels", () => {
  for (const [rarity, label] of [['Majestic', 'MAJ'], ['Fabled', 'FABLED'], ['Marvel', 'MARVEL']]) {
    assert.equal(getRarityTier(rarity), 'top', rarity);
    assert.equal(getRarityBadgeLabel(rarity), label, rarity);
  }
});

test("Riftbound's Showcase is top tier with its own label", () => {
  assert.equal(getRarityTier('Showcase'), 'top');
  assert.equal(getRarityBadgeLabel('Showcase'), 'SHOW');
  assert.equal(getRarityTier('Epic'), 'top');
});

// The sort rank is shared/cardSort.mjs, the table the backend files by. Lorcana's
// and Riftbound's top rarities used to have no rank at all, so they sorted below
// Common, and Super Rare read as plain Rare.
test('rarity ranks put Lorcana and Riftbound rarities in order', () => {
  const byRank = (list) => [...list].sort((a, b) => getRarityRank(b) - getRarityRank(a));
  assert.deepEqual(byRank(['Common', 'Legendary', 'Super Rare', 'Enchanted', 'Rare', 'Iconic', 'Epic', 'Uncommon']),
    ['Iconic', 'Enchanted', 'Epic', 'Legendary', 'Super Rare', 'Rare', 'Uncommon', 'Common']);
  assert.deepEqual(byRank(['Rare', 'Common', 'Showcase', 'Uncommon', 'Epic']), ['Showcase', 'Epic', 'Rare', 'Uncommon', 'Common']);
  assert.ok(getRarityRank('Common') > getRarityRank('Something Unknown'), 'an unknown rarity still sorts before Common');
  assert.deepEqual(byRank(['C', 'SEC', 'L', 'UC', 'SR', 'R']), ['SEC', 'SR', 'L', 'R', 'UC', 'C'], "One Piece's codes too");
});
