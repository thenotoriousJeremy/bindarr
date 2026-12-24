// Rarity, type and stage for the Pokémon cards known only from a set list.
//
// TCGdex's set list gives a card's name, number and picture and nothing else, so a
// set that was opened or scanned, but whose cards nobody added, could not be
// filtered by rarity or type. Its GraphQL endpoint answers those for a hundred cards
// at a time, where the card endpoint would take a request for each.
//
// It has no prices, so a card filled in here keeps its old timestamp: it is still
// asked for whole when somebody adds it (tcgdexApi.hydrateCard), as before.
'use strict';

const db = require('./db');
const languages = require('./utils/languages');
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

const thinSql = `game = 'pokemon' AND COALESCE(supertype, '') = '' AND id LIKE 'tcgdex-%'`;

// Fill in the cards of one set that lack their details. Returns how many it filled.
// Throws when TCGdex cannot be reached.
async function fillSet(setId, lang) {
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
      // TCGdex writes 'None' for a card with no rarity printed on it. The row said Common.
      const rarity = c.rarity && c.rarity !== 'None' ? c.rarity : null;
      await db.run(
        `UPDATE card_cache SET supertype = ?, subtypes = ?, types = ?, rarity = ? WHERE id = ? AND COALESCE(supertype, '') = ''`,
        [c.supertype, JSON.stringify(c.subtypes), JSON.stringify(c.types), rarity, c.id]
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
      filled += await fillSet(s.set_id, s.language);
      failed = 0;
    } catch (e) {
      if (++failed >= FAILURES_IN_A_ROW) throw e;
      console.warn(`Pokémon card details: ${s.set_id} (${s.language}) failed: ${e.message}`);
    }
  }
  if (filled) console.log(`Pokémon card details: filled in rarity and type for ${filled} card(s).`);
  return { filled };
}

module.exports = { fillSet, fillAll };
