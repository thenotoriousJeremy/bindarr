// Rarity, type and stage for the Pokémon cards known only from a set list.
//
// TCGdex's set list gives a card's name, number and picture and nothing else, so a
// set that was opened or scanned, but whose cards nobody added, could not be
// filtered by rarity or type. Its GraphQL endpoint answers those for a hundred cards
// at a time, where the card endpoint would take a request for each.
//
// Where TCGdex has no rarity or type either, TCGplayer's product data is read: most of
// the rarer Japanese cards get theirs there. That is the copy the price sync keeps, so
// it costs no request.
//
// 'None' is a rarity: nothing is printed on the card. A card whose rarity nobody knows
// has null.
//
// GraphQL has no prices, so a card filled in here keeps its old timestamp: it is still
// asked for whole when somebody adds it (tcgdexApi.hydrateCard), as before.
'use strict';

const db = require('./db');
const languages = require('./utils/languages');
const tcgcsv = require('./tcgcsvApi');
const tcgdexApi = require('./tcgdexApi');

const GRAPHQL_URL = 'https://api.tcgdex.net/v2/graphql';
const PAGE = 100;       // what TCGdex caps a page at, whatever is asked for
const MAX_PAGES = 20;   // more than twice its largest set
const FAILURES_IN_A_ROW = 3;

// Rarity is asked for apart from the rest: the schema says every card has one, so a
// card without comes back as null, whole.
const query = (code) => {
  const cards = `cards(filters: { id: $id }, pagination: { page: $page, count: ${PAGE} }) @locale(lang: ${JSON.stringify(code)})`;
  return `query ($id: ID!, $page: Int!) { rarities: ${cards} { id rarity } cards: ${cards} { id category types stage } }`;
};

const thinSql = `game = 'pokemon' AND (COALESCE(supertype, '') = '' OR rarity IS NULL) AND id LIKE 'tcgdex-%'`;
const lackingSql = `game = 'pokemon' AND supertype <> '' AND id LIKE 'tcgdex-%' AND COALESCE(set_id, '') <> ''
  AND (rarity IS NULL OR rarity = 'None' OR (supertype = 'Pokémon' AND COALESCE(types, '[]') IN ('[]', '')))`;

// TCGplayer's names for the rarities of Japanese cards, in the words TCGdex has for them.
const JAPANESE_RARITY = {
  'Art Rare': 'Illustration rare', 'Special Art Rare': 'Special illustration rare', 'Super Rare': 'Ultra Rare',
  'Double Rare': 'Double rare', 'Shiny Rare': 'Shiny rare', 'Shiny Secret Rare': 'Shiny Ultra Rare',
  'ACE Rare': 'ACE SPEC Rare', 'Kagayaku': 'Radiant Rare', 'Hyper Rare': 'Hyper rare',
};

// What TCGplayer knows of a set's cards that TCGdex does not. Cards are matched by set and
// number, and a number whose products disagree is left alone.
async function fillFromTcgplayer(setId, setName, language) {
  const cards = await db.all(`SELECT id, number, supertype, types, rarity FROM card_cache WHERE ${lackingSql} AND set_id = ? AND language = ?`,
    [setId, language]);
  if (!cards.length) return 0;
  const byNumber = new Map();
  try {
    const category = tcgcsv.categoryFor(language);
    const hit = tcgcsv.buildGroupMatcher({ [category]: await tcgcsv.getGroups(category) })(setId, setName, language);
    if (!hit) return 0;
    for (const p of await tcgcsv.getProducts(category, hit.group.groupId)) {
      if (!p.number) continue;
      const key = tcgcsv.normNumber(p.number);
      byNumber.set(key, [...(byNumber.get(key) || []), p]);
    }
  } catch (e) {
    if (tcgcsv.isCacheMissError(e)) return 0;   // no price data on this install yet
    throw e;
  }
  const { kindOf } = require('./pokemonTcgplayer');
  const only = (values) => { const known = [...new Set(values)]; return known.length === 1 ? known[0] : null; };
  // Japan's Ultra Rare is the gold card. English calls it a Hyper Rare since Scarlet &
  // Violet; before that, Hyper Rare was the rainbow one and gold a Secret Rare.
  const rainbow = [...byNumber.values()].flat().some(p => p.rarity === 'Hyper Rare');
  const inOurWords = (r) => {
    if (language !== 'Japanese') return r;
    if (r === 'Ultra Rare') return rainbow ? 'Secret Rare' : 'Hyper rare';
    return JAPANESE_RARITY[r] || r;
  };
  const found = [];
  for (const card of cards) {
    const products = byNumber.get(tcgcsv.normNumber(card.number)) || [];
    if (!products.length) continue;
    let { rarity, types } = card;
    if (!rarity || rarity === 'None') rarity = inOurWords(only(products.map(p => p.rarity || null))) || rarity;
    if (card.supertype === 'Pokémon' && ['[]', '', null].includes(types)) {
      types = only(products.map(p => JSON.stringify(kindOf(p).types))) || types;
    }
    if (rarity !== card.rarity || types !== card.types) found.push([rarity, types, card.id]);
  }
  if (!found.length) return 0;
  await db.withTransaction(async () => {
    for (const params of found) await db.run(`UPDATE card_cache SET rarity = ?, types = ? WHERE id = ?`, params);
  });
  return found.length;
}

// Fill in the cards of one set that lack their details. Returns how many it filled.
// Throws when TCGdex cannot be reached.
async function fillSet(setId, lang, setName = '') {
  const filled = await fillFromTcgdex(setId, lang);
  await fillFromTcgplayer(setId, setName, languages.toName(lang));
  return filled;
}

async function fillFromTcgdex(setId, lang) {
  const code = languages.toCode(lang);
  const rows = await db.all(`SELECT id FROM card_cache WHERE ${thinSql} AND set_id = ? AND language = ?`,
    [setId, languages.toName(code)]);
  const thin = new Set(rows.map(r => r.id));
  const found = [];
  for (let page = 1; thin.size && page <= MAX_PAGES; page++) {
    const { data } = await tcgdexApi.graphql(GRAPHQL_URL, { query: query(code), variables: { id: `${setId}-`, page } });
    const answer = data && data.data;
    if (!answer || !Array.isArray(answer.cards)) {
      throw new Error(`TCGdex did not answer for ${setId}: ${(data && data.errors && data.errors[0] && data.errors[0].message) || 'no cards'}`);
    }
    const rarities = new Map((answer.rarities || []).filter(Boolean).map(c => [c.id, c.rarity]));
    for (const card of answer.cards) {
      // The filter finds the id anywhere in another ('sv1-' in 'xsv1-'), so the row says
      // whether it is this set's.
      const id = card && tcgdexApi.cardId(code, card.id);
      if (!thin.has(id) || !card.category) continue;
      thin.delete(id);
      found.push({ id, ...tcgdexApi.kindOf(card), rarity: rarities.get(card.id) });
    }
    if (answer.cards.length < PAGE) break;
  }
  if (!found.length) return 0;
  await db.withTransaction(async () => {
    for (const c of found) {
      await db.run(
        `UPDATE card_cache SET supertype = ?, subtypes = ?, types = ?, rarity = ? WHERE id = ? AND (COALESCE(supertype, '') = '' OR rarity IS NULL)`,
        [c.supertype, JSON.stringify(c.subtypes), JSON.stringify(c.types), c.rarity || null, c.id]
      );
    }
  });
  return found.length;
}

// Every set that holds such cards, one after another. A few failures in a row is TCGdex
// being down: it stops there and throws, so the scheduler tries again.
async function fillAll() {
  const sets = await db.all(
    `SELECT set_id, language, COUNT(*) AS n FROM card_cache WHERE ${thinSql} AND COALESCE(set_id, '') <> '' GROUP BY set_id, language ORDER BY n DESC`
  );
  let filled = 0, failed = 0;
  for (const s of sets) {
    try {
      filled += await fillFromTcgdex(s.set_id, s.language);
      failed = 0;
    } catch (e) {
      if (++failed >= FAILURES_IN_A_ROW) throw e;
      console.warn(`Pokémon card details: ${s.set_id} (${s.language}) failed: ${e.message}`);
    }
  }
  const lacking = await db.all(`SELECT set_id, MAX(set_name) AS set_name, language FROM card_cache WHERE ${lackingSql} GROUP BY set_id, language`);
  let fromTcgplayer = 0;
  for (const s of lacking) fromTcgplayer += await fillFromTcgplayer(s.set_id, s.set_name, s.language);
  if (fromTcgplayer) console.log(`Pokémon card details: ${fromTcgplayer} card(s) completed from TCGplayer.`);
  if (filled) console.log(`Pokémon card details: filled in rarity and type for ${filled} card(s).`);
  return { filled };
}

module.exports = { fillSet, fillAll };
