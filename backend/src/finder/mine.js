// The user's own side of a search: their copies of the cards found, what they
// want, and their boxes, tags and decks. Read for each answer and never kept, so a
// copy added a second ago is in it: every query looks up the cards in question by
// index. Everything here is scoped by the user id the route hands in.
'use strict';
const db = require('../db');
const { fold } = require('../../../shared/cardFind.mjs');
const { isBinderType } = require('../utils/compartmentSort');
const { copyValueSql } = require('../utils/priceHelpers');

const marks = (list) => list.map(() => '?').join(',');
// A list of any length as one parameter: SQLite binds at most 999.
const IN_LIST = 'IN (SELECT value FROM json_each(?))';

const LIGHT = `c.id, c.card_id, c.quantity, c.condition, c.printing, c.language, c.grader, c.grade, c.cert_number,
  c.is_trade, c.favorite, c.location_id, c.added_at`;
// What a typed filter can ask about a copy (shared/scryfallQuery.mjs), with the
// names it knows them by.
const FULL = `cc.*, c.id AS entry_id, c.quantity, c.condition, c.printing, c.language, c.grader, c.grade, c.is_trade,
  c.favorite, c.location_id, c.added_at, c.purchase_price, c.notes, c.signed, c.altered, c.misprint, c.proxy,
  c.market_value, l.name AS location_name,
  (SELECT json_group_array(t.name) FROM collection_tags ct JOIN tags t ON t.id = ct.tag_id WHERE ct.collection_id = c.id) AS tag_names`;

// The user's copies in one game, narrowed by whatever is given:
//   ids                 only of these cards
//   states              'trade', 'fav'
//   places, tags        ids of boxes and of tags
//   printing, condition, languages   lists of stored values
//   grade               [{ grader, grade }], either null for any
//   worth               [{ sql, params }] on the copy's value (worthClause)
//   card                { sql, params } on its card (alias cc)
//   full                every column a typed filter reads, instead of the few a row shows
//   value               SQL (worthSql) for what a copy is worth, to have that as `worth`
async function copies(userId, game, want = {}) {
  const { ids, states = [], places = [], tags = [], printing = [], condition = [], languages = [], grade = [], worth = [], card, full, value } = want;
  const where = [`c.user_id = ?`, `c.list_type = 'collection'`];
  const params = [userId];
  const and = (sql, ...values) => { where.push(sql); params.push(...values); };
  if (ids) and(`c.card_id ${IN_LIST}`, JSON.stringify(ids)); else and(`cc.game = ?`, game);
  if (states.includes('trade')) and(`c.is_trade = 1`);
  if (states.includes('fav')) and(`c.favorite = 1`);
  if (places.length) and(`c.location_id IN (${marks(places)})`, ...places);
  if (tags.length) and(`c.id IN (SELECT collection_id FROM collection_tags WHERE tag_id IN (${marks(tags)}))`, ...tags);
  if (printing.length) and(`COALESCE(c.printing, 'Normal') IN (${marks(printing)})`, ...printing);
  if (condition.length) and(`COALESCE(c.condition, 'Near Mint') IN (${marks(condition)})`, ...condition);
  if (languages.length) and(`COALESCE(c.language, 'English') IN (${marks(languages)})`, ...languages);
  if (grade.length) {
    const any = grade.map(g => (g.grader
      ? { sql: `(c.grader = ?${g.grade != null ? ' AND CAST(c.grade AS REAL) = ?' : ''})`, params: [g.grader, ...(g.grade != null ? [g.grade] : [])] }
      : { sql: `(c.grader IS NOT NULL AND c.grader <> 'Raw')`, params: [] }));
    and(`(${any.map(x => x.sql).join(' OR ')})`, ...any.flatMap(x => x.params));
  }
  for (const part of worth) and(part.sql, ...part.params);
  if (card) and(card.sql, ...card.params);
  const joined = !ids || worth.length || card || full || value;
  return db.all(
    `SELECT ${full ? FULL : LIGHT}${value ? `, ${value} AS worth` : ''} FROM collection c
      ${joined ? 'JOIN card_cache cc ON cc.id = c.card_id' : ''}
      ${full ? 'LEFT JOIN locations l ON l.id = c.location_id' : ''}
      WHERE ${where.join(' AND ')}`,
    params
  );
}

// What a copy is worth, as the user values their copies. `rate` turns a stored amount
// into the currency the user reads prices in, as SQL. worthClause: "over 20" on that.
const worthSql = (valuation, rate) => `(${copyValueSql(valuation)}) * ${rate}`;
const worthClause = (valuation, rate, cmp, amount) => ({ sql: `${worthSql(valuation, rate)} ${cmp} ?`, params: [amount] });

// Where copies are: Map entry id -> { id, name, type, page: { idx, label } | null, slot }.
async function whereAre(entryIds) {
  if (!entryIds.length) return new Map();
  const rows = await db.all(
    `SELECT c.id, c.position, l.id AS location_id, l.name, l.type, cp.idx, cp.label
       FROM collection c JOIN locations l ON l.id = c.location_id LEFT JOIN compartments cp ON cp.id = c.compartment_id
      WHERE c.id ${IN_LIST}`, [JSON.stringify(entryIds)]
  );
  return new Map(rows.map(r => [r.id, {
    id: r.location_id, name: r.name, type: r.type, binder: isBinderType(r.type),
    page: r.idx == null ? null : { idx: r.idx, label: r.label || '' },
    slot: r.idx != null && r.position >= 1000 ? Math.floor(r.position / 1000) : null,
  }]));
}

// How many copies of each card the user has: Map card id -> quantity.
async function owned(userId, ids) {
  if (!ids.length) return new Map();
  const rows = await db.all(
    `SELECT card_id, SUM(COALESCE(quantity, 1)) AS n FROM collection
      WHERE user_id = ? AND list_type = 'collection' AND card_id ${IN_LIST} GROUP BY card_id`, [userId, JSON.stringify(ids)]
  );
  return new Map(rows.map(r => [r.card_id, r.n]));
}

// The same with the copies themselves, the newest first: Map card id -> { n, entries }.
async function held(userId, ids) {
  if (!ids.length) return new Map();
  const rows = await db.all(
    `SELECT id, card_id, COALESCE(quantity, 1) AS n FROM collection
      WHERE user_id = ? AND list_type = 'collection' AND card_id ${IN_LIST} ORDER BY id DESC`, [userId, JSON.stringify(ids)]
  );
  const out = new Map();
  for (const r of rows) {
    const one = out.get(r.card_id) || out.set(r.card_id, { n: 0, entries: [] }).get(r.card_id);
    one.n += r.n;
    one.entries.push(r.id);
  }
  return out;
}

// The cards on the user's wishlists in this game: Map card id -> the list's id.
async function wanted(userId, game) {
  const rows = await db.all(
    `SELECT i.card_id, l.id AS list_id FROM card_list_items i
       JOIN card_lists l ON l.id = i.list_id JOIN card_cache cc ON cc.id = i.card_id
      WHERE l.user_id = ? AND l.kind = 'wishlist' AND cc.game = ? ORDER BY l.is_default`, [userId, game]
  );
  return new Map(rows.map(r => [r.card_id, r.list_id]));
}

// The boxes, tags and decks a typed line may name. One statement: on a phone each
// is a trip across the bridge.
async function named(userId, game) {
  const rows = await db.all(
    `SELECT 'place' AS kind, id, name, type FROM locations WHERE user_id = ? AND COALESCE(game, 'any') IN ('any', ?)
     UNION ALL SELECT 'tag', id, name, NULL FROM tags WHERE user_id = ?
     UNION ALL SELECT 'deck', id, name, NULL FROM decks WHERE user_id = ? AND COALESCE(game, 'pokemon') = ?`,
    [userId, game, userId, userId, game]
  );
  const of = (kind) => rows.filter(r => r.kind === kind).map(r => ({ id: r.id, name: r.name, type: r.type, key: fold(r.name) })).filter(x => x.key);
  return { places: of('place'), tags: of('tag'), decks: of('deck') };
}

// The size of the few boxes and decks a search shows.
async function sizes(places, decks) {
  const [inPlaces, room, inDecks] = await Promise.all([
    places.length ? db.all(
      `SELECT location_id AS id, SUM(COALESCE(quantity, 1)) AS n FROM collection
        WHERE location_id IN (${marks(places)}) AND list_type = 'collection' GROUP BY location_id`, places.map(p => p.id)
    ) : [],
    places.length ? db.all(
      `SELECT location_id AS id, SUM(capacity) AS n FROM compartments WHERE location_id IN (${marks(places)}) GROUP BY location_id`, places.map(p => p.id)
    ) : [],
    decks.length ? db.all(
      `SELECT deck_id AS id, SUM(quantity) AS n FROM deck_cards WHERE deck_id IN (${marks(decks)}) AND board = 'main' GROUP BY deck_id`, decks.map(d => d.id)
    ) : [],
  ]);
  const by = (list, id) => list.find(x => x.id === id)?.n || 0;
  return {
    places: places.map(p => ({ id: p.id, name: p.name, type: p.type, cards: by(inPlaces, p.id), room: by(room, p.id) })),
    decks: decks.map(d => ({ id: d.id, name: d.name, cards: by(inDecks, d.id) })),
  };
}

module.exports = { copies, worthSql, worthClause, whereAre, owned, held, wanted, named, sizes };
