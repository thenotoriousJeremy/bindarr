// Looking at what a friend has: their collection, what they would trade, their Wishlist
// and their containers, as far as they opened each to friends.
//
// Nothing of it is sent before somebody looks, and nothing of it is stored. For two
// accounts on one server it is a query. For a friend elsewhere it is a question that goes
// out with the next message to them, and the answer comes back with theirs
// (friends/exchange.js):
//
//   asks    [{ id, ask }]       show me this
//   shows   [{ id, ...answer }] here it is, or { refused: true }
//
// A friend with an address is called at once, so that is one request. One who can only
// call us reads the question when they do, answers it in the same call, and calls more
// often for a while, as long as somebody goes on looking. A page of the app asks here and
// is told "not yet"; it asks again. Neither goes through a mutual friend, who would have
// to hold whole collections.
//
// The three questions: `shelves` (what is open at all, and the containers), `cards` (one
// page of the collection, of what is for trade, or of the Wishlist) and `box` (a container
// with its pages). A card says what a post says about it (friends/cards.js), and also its
// condition and whether it is for trade.
'use strict';

const db = require('../db');
const { cleanBox, cleanName, cleanText, count, isPostId, numberIn, shelfCard, shelfCardOfFriend, within } = require('./cards');
const contact = require('./contact');
const keys = require('./keys');
const { gamesOf } = require('./profile');
const { isGame } = require('../utils/games');
const { defaultList } = require('../utils/defaultWishlist');

const OPENS = ['collection', 'trade', 'wishlist', 'storage'];
const OF = ['collection', 'trade', 'wishlist'];
const PAGE = 120;
const BOX_PAGE = 900;
const MAX_FROM = 100000;
const MAX_BOXES = 300;
const CARDS_BYTES = 90 * 1024;
const BOX_BYTES = 180 * 1024;      // with a message's items and held mail, still under its limit
const ASKS_MAX = 2;                // in one message

const FRESH_MS = 60 * 1000;        // not asked again before this
const WAIT_MS = 10 * 60 * 1000;    // a question nobody has come back for since
const KEEP_MS = 60 * 60 * 1000;
const KEPT_MAX = 40;

const opensOf = (profile) => {
  try {
    const list = JSON.parse(profile.opens || '[]');
    return OPENS.filter(what => list.includes(what));
  } catch { return []; }
};

const from = (raw) => Math.min(count(raw, 0, MAX_FROM), MAX_FROM);

// A question as it is understood here, whoever it came from; null when it is none.
function cleanAsk(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.view === 'shelves') return { view: 'shelves' };
  if (raw.view === 'box') {
    const id = count(raw.box, 0, Number.MAX_SAFE_INTEGER);
    return id ? { view: 'box', box: id, from: from(raw.from) } : null;
  }
  if (raw.view !== 'cards' || !OF.includes(raw.of)) return null;
  return {
    view: 'cards', of: raw.of, q: cleanText(raw.q, 80), game: typeof raw.game === 'string' && isGame(raw.game) ? raw.game : '',
    sort: raw.sort === 'name' ? 'name' : 'new', from: from(raw.from),
  };
}

// --- Answering ----------------------------------------------------------------

const CARD = `cc.name, cc.printed_name, cc.set_id, cc.set_name, cc.number, cc.rarity, cc.image_url, cc.game`;
const holes = (list) => list.map(() => '?').join(',');

// Only games the owner shares, as with posts. Everything, for the owner.
function gamesWhere(profile, own) {
  const games = own ? null : gamesOf(profile);
  return games ? { sql: ` AND cc.game IN (${holes(games)})`, params: games } : { sql: '', params: [] };
}

function searchWhere({ q, game }) {
  const params = [];
  let sql = '';
  if (game) { sql += ` AND cc.game = ?`; params.push(game); }
  if (q) {
    sql += ` AND (cc.name LIKE ? ESCAPE '\\' OR cc.printed_name LIKE ? ESCAPE '\\' OR cc.set_name LIKE ? ESCAPE '\\')`;
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like, like);
  }
  return { sql, params };
}

// As many of these as one message has room for, and where the next page begins.
function fitting(cards, more, at, bytes) {
  const list = within(cards, bytes);
  return { cards: list, next: more || list.length < cards.length ? at + list.length : null };
}

async function cardsOf(profile, ask, own) {
  const games = gamesWhere(profile, own);
  const search = searchWhere(ask);
  const params = [...games.params, ...search.params];
  let rows;
  let total = null;
  if (ask.of === 'wishlist') {
    const list = await defaultList(profile.user_id);
    const where = `FROM card_list_items i JOIN card_cache cc ON cc.id = i.card_id WHERE i.list_id = ?${games.sql}${search.sql}`;
    const key = list ? list.id : 0;
    rows = await db.all(
      `SELECT i.card_id, i.quantity_wanted AS quantity, i.condition_min AS condition, i.language, 0 AS is_trade, ${CARD} ${where}
        ORDER BY ${ask.sort === 'name' ? 'cc.name COLLATE NOCASE, i.id' : 'i.id DESC'} LIMIT ? OFFSET ?`,
      [key, ...params, PAGE + 1, ask.from]
    );
    if (!ask.from) total = (await db.get(`SELECT COALESCE(SUM(i.quantity_wanted), 0) AS n ${where}`, [key, ...params])).n;
  } else {
    // Copies that read the same are one card with a count. A proxy is a stand-in for a
    // card its owner does not have.
    const where = `FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.list_type = 'collection' AND COALESCE(c.proxy, 0) = 0${ask.of === 'trade' ? ' AND c.is_trade = 1' : ''}${games.sql}${search.sql}`;
    rows = await db.all(
      `SELECT c.card_id, c.printing, c.language, c.condition, c.grader, c.grade, MAX(c.is_trade) AS is_trade,
              SUM(COALESCE(c.quantity, 1)) AS quantity, ${CARD} ${where}
        GROUP BY c.card_id, c.printing, c.language, c.condition, c.grader, c.grade
        ORDER BY ${ask.sort === 'name' ? 'cc.name COLLATE NOCASE, c.card_id' : 'MAX(c.id) DESC'} LIMIT ? OFFSET ?`,
      [profile.user_id, ...params, PAGE + 1, ask.from]
    );
    if (!ask.from) total = (await db.get(`SELECT COALESCE(SUM(COALESCE(c.quantity, 1)), 0) AS n ${where}`, [profile.user_id, ...params])).n;
  }
  const more = rows.length > PAGE;
  const cards = rows.slice(0, PAGE).map(shelfCard).filter(Boolean);
  return { ...fitting(cards, more, ask.from, CARDS_BYTES), ...(total === null ? {} : { total }) };
}

// Containers posted by hand (friends/share.js) are open for as long as that post is there.
const isPosted = async (userId, box) => !!(await db.get(
  `SELECT 1 FROM friend_posts WHERE user_id = ? AND box = ? AND box IS NOT NULL AND state = 'live'`, [userId, box]
));

// A container's own row and its pages, or null when it is not this account's.
async function boxOf(userId, id) {
  const place = await db.get(`SELECT id, name, type, page_columns, allow_stacking FROM locations WHERE id = ? AND user_id = ?`, [id, userId]);
  if (!place) return null;
  const pages = await db.all(`SELECT idx, label, capacity FROM compartments WHERE location_id = ? ORDER BY idx`, [id]);
  return cleanBox({
    id, name: place.name, type: place.type, columns: place.page_columns, stacking: !!place.allow_stacking,
    pages: pages.map(({ idx, label, capacity }) => ({ i: idx, label, capacity })),
  });
}

// Whether a friend may know of it: it holds a card of a game that is shared, as every
// container in their list does (boxesOf). Its name alone can tell what somebody plays.
async function isListed(profile, id) {
  const games = gamesWhere(profile, false);
  return !!(await db.get(
    `SELECT 1 FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.location_id = ? AND c.user_id = ? AND c.list_type = 'collection' AND COALESCE(c.proxy, 0) = 0${games.sql} LIMIT 1`,
    [id, profile.user_id, ...games.params]
  ));
}

// What is in it, in the order it is in there.
const copiesIn = (userId, id, { sql, params } = { sql: '', params: [] }, limit = -1, offset = 0) => db.all(
  `SELECT c.card_id, c.printing, c.language, c.condition, c.grader, c.grade, c.is_trade, COALESCE(c.quantity, 1) AS quantity,
          c.position, p.idx AS page, c.market_value, cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil,
          cc.price_1st_edition, cc.price_etched, cc.price_currency, ${CARD}
     FROM collection c JOIN card_cache cc ON cc.id = c.card_id LEFT JOIN compartments p ON p.id = c.compartment_id
    WHERE c.location_id = ? AND c.user_id = ? AND c.list_type = 'collection' AND COALESCE(c.proxy, 0) = 0${sql}
    ORDER BY p.idx, c.position, c.id LIMIT ? OFFSET ?`,
  [id, userId, ...params, limit, offset]
);

async function boxesOf(profile, { own, all }) {
  const games = gamesWhere(profile, own);
  const rows = await db.all(
    `SELECT l.id, l.name, l.type, SUM(COALESCE(c.quantity, 1)) AS count,
            EXISTS (SELECT 1 FROM friend_posts s WHERE s.user_id = l.user_id AND s.box = l.id AND s.box IS NOT NULL AND s.state = 'live') AS posted
       FROM locations l JOIN collection c ON c.location_id = l.id AND c.user_id = l.user_id AND c.list_type = 'collection' AND COALESCE(c.proxy, 0) = 0
       JOIN card_cache cc ON cc.id = c.card_id
      WHERE l.user_id = ?${games.sql} GROUP BY l.id ORDER BY l.name COLLATE NOCASE LIMIT ?`,
    [profile.user_id, ...games.params, MAX_BOXES]
  );
  return rows.filter(row => all || row.posted).map(({ posted, ...row }) => (own ? { ...row, posted: !!posted } : { ...row, name: cleanName(row.name) }));
}

// What `profile` shows of itself: the answer to a clean question. `own` is its owner
// looking, for whom everything is open.
async function look(profile, ask, { own = false } = {}) {
  // Binders posted before there were terms are closed too, until their owner has agreed.
  if (!own && !profile.terms_at) return ask.view === 'shelves' ? { opens: [], boxes: [] } : { refused: true };
  const opens = own ? OPENS : opensOf(profile);
  if (ask.view === 'shelves') return { opens, boxes: await boxesOf(profile, { own, all: opens.includes('storage') }) };
  if (ask.view === 'cards') {
    // A collection that is open shows what in it is for trade too.
    const open = opens.includes(ask.of) || (ask.of === 'trade' && opens.includes('collection'));
    return open ? cardsOf(profile, ask, own) : { refused: true };
  }
  const posted = own || await isPosted(profile.user_id, ask.box);
  const box = posted || (opens.includes('storage') && await isListed(profile, ask.box)) ? await boxOf(profile.user_id, ask.box) : null;
  if (!box) return { refused: true };
  // Posting a container lets friends open it, and still only shows the games that are shared.
  const rows = await copiesIn(profile.user_id, ask.box, gamesWhere(profile, own), BOX_PAGE + 1, ask.from);
  const more = rows.length > BOX_PAGE;
  return { box, ...fitting(rows.slice(0, BOX_PAGE).map(row => shelfCard(row, { place: true })).filter(Boolean), more, ask.from, BOX_BYTES) };
}

// --- What a friend's answer may say ---------------------------------------------

function cleanShown(ask, raw) {
  if (raw.refused === true) return { refused: true };
  const listOf = (value, most) => (Array.isArray(value) ? value.slice(0, most) : []);
  if (ask.view === 'shelves') {
    return {
      opens: OPENS.filter(what => listOf(raw.opens, 20).includes(what)),
      boxes: listOf(raw.boxes, MAX_BOXES).map((box) => {
        const clean = cleanBox(box);
        return clean && clean.id ? { id: clean.id, name: clean.name, type: clean.type, count: count(box.count, 0, 1e7) } : null;
      }).filter(Boolean),
    };
  }
  const cards = listOf(raw.cards, BOX_PAGE).map(card => shelfCardOfFriend(card, { place: ask.view === 'box' })).filter(Boolean);
  const next = numberIn(raw.next) > ask.from && raw.next !== null ? from(raw.next) : null;
  if (ask.view === 'cards') return { cards, next, ...(raw.total === undefined ? {} : { total: count(raw.total, 0, 1e7) }) };
  const box = cleanBox(raw.box);
  return box ? { box, cards, next } : { refused: true };
}

// --- Friends elsewhere ----------------------------------------------------------
// In memory: a restart forgets what was being looked at, and the page asks again.

const waiting = new Map();   // friend_links.id -> Map(question as text -> { id, ask, at })
const kept = new Map();      // "<link> <question>" -> { at, shown }, the oldest first

// { shown, waiting, isNew } for a friend elsewhere: the last answer, if any, and whether
// a newer one is on its way. `isNew`: this is the first time it is asked.
function peek(linkId, ask, now = Date.now()) {
  const key = JSON.stringify(ask);
  const last = kept.get(`${linkId} ${key}`);
  const shown = last && now - last.at < KEEP_MS ? last.shown : null;
  if (shown && now - last.at < FRESH_MS) return { shown, waiting: false, isNew: false };
  let asked = waiting.get(linkId);
  if (!asked) waiting.set(linkId, asked = new Map());
  const known = asked.get(key);
  const isNew = !known || now - known.at >= WAIT_MS;
  // The latest question last: a search that is still being typed leaves others behind.
  asked.delete(key);
  asked.set(key, { id: known ? known.id : keys.randomId(8), ask, at: now });
  return { shown, waiting: true, isNew };
}

function pending(linkId, now = Date.now()) {
  const asked = waiting.get(linkId);
  if (!asked) return [];
  for (const [key, entry] of asked) if (now - entry.at >= WAIT_MS) asked.delete(key);
  if (!asked.size) waiting.delete(linkId);
  return [...asked.values()].slice(-ASKS_MAX).map(({ id, ask }) => ({ id, ask }));
}

// The answers in a message from this friend. How many of them were asked for.
function take(linkId, shows, now = Date.now()) {
  const asked = waiting.get(linkId);
  if (!asked || !Array.isArray(shows)) return 0;
  let taken = 0;
  for (const raw of shows.slice(0, ASKS_MAX)) {
    if (!raw || typeof raw !== 'object') continue;
    const [key, entry] = [...asked].find(([, { id }]) => id === raw.id) || [];
    if (!entry) continue;
    asked.delete(key);
    kept.delete(`${linkId} ${key}`);
    kept.set(`${linkId} ${key}`, { at: now, shown: cleanShown(entry.ask, raw) });
    if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value);
    taken++;
  }
  return taken;
}

// Our answers to a friend's questions. At most one page of a container in a message, and
// nothing else with it.
async function answer(profile, link, asks) {
  if (link.status !== 'friends' || !Array.isArray(asks)) return [];
  const shows = [];
  for (const raw of asks.slice(0, ASKS_MAX)) {
    if (!raw || typeof raw !== 'object' || !isPostId(raw.id)) continue;
    const ask = cleanAsk(raw.ask);
    if (ask && ask.view === 'box' && shows.length) break;
    shows.push({ id: raw.id, ...(ask ? await look(profile, ask) : { refused: true }) });
    if (ask && ask.view === 'box') break;
  }
  if (shows.length) contact.note(link.id, { lookedAt: Date.now() });
  return shows;
}

function clear() {
  waiting.clear();
  kept.clear();
}

module.exports = { OPENS, opensOf, cleanAsk, look, boxOf, copiesIn, gamesWhere, peek, pending, take, answer, clear };
