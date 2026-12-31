// English Pokémon sets that are here twice: TCGdex's, with next to no pictures or
// prices, and the one written from TCGplayer (pokemonTcgplayer.js) under a name or code
// that buildGroupMatcher does not take for the same set.
//
// TCGplayer's is the one shown, in the set lists and the search. TCGdex's comes back by
// itself as soon as somebody has a card of it, or the other one is not there.
//
// Checked by hand, card for card, not matched by a rule: Base Set and its Shadowless
// printing have the same cards too, and are two sets.
'use strict';

const db = require('../db');
const pokemonProvider = require('./pokemonProvider');

const TWINS = {
  '2011bw': 'tcgp-en-m11', '2012bw': 'tcgp-en-m12', '2014xy': 'tcgp-en-m14', '2015xy': 'tcgp-en-m15',
  '2016xy': 'tcgp-en-m16', '2017sm': 'tcgp-en-m17', '2018sm': 'tcgp-en-m18', '2019sm': 'tcgp-en-m19',
  '2021swsh': 'tcgp-en-m21', '2022swsh': 'tcgp-en-m22', '2023sv': 'tcgp-en-m23', '2024sv': 'tcgp-en-m24',
  swsh9tg: 'tcgp-en-brstg', swsh10tg: 'tcgp-en-asrtg', swsh11tg: 'tcgp-en-lortg', swsh12tg: 'tcgp-en-sittg',
  'swsh12.5gg': 'tcgp-en-crzgg', 'swsh4.5sv': 'tcgp-en-shfsv', 'sm7.5': 'tcgp-en-drm', 'sm3.5': 'tcgp-en-shl',
  cel25cc: 'tcgp-en-ccc', '30th-c': 'tcgp-en-g24837',
};
// TCGdex counts these reprints 1, 2, 3 and TCGplayer keeps each one's old number, so a
// number of the one set is another card in the other.
const RENUMBERED = new Set(['cel25cc', '30th-c']);

const HELD_IN = ['collection', 'collection_trash', 'card_list_items', 'deck_cards', 'planned_pockets'];
const marks = (list) => list.map(() => '?').join(',');

// The sets not to show now: TCGdex's id -> the id of the one that stands for it.
async function hiddenSets() {
  if (await pokemonProvider.providerFor('en') !== pokemonProvider.TCGDEX) return new Map();
  const others = Object.values(TWINS);
  const here = new Set((await db.all(
    `SELECT DISTINCT set_id FROM card_cache
      WHERE set_id IN (${marks(others)}) AND set_id IN (SELECT id FROM sets WHERE game = 'pokemon')`, others
  )).map(r => r.set_id));
  const pairs = Object.entries(TWINS).filter(([, other]) => here.has(other));
  if (!pairs.length) return new Map();
  const held = new Set((await db.all(
    `SELECT DISTINCT set_id FROM card_cache
      WHERE set_id IN (${marks(pairs)}) AND game = 'pokemon' AND language = 'English'
        AND id IN (${HELD_IN.map(table => `SELECT card_id FROM ${table}`).join(' UNION ALL ')})`, pairs.map(([id]) => id)
  )).map(r => r.set_id));
  return new Map(pairs.filter(([id]) => !held.has(id)));
}

module.exports = { hiddenSets, TWINS, RENUMBERED };
