// The English card's picture for a Spanish, Portuguese, French, Italian or German Pokémon
// card TCGdex has none of.
//
// These are one release printed in several languages, and TCGdex numbers it once: base3-18
// is Ditto in all of them, with the same art. (Asia's sets are others.)
// The card says whose picture it shows (frontend marketplaceLinks.pictureOf), and one of
// its own takes its place when the card is next read from TCGdex and it has one.
'use strict';

const db = require('./db');
const languages = require('./utils/languages');
const { normNumber } = require('./tcgcsvApi');
const { TWINS, RENUMBERED } = require('./utils/twinSets');
const tcgplayer = require('./pokemonTcgplayer');

const CODES = ['es', 'pt', 'fr', 'it', 'de'];
const borrows = (code) => CODES.includes(code);
const PREFIX = 'tcgdex-en-';

// id -> picture, of every English card in these sets that has one: from the list of
// TCGdex's cards, then from the cards kept here, which may have TCGplayer's.
async function englishOf(ids) {
  const wanted = JSON.stringify(ids);
  const rows = await db.all(
    `SELECT ref AS id, image_url FROM card_name_list
      WHERE game = 'pokemon' AND language = 'English' AND COALESCE(image_url, '') <> '' AND ref IN (SELECT value FROM json_each(?))
     UNION ALL
     SELECT id, image_url FROM card_cache WHERE COALESCE(image_url, '') <> '' AND id IN (SELECT value FROM json_each(?))`, [wanted, wanted]
  );
  const out = new Map();
  for (const r of rows) if (!out.has(r.id)) out.set(r.id, r.image_url);
  return out;
}

// number -> picture in the TCGplayer set that is this one (twinSets.js): TCGdex has no
// English pictures of these either. A number two cards share is left out.
async function twinOf(setId) {
  const id = String(setId || '').toLowerCase();
  const out = new Map();
  if (!TWINS[id] || RENUMBERED.has(id)) return out;
  for (const r of await db.all(`SELECT number, image_url FROM card_cache WHERE set_id = ?`, [TWINS[id]])) {
    const number = normNumber(r.number);
    out.set(number, out.has(number) ? '' : r.image_url);
  }
  return out;
}

// id -> TCGplayer's picture of these English cards, for those TCGdex has no picture of in
// any language: the last promos of each era. By their English names, which tell the
// versions sold under one number apart.
async function soldAs(cards) {
  const wanted = JSON.stringify(cards.map(c => c.id));
  const names = new Map((await db.all(
    `SELECT id, name FROM card_cache WHERE id IN (SELECT value FROM json_each(?))
     UNION ALL
     SELECT ref, name FROM card_name_list WHERE game = 'pokemon' AND language = 'English' AND ref IN (SELECT value FROM json_each(?))`, [wanted, wanted]
  )).map(r => [r.id, r.name]));
  return tcgplayer.englishArt(cards.map(c => ({ ...c, name: names.get(c.id) || '' })));
}

// Gives those of `cards` that have no picture the English one, in place, and answers them.
// `list` reads TCGdex's English cards, for an install that has not looked at them yet.
async function lendPictures(cards, code, list = null) {
  const key = (card) => card.id || card.ref;
  const bare = borrows(code) ? cards.filter(c => !c.image_url && String(key(c)).startsWith(`tcgdex-${code}-`)) : [];
  if (!bare.length) return [];
  const english = (card) => PREFIX + key(card).slice(`tcgdex-${code}-`.length);
  const pictures = await englishOf(bare.map(english));
  if (list && !(await db.get(`SELECT 1 FROM card_name_list WHERE game = 'pokemon' AND language = 'English' LIMIT 1`))) {
    // Without them the cards are as they were: no reason to lose the list they are in.
    const cards = await list().catch((e) => { console.warn(`English card pictures: ${e.message}`); return []; });
    for (const c of cards) if (c.image_url && !pictures.has(c.ref)) pictures.set(c.ref, c.image_url);
  }
  const twins = new Map();
  for (const card of bare) {
    if (!twins.has(card.set_id)) twins.set(card.set_id, await twinOf(card.set_id));
    card.image_url = pictures.get(english(card)) || twins.get(card.set_id).get(normNumber(card.number)) || card.image_url;
  }
  const still = bare.filter(c => !c.image_url);
  const sold = await soldAs(still.map(c => ({ id: english(c), number: c.number, set_id: c.set_id })));
  for (const card of still) card.image_url = sold.get(english(card)) || card.image_url;
  return bare.filter(c => c.image_url);
}

// The same for the cards already kept here: all of a language's, or one just added. The
// list of the language's cards has been through lendPictures, so what it says comes first:
// the English cards are here only where somebody searches in English too.
async function fillPictures(code, cardId = null) {
  if (!borrows(code)) return 0;
  const bare = await db.all(
    `SELECT id, set_id, number, (SELECT l.image_url FROM card_name_list l
        WHERE l.game = 'pokemon' AND l.language = ? AND l.ref = card_cache.id) AS image_url
       FROM card_cache WHERE id LIKE ? AND COALESCE(image_url, '') = ''${cardId ? ' AND id = ?' : ''}`,
    [languages.toName(code), `tcgdex-${code}-%`, ...(cardId ? [cardId] : [])]
  );
  await lendPictures(bare, code);
  const lent = bare.filter(c => c.image_url);
  if (!lent.length) return 0;
  await db.withTransaction(async () => {
    for (const c of lent) await db.run(`UPDATE card_cache SET image_url = ? WHERE id = ? AND COALESCE(image_url, '') = ''`, [c.image_url, c.id]);
  });
  return lent.length;
}

module.exports = { borrows, lendPictures, fillPictures };
