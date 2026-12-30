// Turning what an account added into posts.
//
// One post per sitting, not per card: a hundred cards scanned in an evening are one
// thing that happened. A sitting ends a quarter of an hour after its last card and is
// posted then, not before, so a card added by mistake and taken out again was never
// news. Its owner can post it sooner, or not at all.
//
// The source is the copies' own history (utils/collectionHistory.js), read from where
// the last read ended (friend_profiles.event_cursor). Adding a card therefore costs
// the add nothing: recordEvents says "this account changed" (friends/watch.js), and
// the rest happens later, once, for however many cards that was. Nothing runs at all
// for an account without Friends on.
//
// A post stays true to its copies. friend_post_entries says which copies it is about:
// one deleted, or whose add was undone, is taken out of the post; one corrected (a
// wrong printing, the wrong card) is corrected in it; one sold or traded away stays,
// because it was added. A post with nothing left in it is taken back.
//
// Imports are not posted: a collection moved over from somewhere else is not news, and
// would be the largest post its owner ever made.
'use strict';

const db = require('../db');
const backgroundWork = require('../utils/backgroundWork');
const { parseSqliteUtc, copyValue, valuationOf } = require('../utils/priceHelpers');
const { cardOfCopy, content, keyOf, qtyOf } = require('./cards');
const { deliver, withdraw } = require('./delivery');
const { randomId } = require('./keys');
const { sharing, profileOf, nextSeq, gamesOf, lastEventId } = require('./profile');

const MINUTE = 60 * 1000;
const GAP_MS = 15 * MINUTE;            // without an add for this long, the sitting is over
const SITTING_MAX_MS = 3 * 60 * MINUTE;  // and it is posted by then even if it is not
const SETTLE_MS = 10 * 1000;           // corrections and deletions reach friends this soon
const RETRY_MS = MINUTE;
const PAGE = 500;
const CHUNK = 200;

const OPEN = `state IN ('open', 'held') AND state = 'open'`;   // both, for its index (friends/schema.js)
const ADDS = new Set(['added', 'opened', 'received']);
// Leaves the copy, and what a post says about it, as they were.
const IRRELEVANT = new Set(['moved']);

const holes = (list) => list.map(() => '?').join(',');
function* chunks(list) { for (let i = 0; i < list.length; i += CHUNK) yield list.slice(i, i + CHUNK); }

const isImport = (event) => !!event.changes && event.changes.includes('"source"')
  && (JSON.parse(event.changes).source || [])[1] === 'import';

// How this account counts money: its copies' values in the currency its limit is in.
async function valuer(profile) {
  const user = await db.get(`SELECT value_by_condition, condition_factors FROM users WHERE id = ?`, [profile.user_id]);
  const valuation = valuationOf(user);
  const fx = await require('../fxRates').latestRates();
  const rate = (currency) => (fx && fx.rates[currency]) || null;
  const wanted = rate(profile.ask_currency);
  const value = (row) => {
    const worth = copyValue(row, valuation);
    const from = rate(row.price_currency || 'USD');
    return from && wanted ? (worth / from) * wanted : worth;
  };
  // Over the limit by what it is worth or by what was paid for it, whichever is more:
  // a card no provider prices still cost its owner something.
  const over = (row) => profile.ask_over != null
    && (profile.ask_over === 0 || Math.max(value(row), Number(row.purchase_price) || 0) > profile.ask_over);
  return { value, over };
}

// The copies of a post that its owner still has, as they are now.
const copiesOf = (post, userId) => db.all(
  `SELECT e.entry_id, e.via, c.card_id, COALESCE(c.quantity, 1) AS quantity, c.condition, c.printing, c.language,
          c.purchase_price, c.grader, c.grade, c.proxy, c.market_value,
          cc.name, cc.printed_name, cc.set_id, cc.set_name, cc.number, cc.rarity, cc.image_url, cc.game,
          cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition,
          cc.price_etched, cc.price_currency
     FROM friend_post_entries e JOIN collection c ON c.id = e.entry_id JOIN card_cache cc ON cc.id = c.card_id
    WHERE e.post = ? AND c.user_id = ? AND c.list_type = 'collection' ORDER BY e.entry_id`,
  [post, userId]
);

const kindOf = (vias) => (vias.size === 1 ? [...vias][0] : 'added');

// A post's content from its copies: the same card twice is one card with a count, the
// most valuable first. `before` keeps a post that is being corrected in the order its
// readers have already seen, since prices move and that is not a change to the post.
// `kept` are cards whose copies have left in a deal, as the post already had them.
function arrange(rows, value, { before = [], kept = [], vias = new Set(rows.map(r => r.via)) } = {}) {
  const groups = new Map();
  const entries = new Map();   // entry_id -> the card it is in the post
  for (const row of rows) {
    const card = cardOfCopy(row);
    if (!card) continue;
    const key = keyOf(card);
    entries.set(row.entry_id, key);
    const group = groups.get(key);
    if (group) group.qty += qtyOf(card);
    else groups.set(key, { card, qty: qtyOf(card), value: value(row) });
  }
  for (const card of kept) {
    const group = groups.get(keyOf(card));
    if (group) group.qty += 1;
    else groups.set(keyOf(card), { card, qty: 1, value: 0 });
  }
  const place = new Map(before.map((card, i) => [keyOf(card), i]));
  const order = (key) => (place.has(key) ? place.get(key) : before.length);
  const cards = [...groups.entries()]
    .sort(([a, x], [b, y]) => order(a) - order(b) || y.value - x.value)
    .map(([, { card, qty }]) => {
      const { qty: _, ...rest } = card;
      return qty > 1 ? { ...rest, qty } : rest;
    });
  return { ...content(kindOf(vias), cards), size: cards.length, entries };
}

async function nameEntries(post, entries) {
  const byCard = new Map();
  for (const [entry, key] of entries) byCard.set(key, [...(byCard.get(key) || []), entry]);
  for (const [key, ids] of byCard) {
    for (const part of chunks(ids)) {
      await db.run(`UPDATE friend_post_entries SET card = ? WHERE post = ? AND entry_id IN (${holes(part)})`, [key, post, ...part]);
    }
  }
}

const newPost = async (userId, state, openedAt, at) => (await db.run(
  `INSERT INTO friend_posts (user_id, post_id, state, opened_at, at) VALUES (?, ?, ?, ?, ?)`,
  [userId, randomId(), state, openedAt, at]
)).lastID;

async function write(post, state, seq, at, made) {
  await db.run(
    `UPDATE friend_posts SET state = ?, seq = ?, at = ?, head = ?, cards = ? WHERE id = ?`,
    [state, seq, at, JSON.stringify(made.head), JSON.stringify(made.cards), post]
  );
  await nameEntries(post, made.entries);
}

async function publish(profile, post, at, made) {
  await write(post, 'live', await nextSeq(profile.user_id), at, made);
  await deliver(profile.user_id, post, at, made.cards);
}

// Copies set aside for their owner to decide about: a post of their own, which nobody
// else is sent.
async function setAside(profile, rows, openedAt, at, { value }) {
  const held = await newPost(profile.user_id, 'held', openedAt, at);
  for (const part of chunks(rows.map(r => r.entry_id))) {
    await db.run(`UPDATE friend_post_entries SET post = ? WHERE entry_id IN (${holes(part)})`, [held, ...part]);
  }
  await write(held, 'held', null, at, arrange(rows, value));
}

// What of a sitting is to be posted, by the account's own settings.
function shareable(profile, rows) {
  const games = gamesOf(profile);
  return rows.filter(row => !row.proxy
    && (!games || games.includes(row.game))
    && (profile.share_trades || row.via !== 'received'));
}

async function finishSitting(profile, sitting, valued) {
  const rows = await copiesOf(sitting.id, profile.user_id);
  const shown = shareable(profile, rows);
  if (!shown.length) {
    await db.run(`DELETE FROM friend_posts WHERE id = ?`, [sitting.id]);
    return false;
  }
  // Copies its settings leave out are forgotten, so a later correction to one cannot
  // bring it in.
  const out = rows.filter(row => !shown.includes(row)).map(row => row.entry_id);
  for (const part of chunks(out)) await db.run(`DELETE FROM friend_post_entries WHERE entry_id IN (${holes(part)})`, part);

  const money = await valued();
  const held = shown.filter(money.over);
  const posted = held.length ? shown.filter(row => !held.includes(row)) : shown;
  if (!posted.length) {
    await write(sitting.id, 'held', null, sitting.at, arrange(held, money.value));
    return false;
  }
  if (held.length) await setAside(profile, held, sitting.opened_at, sitting.at, money);
  await publish(profile, sitting.id, sitting.at, arrange(posted, money.value));
  return true;
}

// Of these copies, which are gone because they were sold or traded.
async function leftInADeal(userId, ids) {
  const last = new Map();
  for (const part of chunks(ids)) {
    const events = await db.all(
      `SELECT entry_id, event FROM collection_events WHERE user_id = ? AND entry_id IN (${holes(part)}) ORDER BY id`,
      [userId, ...part]
    );
    for (const e of events) if (!IRRELEVANT.has(e.event)) last.set(e.entry_id, e.event);
  }
  return new Set([...last].filter(([, event]) => event === 'sold' || event === 'traded').map(([id]) => id));
}

// Take a post back. Its row stays, empty, so that friends who have it are told. Keeping
// its entries lets a copy brought back from the trash bring the post back with it;
// `forGood` is for when its owner deleted the post itself.
async function takeBack(profile, post, { forGood = false } = {}) {
  await db.run(
    `UPDATE friend_posts SET state = 'gone', seq = ?, box = NULL, head = NULL, cards = NULL WHERE id = ?`,
    [await nextSeq(profile.user_id), post]
  );
  await withdraw(post);
  if (forGood) await db.run(`DELETE FROM friend_post_entries WHERE post = ?`, [post]);
}

// Bring a post up to date with its copies. True when its readers have to be told.
async function revise(profile, post, valued) {
  const entries = await db.all(`SELECT entry_id, via, card FROM friend_post_entries WHERE post = ?`, [post.id]);
  if (!entries.length) return false;
  const before = JSON.parse(post.cards || '[]');
  const known = new Map(before.map(card => [keyOf(card), card]));
  let rows = (await copiesOf(post.id, profile.user_id)).filter(row => !row.proxy);
  const present = new Set(rows.map(row => row.entry_id));
  const money = await valued();

  // Corrected into a card its owner wants to be asked about first.
  if (post.state === 'live') {
    const dear = rows.filter(row => !known.has(keyOf(cardOfCopy(row) || {})) && money.over(row));
    if (dear.length) {
      await setAside(profile, dear, post.opened_at, post.at, money);
      rows = rows.filter(row => !dear.includes(row));
      for (const row of dear) present.add(row.entry_id);
    }
  }
  const absent = entries.filter(e => !present.has(e.entry_id) && known.has(e.card));
  const left = absent.length ? await leftInADeal(profile.user_id, absent.map(e => e.entry_id)) : new Set();
  const kept = absent.filter(e => left.has(e.entry_id)).map(e => known.get(e.card));

  const made = arrange(rows, money.value, { before, kept, vias: new Set(entries.map(e => e.via)) });
  if (!made.size) {
    if (post.state === 'live') { await takeBack(profile, post.id); return true; }
    if (post.state === 'held') await db.run(`DELETE FROM friend_posts WHERE id = ?`, [post.id]);
    return false;
  }
  if (post.head === JSON.stringify(made.head) && post.cards === JSON.stringify(made.cards)) return false;
  if (post.state === 'held') {
    await write(post.id, 'held', null, post.at, made);
    return false;
  }
  await publish(profile, post.id, post.at, made);
  return true;
}

async function postsAbout(entryIds) {
  const posts = new Map();
  for (const part of chunks(entryIds)) {
    const found = await db.all(
      `SELECT DISTINCT p.id, p.state, p.opened_at, p.at, p.head, p.cards
         FROM friend_post_entries e JOIN friend_posts p ON p.id = e.post
        WHERE e.entry_id IN (${holes(part)}) AND p.state <> 'open'`,
      part
    );
    for (const post of found) posts.set(post.id, post);
  }
  return [...posts.values()];
}

// Read an account's history up to now and bring its posts up to date with it. `finish`
// ends the open sitting whatever the time. { changed, openUntil }: whether friends have
// something new to read, and when the sitting still open will be posted.
async function compose(userId, { now = Date.now(), finish = false } = {}) {
  const result = await db.withTransaction(async () => {
    const profile = await profileOf(userId);
    if (!profile || !profile.enabled) return { changed: false, openUntil: null };
    let money = null;
    const valued = () => { money = money || valuer(profile); return money; };
    let changed = false;
    let sitting = await db.get(`SELECT id, opened_at, at FROM friend_posts WHERE user_id = ? AND ${OPEN}`, [userId]);
    let added = [];
    const touched = new Set();

    const save = async () => {
      for (const part of chunks(added)) {
        await db.run(
          `INSERT OR IGNORE INTO friend_post_entries (entry_id, post, via) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`,
          part.flat()
        );
      }
      added = [];
      if (sitting) await db.run(`UPDATE friend_posts SET at = ? WHERE id = ?`, [sitting.at, sitting.id]);
    };
    const over = (at) => at - sitting.at >= GAP_MS || at - sitting.opened_at >= SITTING_MAX_MS;

    let cursor = profile.event_cursor;
    for (;;) {
      // By row id from where the last read ended, which is the shortest way to what is
      // new: "+" keeps SQLite off the (user_id, entry_id) index, which would read the
      // account's whole history to find it.
      const events = await db.all(
        `SELECT id, entry_id, event, changes, created_at,
                EXISTS (SELECT 1 FROM collection_event_actors a WHERE a.event_id = collection_events.id) AS by_helper
           FROM collection_events
          WHERE id > ? AND +user_id = ? ORDER BY id LIMIT ${PAGE}`,
        [cursor, userId]
      );
      for (const event of events) {
        if (IRRELEVANT.has(event.event)) continue;
        if (!ADDS.has(event.event)) { touched.add(event.entry_id); continue; }
        if (event.by_helper) continue; // the feed says what its owner did
        if (isImport(event) || !profile.terms_at) continue;   // before they agreed to the terms, nothing is posted
        const at = parseSqliteUtc(event.created_at).getTime() || now;
        if (sitting && over(at)) {
          await save();
          changed = await finishSitting(profile, sitting, valued) || changed;
          sitting = null;
        }
        if (!sitting) sitting = { id: await newPost(userId, 'open', at, at), opened_at: at, at };
        sitting.at = Math.max(sitting.at, at);
        added.push([event.entry_id, sitting.id, event.event]);
      }
      if (events.length < PAGE) break;
      cursor = events[events.length - 1].id;
    }
    await save();

    // Everything up to here has been read, other accounts' events included: the next
    // read starts after them rather than passing over them again.
    const end = await lastEventId();
    if (end !== profile.event_cursor) await db.run(`UPDATE friend_profiles SET event_cursor = ? WHERE user_id = ?`, [end, userId]);

    if (sitting && profile.terms_at && (finish || over(now))) {
      changed = await finishSitting(profile, sitting, valued) || changed;
      sitting = null;
    }
    if (touched.size) for (const post of await postsAbout([...touched])) changed = await revise(profile, post, valued) || changed;
    return {
      changed,
      openUntil: sitting && profile.terms_at ? Math.min(sitting.at + GAP_MS, sitting.opened_at + SITTING_MAX_MS) : null,
    };
  });
  if (result.openUntil) later(userId, result.openUntil);
  if (result.changed) announce(userId);
  return result;
}

// The owner's word on something not posted yet.

async function discardSitting(userId) {
  await compose(userId);
  const { changes } = await db.run(`DELETE FROM friend_posts WHERE user_id = ? AND ${OPEN}`, [userId]);
  return changes > 0;
}

// Dated when it is approved, not when the cards were added: a post let through a week
// later would otherwise land where nobody is looking.
async function approve(userId, post, now = Date.now()) {
  const done = await db.withTransaction(async () => {
    const held = await db.get(`SELECT * FROM friend_posts WHERE id = ? AND user_id = ? AND state = 'held'`, [post, userId]);
    const profile = held && await profileOf(userId);
    if (!held || !profile || !profile.enabled) return false;
    const rows = (await copiesOf(post, userId)).filter(row => !row.proxy);
    if (!rows.length) {
      await db.run(`DELETE FROM friend_posts WHERE id = ?`, [post]);
      return false;
    }
    await publish(profile, post, now, arrange(rows, (await valuer(profile)).value));
    return true;
  });
  if (done) announce(userId);
  return done;
}

// Delete one of the account's own posts, whatever state it is in.
async function remove(userId, post) {
  const state = await db.withTransaction(async () => {
    const own = await db.get(
      `SELECT state FROM friend_posts WHERE id = ? AND user_id = ? AND link_id IS NULL AND state <> 'gone'`, [post, userId]
    );
    if (!own) return null;
    if (own.state === 'live') await takeBack(await profileOf(userId), post, { forGood: true });
    else await db.run(`DELETE FROM friend_posts WHERE id = ?`, [post]);
    return own.state;
  });
  if (state === 'live') announce(userId);
  return !!state;
}

// What has not been posted yet, for its owner: the sitting still open, and what waits
// for approval.
async function waiting(userId) {
  const posts = await db.all(
    `SELECT id, state, opened_at, at, head FROM friend_posts WHERE user_id = ? AND state IN ('open', 'held') ORDER BY id DESC`,
    [userId]
  );
  const profile = posts.some(p => p.state === 'open') ? await profileOf(userId) : null;
  const out = [];
  for (const post of posts) {
    if (post.state === 'held') {
      out.push({ id: post.id, state: 'held', at: post.at, ...JSON.parse(post.head) });
      continue;
    }
    if (!profile || !profile.terms_at) continue;   // goes nowhere, and is gone once they agree
    const rows = shareable(profile, await copiesOf(post.id, userId));
    if (!rows.length) continue;
    const money = await valuer(profile);
    out.unshift({
      id: post.id, state: 'open', at: post.at, posts_at: Math.min(post.at + GAP_MS, post.opened_at + SITTING_MAX_MS),
      asks: rows.filter(money.over).length, ...arrange(rows, money.value).head,
    });
  }
  return out;
}

// Everything the account has posted or was about to (friends/feed.js has the other half,
// what it was sent).
async function removeAll(userId) {
  await compose(userId);
  await db.withTransaction(async () => {
    const profile = await profileOf(userId);
    const posts = await db.all(`SELECT id FROM friend_posts WHERE user_id = ? AND link_id IS NULL AND state = 'live'`, [userId]);
    for (const { id } of posts) await takeBack(profile, id, { forGood: true });
    await db.run(`DELETE FROM friend_posts WHERE user_id = ? AND state IN ('open', 'held')`, [userId]);
  });
  announce(userId);
}

// --- When it runs -------------------------------------------------------------
// One timer, for whichever account is due first. None while nobody is.

const due = new Map();   // user id -> when
let timer = null;
let running = false;
let announce = () => {};

function arm() {
  if (!running || !due.size) return;
  clearTimeout(timer);
  // Outside the transaction that is writing (noticed): the timer would keep its scope,
  // and a post composed while it is still open would join it unawaited.
  timer = db.outsideTransaction(() => setTimeout(run, Math.max(0, Math.min(...due.values()) - Date.now())));
  if (timer.unref) timer.unref();
}

function later(userId, at) {
  if (!running) return;
  if (!(due.get(userId) <= at)) due.set(userId, at);
  arm();
}

function run() {
  const now = Date.now();
  for (const [userId, at] of [...due]) {
    if (at > now) continue;
    due.delete(userId);
    backgroundWork.start('friends composer', () => compose(userId)).catch((error) => {
      console.error('friends: could not bring posts up to date:', error.message);
      later(userId, Date.now() + RETRY_MS);
    });
  }
  arm();
}

// From recordEvents, inside whatever transaction is writing: note it, nothing more.
function noticed(userId, events) {
  if (!sharing.has(userId) || events.every(e => IRRELEVANT.has(e.event))) return;
  later(userId, Date.now() + (events.every(e => ADDS.has(e.event)) ? GAP_MS : SETTLE_MS));
}

// Picks up what happened while the server was down: whoever has history nobody has
// read, or a sitting still open.
async function start(onChange) {
  running = true;
  announce = onChange;
  const behind = await db.all(
    `SELECT p.user_id FROM friend_profiles p
      WHERE p.enabled = 1 AND (p.event_cursor < (SELECT COALESCE(MAX(id), 0) FROM collection_events)
         OR EXISTS (SELECT 1 FROM friend_posts WHERE user_id = p.user_id AND ${OPEN}))`
  );
  for (const { user_id: userId } of behind) later(userId, Date.now() + SETTLE_MS);
}

function stop() {
  running = false;
  clearTimeout(timer);
  timer = null;
  due.clear();
  announce = () => {};
}

module.exports = {
  GAP_MS, SITTING_MAX_MS, compose, waiting, discardSitting, approve, remove, removeAll, takeBack, noticed, start, stop,
  tell: (userId) => announce(userId),   // friends have something new to read
};
