// Custom cards: cards of a game no provider covers, typed in by the people who
// own them (#221, #212). The provider surface utils/cardApi hands the search and
// the add routes, with no network behind it: card_cache IS the catalogue, and
// routes/customCards.js is what writes to it.
//
// A set is just the name typed. Its id is derived from the name alone, so the
// same name is the same set however it is capitalised or spaced.
const crypto = require('crypto');
const db = require('./db');
const { cacheNormalizedCards } = require('./utils/cardCache');
const { parseCardRow } = require('./utils/priceHelpers');
const { parseSetList, setSqlFilter } = require('./utils/setQuery');
const cardSearchSql = require('./utils/cardSearchSql');

const GAME = 'custom';

// What two spellings of one name, set or number have in common.
const fold = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

// `custom-<slug>-<hash>`. The slug is for people reading an export; the hash is
// what tells sets apart. A name with no Latin letters has no slug at all
// ('遊戯王'), and two names can share one ('Set 1-A', 'Set 1A'). The slug has no
// hyphens of its own because set ids are compared with punctuation removed
// (utils/setCatalogueMatch).
function setIdFor(setName) {
  const key = fold(setName);
  const slug = key.normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 24);
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);
  return ['custom', slug, hash].filter(Boolean).join('-');
}

// The `sets` row of a custom set, brought in line with the cards it holds. The
// set page's stored listing is dropped, so a new card shows there at once
// instead of after the listing's three days.
async function syncSet(setId) {
  const { n, name } = await db.get(
    `SELECT COUNT(*) AS n, MIN(set_name) AS name FROM card_cache WHERE game = ? AND set_id = ?`, [GAME, setId]
  );
  await db.run(`DELETE FROM set_listings WHERE game = ? AND set_id = ?`, [GAME, setId]);
  if (!n) {
    await db.run(`DELETE FROM sets WHERE game = ? AND id = ?`, [GAME, setId]);
    return;
  }
  await db.run(
    `INSERT INTO sets (id, name, printed_total, total, release_date, game) VALUES (?, ?, ?, ?, '', ?)
     ON CONFLICT(id) DO UPDATE SET printed_total = excluded.printed_total, total = excluded.total`,
    [setId, name, n, n, GAME]
  );
}

// The spelling a set already has, so a second card typed "altered: beyond the
// gates" does not rename it on screen.
async function setNameFor(setId, typed) {
  const row = await db.get(`SELECT name FROM sets WHERE game = ? AND id = ?`, [GAME, setId]);
  return row ? row.name : typed;
}

// The card of this set with this name and number, or null.
async function findCard({ set_name, set_id, name, number }) {
  const id = set_name ? setIdFor(set_name) : String(set_id || '');
  const rows = await db.all(
    `SELECT * FROM card_cache WHERE game = ? AND (set_id = ? OR set_id = ?)`, [GAME, id, `custom-${id}`]
  );
  const hit = rows.find(r => fold(r.name) === fold(name) && fold(r.number) === fold(number));
  return hit ? parseCardRow(hit) : null;
}

// Write one card, new or edited. `card` is already validated (routes/customCards).
async function saveCard(card) {
  await cacheNormalizedCards([{
    ...card,
    supertype: card.type,
    types: card.type ? [card.type] : [],
    price_currency: 'USD',
  }], GAME);
  // card_cache's writer calls a blank rarity "Common"; here blank means blank.
  if (!card.rarity) await db.run(`UPDATE card_cache SET rarity = '' WHERE id = ?`, [card.id]);
}

async function getCardById(id) {
  const row = await db.get(`SELECT * FROM card_cache WHERE id = ? AND game = ?`, [id, GAME]);
  return row ? parseCardRow(row) : null;
}

async function getCardsBySet(setId) {
  const rows = await db.all(
    `SELECT * FROM card_cache WHERE game = ? AND set_id = ? ORDER BY CAST(number AS INTEGER), number, name`,
    [GAME, setId]
  );
  return rows.map(parseCardRow);
}

// Every language at once: these are the only copies of these cards there are.
async function searchCards({
  name = '', number = '', set = '', scope = 'database', userId = null, page = 1, limit = 60,
} = {}) {
  const offset = (Math.max(1, page) - 1) * limit;
  const setList = parseSetList(set);
  if (scope === 'collection') {
    if (!userId) return { cards: [], total: 0 };
    const { sql, params } = cardSearchSql.collectionQuery(GAME, { userId, name, number, setList, limit, offset });
    return { cards: (await db.all(sql, params)).map(parseCardRow), total: null };
  }
  const where = ['game = ?'];
  const params = [GAME];
  for (const part of [cardSearchSql.nameClause('', name), cardSearchSql.numberClause('number', number), setSqlFilter(setList)]) {
    if (!part) continue;
    where.push(part.clause);
    params.push(...part.params);
  }
  const from = `FROM card_cache WHERE ${where.join(' AND ')}`;
  const { n: total } = await db.get(`SELECT COUNT(*) AS n ${from}`, params);
  const rows = await db.all(
    `SELECT * ${from} ORDER BY set_name, CAST(number AS INTEGER), number, name LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return { cards: rows.map(parseCardRow), total };
}

module.exports = { GAME, fold, setIdFor, setNameFor, syncSet, findCard, saveCard, getCardById, getCardsBySet, searchCards };
