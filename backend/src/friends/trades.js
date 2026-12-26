// A trade request between two friends, as both sides keep it.
//
// Each side has a row of its own for the same trade, and says only what it did itself:
// whoever asked says what it is about and whether it still stands, whoever was asked says
// yes or no, and each says when it has recorded its cards as swapped. That travels with
// the rest of an account's changes (friends/messages.js), so it arrives once however often
// it is sent, and through a mutual friend as well:
//
//   { k: 'trade', id, at, state, give, want, note, done }   from whoever asked
//   { k: 'trade', id, at, state, answer, done }             from whoever was asked
//
// Nobody can move a card in somebody else's collection. A yes is an agreement; the cards
// themselves go by post or by hand, and each side then records its own half
// (friends/trading.js).
//
// Two words that cross on the way have to end the same on both sides. A request taken
// back beats a yes, unless somebody has recorded the swap by then: that has happened.
//
// Nobody can say yes for somebody else either. A request of theirs is agreed only by this
// account's answer (`said_yes`), whatever their server claims, and one first heard of
// arrives unanswered.
'use strict';

const db = require('../db');
const notices = require('../utils/socialNotices');
const { KEEP_MS, cleanNote, isPostId, numberIn, shelfCardOfFriend, within } = require('./cards');

const LINES_MAX = 40;            // different cards on one side of a trade
const COPIES_MAX = 100;          // and copies of all of them (utils/transferAssets.js)
const SIDE_BYTES = 24 * 1024;
const OPEN_MAX = 20;             // unanswered requests from one friend
const FROM_ONE_MAX = 1000;       // and all of theirs: they are kept for good, so there is an end to them

// One side of a trade, from somebody's JSON.
function cleanSide(raw) {
  let copies = 0;
  const cards = (Array.isArray(raw) ? raw.slice(0, LINES_MAX) : []).map(card => shelfCardOfFriend(card)).filter(Boolean)
    .filter((card) => { copies += card.qty || 1; return copies <= COPIES_MAX; });
  return within(cards.map(({ trade: _, ...card }) => card), SIDE_BYTES);
}

const itemOf = (row) => ({
  k: 'trade', id: row.trade_id, at: row.at, state: row.state, ...(row.done ? { done: true } : {}),
  ...(row.mine ? { give: JSON.parse(row.give), want: JSON.parse(row.want), ...(row.note ? { note: row.note } : {}) }
    : row.answer ? { answer: row.answer } : {}),
});

// A request nobody here has seen: theirs, or one this side has lost and they still have.
async function begin(profile, link, item, now) {
  if (!['open', 'accepted'].includes(item.state)) return false;
  const [give, want] = [cleanSide(item.want), cleanSide(item.give)];
  const at = Math.min(Math.trunc(numberIn(item.at)) || 0, now);
  if (!(give.length || want.length) || at <= 0) return false;
  // Swapped long ago and unknown here: cleared from the list (friends/feed.js purge).
  if (item.done === true && at < now - KEEP_MS) return false;
  const { n, open } = await db.get(`SELECT COUNT(*) AS n, SUM(state = 'open') AS open FROM friend_trades WHERE link_id = ? AND mine = 0`, [link.id]);
  // It arrives unanswered even when they have it as agreed (this side lost its row, and
  // the answer with it): only this account says yes. So each one counts toward the limit.
  if (n >= FROM_ONE_MAX || open >= OPEN_MAX) return false;
  const news = !link.muted && item.state === 'open' && at >= link.news_from - 1000;
  await db.run(
    `INSERT INTO friend_trades (user_id, link_id, trade_id, mine, state, their_done, news, at, changed_at, note, give, want)
     VALUES (?, ?, ?, 0, 'open', ?, ?, ?, ?, ?, ?, ?)`,
    [profile.user_id, link.id, item.id, item.done === true ? 1 : 0, news ? 1 : 0, at, now, cleanNote(item.note) || null,
      JSON.stringify(give), JSON.stringify(want)]
  );
  if (news) await notices.friendTrade(link, 'offered', { give, want, note: cleanNote(item.note) });
  return true;
}

function stateAfter(row, item) {
  // A swap says they said yes to our request. Of theirs, it takes our own yes.
  if (item.done === true && ['open', 'cancelled'].includes(row.state) && (row.mine || row.said_yes)) return 'accepted';
  if (row.mine && row.state === 'open' && ['accepted', 'declined', 'cancelled'].includes(item.state)) return item.state;
  // They lost their yes (an old backup) and have answered no since.
  if (row.mine && row.state === 'accepted' && !row.done && !row.their_done && item.state === 'declined') return 'declined';
  if (item.state === 'cancelled' && !row.done && ['open', 'accepted'].includes(row.state)) return 'cancelled';
  return row.state;
}

// What a friend says about a trade, inside the transaction that reads their message.
async function apply(profile, link, item, now = Date.now()) {
  if (!isPostId(item.id)) return false;
  const row = await db.get(`SELECT * FROM friend_trades WHERE link_id = ? AND trade_id = ?`, [link.id, item.id]);
  if (!row) return begin(profile, link, item, now);
  const state = stateAfter(row, item);
  const theirDone = row.their_done || item.done === true ? 1 : 0;
  const answer = row.mine ? cleanNote(item.answer) || row.answer : row.answer;
  if (state === row.state && theirDone === row.their_done && answer === row.answer) return false;
  await db.run(
    `UPDATE friend_trades SET state = ?, their_done = ?, answer = ?, news = ?, hidden = 0, changed_at = ? WHERE id = ?`,
    [state, theirDone, answer, link.muted ? row.news : 1, now, row.id]
  );
  const event = state !== row.state ? state : theirDone && !row.their_done && state === 'accepted' ? 'swapped' : null;
  if (event && !link.muted) {
    await notices.friendTrade(link, event, { give: JSON.parse(row.give), want: JSON.parse(row.want), note: event === 'swapped' ? null : answer });
  }
  return true;
}

// Two friends who are on one server from now on (friends/profile.js meetAgain): what
// either had said and the other not read yet.
async function catchUp(profile, link, other, theirs) {
  for (const [to, on, by] of [[profile, link, theirs], [other, theirs, link]]) {
    for (const row of await db.all(`SELECT * FROM friend_trades WHERE link_id = ? ORDER BY id`, [by.id])) await apply(to, on, itemOf(row));
  }
}

module.exports = { LINES_MAX, COPIES_MAX, OPEN_MAX, cleanSide, itemOf, apply, catchUp };
