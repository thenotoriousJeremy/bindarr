// What an account does about trades with its friends: ask, answer, call off, and record
// its own half once the cards have changed hands. How the two sides stay in step is in
// friends/trades.js.
//
// The cards are named, not pointed at: "a Near Mint English holo Charizard, Base Set".
// Which copy that is, is looked up when it is needed, so a trade survives a restored
// backup or a copy that was moved, and a friend never learns an id of a copy here.
//
// Recording a swap is recording a deal with somebody outside this Bindarr
// (routes/externalTransfers.js): copies given go to the trash, where they can be brought
// back from for 30 days, copies got arrive unsorted, and the deal is in the history.
'use strict';

const db = require('../db');
const { recordDeal } = require('../routes/externalTransfers');
const { deckHoldings } = require('../utils/transferAssets');
const { cardOfCopy, cleanNote, keyOf, qtyOf, count } = require('./cards');
const { randomId } = require('./keys');
const { changed, linkTo, ownLink } = require('./links');
const { Refused, agreedOn, decent, profileOn } = require('./people');
const { OF_LINK } = require('./pictures');
const { nextSeq, profileOf } = require('./profile');
const { COPIES_MAX, LINES_MAX, OPEN_MAX, apply, cleanSide, itemOf } = require('./trades');

const PAGE = 50;                 // finished ones; what still waits for somebody is all shown
const GRADED = /^(PSA|BGS|CGC|SGC|TAG|AGS)(?: (.+))?$/;

const gone = () => new Refused('That trade is gone', 404, 'friend_trade_gone');
const moved = () => new Refused('This trade changed while you were looking. Check it again.', 409, 'friend_trade_changed');

const nameOf = (card) => card.printed || card.name;

// This account's copies of a card as a trade names it, those for trade first, less what a
// checked-out deck holds. [{ id, quantity }], as many as there are.
async function copiesFor(userId, card) {
  const rows = await db.all(
    `SELECT id, card_id, COALESCE(quantity, 1) AS quantity, printing, language, grader, grade, '-' AS name
       FROM collection
      WHERE user_id = ? AND card_id = ? AND list_type = 'collection' AND COALESCE(proxy, 0) = 0${card.condition ? ' AND condition = ?' : ''}
      ORDER BY is_trade DESC, location_id IS NOT NULL, id`,
    [userId, card.id, ...(card.condition ? [card.condition] : [])]
  );
  const same = rows.filter(row => keyOf(cardOfCopy(row)) === keyOf(card));
  const held = await deckHoldings(same.map(row => row.id));
  return same.map(({ id, quantity }) => ({ id, quantity: quantity - (held.get(id)?.held || 0) })).filter(row => row.quantity > 0);
}

// Which copies a side of a trade takes: entries for the deal. Refused when one is missing.
async function pick(userId, cards) {
  const taken = new Map();
  for (const card of cards) {
    let need = qtyOf(card);
    for (const { id, quantity } of await copiesFor(userId, card)) {
      const n = Math.min(need, quantity - (taken.get(id) || 0));
      if (n > 0) { taken.set(id, (taken.get(id) || 0) + n); need -= n; }
    }
    if (need > 0) {
      throw new Refused(`You don't have that copy of ${nameOf(card)} anymore, or it's in a deck you've taken out`, 409, 'friend_trade_short', { card: nameOf(card) });
    }
  }
  return [...taken].map(([id, quantity]) => ({ type: 'card', id, quantity }));
}

// Say it to the friend: into their own row on this server, and among this account's
// changes for anybody else.
async function tell(profile, link, id) {
  const row = await db.get(`SELECT * FROM friend_trades WHERE id = ?`, [id]);
  if (!link.local_user_id) {
    await db.run(`UPDATE friend_trades SET seq = ? WHERE id = ?`, [await nextSeq(profile.user_id), id]);
    return;
  }
  const [other, theirs] = [await profileOf(link.local_user_id), await linkTo(link.local_user_id, profile.public_key)];
  if (other && theirs && theirs.status === 'friends') await apply(other, theirs, itemOf(row));
}

const own = async (userId, id) => {
  const row = await db.get(`SELECT * FROM friend_trades WHERE id = ? AND user_id = ?`, [id, userId]);
  if (!row) throw gone();
  return row;
};

// `insteadOf` is a request of theirs that this one answers: declined in the same breath.
async function offer(userId, linkId, { give: rawGive, want: rawWant, note, insteadOf = null }) {
  decent(note);
  const [give, want] = [cleanSide(rawGive), cleanSide(rawWant)];
  const asked = [rawGive, rawWant].map(side => (Array.isArray(side) ? side.length : 0));
  if (!give.length && !want.length) throw new Refused('Pick at least one card', 400, 'friend_trade_empty');
  if (asked[0] !== give.length || asked[1] !== want.length) {
    throw new Refused(`Each side can have up to ${LINES_MAX} different cards and ${COPIES_MAX} copies`, 400, 'friend_trade_big', { lines: LINES_MAX, copies: COPIES_MAX });
  }
  const link = await db.withTransaction(async () => {
    const profile = await agreedOn(userId);
    const friend = await ownLink(userId, linkId);
    if (!friend || friend.status !== 'friends') throw new Refused("You're no longer friends", 404, 'friend_gone');
    await pick(userId, give);
    if (insteadOf) {
      const other = await own(userId, insteadOf);
      if (other.link_id !== friend.id || other.mine || other.state !== 'open') throw moved();
      await set(profile, friend, other, { state: 'declined' });
    }
    const { n } = await db.get(`SELECT COUNT(*) AS n FROM friend_trades WHERE link_id = ? AND mine = 1 AND state = 'open'`, [friend.id]);
    if (n >= OPEN_MAX) throw new Refused('You have too many open offers. Wait for an answer first.', 409, 'friend_trade_many');
    const now = Date.now();
    const { lastID } = await db.run(
      `INSERT INTO friend_trades (user_id, link_id, trade_id, mine, state, at, changed_at, note, give, want) VALUES (?, ?, ?, 1, 'open', ?, ?, ?, ?, ?)`,
      [userId, friend.id, randomId(), now, now, cleanNote(note) || null, JSON.stringify(give), JSON.stringify(want)]
    );
    await tell(profile, friend, lastID);
    return friend;
  });
  if (!link.local_user_id) changed(userId, link.id);
}

async function set(profile, link, row, changes) {
  const columns = Object.keys(changes);
  await db.run(
    `UPDATE friend_trades SET ${columns.map(column => `${column} = ?`).join(', ')}, news = 0, changed_at = ? WHERE id = ?`,
    [...columns.map(column => changes[column]), Date.now(), row.id]
  );
  await tell(profile, link, row.id);
}

// Change a trade, if it is still as `may` wants it, and tell the friend. Inside the
// caller's transaction; act() is the same with one of its own.
async function change(userId, id, may, changes) {
  const profile = await profileOn(userId);
  const row = await own(userId, id);
  if (!may(row)) throw moved();
  const friend = await ownLink(userId, row.link_id);
  await set(profile, friend, row, changes);
  return friend;
}

async function act(userId, id, may, changes) {
  const link = await db.withTransaction(() => change(userId, id, may, changes));
  if (!link.local_user_id) changed(userId, link.id);
}

async function answer(userId, id, yes, note) {
  if (yes || note) await agreedOn(userId);
  decent(note);
  await act(
    userId, id, row => !row.mine && row.state === 'open',
    { state: yes ? 'accepted' : 'declined', answer: cleanNote(note) || null, said_yes: yes ? 1 : 0 }
  );
}
// One's own request, or an agreement either side goes back on before anything was swapped.
const cancel = (userId, id) => act(
  userId, id, row => (row.state === 'open' && row.mine) || (row.state === 'accepted' && !row.done && !row.their_done), { state: 'cancelled' }
);

const agreed = (row) => row.state === 'accepted' && !row.done;

// The cards have changed hands. `move`: take what was given out of this collection and add
// what was got; without it the trade is only marked as finished. Resolves what recording
// the deal said (warnings, the trash batch for an Undo).
async function complete(user, id, move) {
  const row = await own(user.id, id);
  if (!agreed(row)) throw moved();
  if (!move) { await act(user.id, id, agreed, { done: 1 }); return {}; }
  const [give, want] = [JSON.parse(row.give), JSON.parse(row.want)];
  const friend = await ownLink(user.id, row.link_id);
  const given = await pick(user.id, give);
  const result = await recordDeal(user, {
    contactName: friend.nickname || friend.name,
    message: row.note,
    given,
    received: want.map(card => ({
      type: 'card', card_id: card.id, quantity: qtyOf(card), game: card.game,
      condition: card.condition || 'Near Mint', printing: card.printing || 'Normal', language: card.language || 'English',
    })),
    // With the cards or not at all, so pressing it twice cannot swap them twice.
    also: async (arrived) => {
      await change(user.id, id, agreed, { done: 1 });
      const grades = want.flatMap(card => Array(qtyOf(card)).fill(GRADED.exec(card.grade || '')));
      for (const [i, entry] of arrived.entries()) {
        if (grades[i]) await db.run(`UPDATE collection SET grader = ?, grade = ? WHERE id = ? AND user_id = ?`, [grades[i][1], grades[i][2] || null, entry, user.id]);
      }
    },
  });
  if (!friend.local_user_id) changed(user.id, friend.id);
  return { warnings: result.warnings, trash_batch: result.trashBatch };
}

const shown = (row, friend) => ({
  id: row.id, friend: row.link_id, name: friend.nickname || friend.name, picture: friend.shown_picture || null, mine: !!row.mine, state: row.state,
  done: !!row.done, their_done: !!row.their_done, news: !!row.news, at: row.at, changed_at: row.changed_at,
  note: row.note, answer: row.answer, give: JSON.parse(row.give), want: JSON.parse(row.want),
});

// Whether a trade is over for this account.
const OVER = `(state IN ('declined', 'cancelled') OR done = 1)`;

// `finished`: how many of those to show. `more` says that there are others.
async function list(userId, finished = PAGE) {
  const some = Math.max(count(finished, 0, 1e6), PAGE);
  const read = (where, ...params) => db.all(
    `SELECT t.*, l.name, l.nickname, ${OF_LINK} AS shown_picture FROM friend_trades t JOIN friend_links l ON l.id = t.link_id
      WHERE t.user_id = ? AND t.hidden = 0 AND ${where}`, [userId, ...params]
  );
  const standing = await read(`NOT ${OVER} ORDER BY t.changed_at DESC`);
  const over = await read(`${OVER} ORDER BY t.changed_at DESC LIMIT ?`, some + 1);
  const rows = [...standing, ...over.slice(0, some)].sort((a, b) => b.changed_at - a.changed_at);
  return { trades: rows.map(row => shown(row, row)), more: over.length > some };
}

const markSeen = (userId, upTo) => db.run(`UPDATE friend_trades SET news = 0 WHERE user_id = ? AND news = 1 AND changed_at <= ?`, [userId, upTo]);
const clear = (userId) => db.run(`UPDATE friend_trades SET hidden = 1, news = 0 WHERE user_id = ? AND hidden = 0 AND ${OVER}`, [userId]);

// Sending a request is something people can be bothered with, so it can be reported like
// a post (friends/feed.js).
async function report(userId, id, reason) {
  await db.withTransaction(async () => {
    const row = await own(userId, id);
    if (row.mine) throw gone();
    const friend = await ownLink(userId, row.link_id);
    const cards = JSON.parse(row.want).concat(JSON.parse(row.give));
    await db.run(
      `INSERT INTO friend_reports (user_id, friend_name, friend_key, friend_address, reason, head, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [userId, friend.name, friend.public_key, friend.address, reason || null,
        JSON.stringify({ kind: 'trade', count: cards.length, distinct: cards.length, cards: cards.slice(0, 6), note: row.note }), Date.now()]
    );
    if (row.state === 'open') await set(await profileOn(userId), friend, row, { state: 'declined', hidden: 1 });
    else await db.run(`UPDATE friend_trades SET hidden = 1, news = 0 WHERE id = ?`, [id]);
  });
  changed(userId);
}

module.exports = { offer, answer, cancel, complete, list, markSeen, clear, report };
