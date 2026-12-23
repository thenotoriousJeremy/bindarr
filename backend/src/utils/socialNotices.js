// What another person did, put into words and queued for whoever it concerns: trades
// between members, trades and requests between friends, and a friend's post with cards
// from the reader's wishlist. notify.tell() decides whether anybody hears it.
//
// Every one of these is awaited inside the transaction that does the thing, never throws,
// and costs one indexed read when nobody listens. Names, cards and notes from a friend
// have been through friends/cards.js by the time they get here.
'use strict';

const db = require('../db');
const { tell } = require('../notify');
const { friendMessage, tradeMessage, wantedPostMessage } = require('./notifyPayloads');
const { MAX_SHOWN } = require('../friends/wants');

const DAY_MS = 24 * 60 * 60 * 1000;
// Somebody who has just used a friend code is looking at the page that says it worked.
const STILL_THERE_MS = 2 * 60 * 1000;

const nameOf = (link) => link.nickname || link.name;

// --- Trades between members (routes/transfers.js, routes/historicalTrades.js) ---------

// One line per card, with how many, from rows that can hold one copy each.
function counted(items) {
  const cards = new Map();
  for (const { snapshot, quantity } of items) {
    const name = snapshot.name || snapshot.product_name;
    if (name) cards.set(name, (cards.get(name) || 0) + (quantity || 1));
  }
  return [...cards].map(([name, qty]) => ({ name, qty }));
}

// `to` is the member who is told, `from` and `name` whoever did it.
function tellMember({ to, from, name, event, note, itemsSql, id }) {
  return tell(to, 'friends', async () => {
    const items = (await db.all(itemsSql, [id])).map(i => ({ ...i, snapshot: JSON.parse(i.item_snapshot) }));
    return tradeMessage({
      event, name, note, get: counted(items.filter(i => i.to_user_id === to)), give: counted(items.filter(i => i.from_user_id === to)),
    });
  }, { key: `trade:member:${from}` });
}

// event: offered, countered or cancelled (by its proposer), accepted or declined (by the other).
async function memberTrade(id, event) {
  const row = await db.get(`SELECT * FROM user_transfers WHERE id = ?`, [id]);
  if (!row) return;
  const byProposer = ['offered', 'countered', 'cancelled'].includes(event);
  await tellMember({
    id, itemsSql: `SELECT from_user_id, to_user_id, quantity, item_snapshot FROM user_transfer_items WHERE transfer_id = ? ORDER BY id`,
    ...(byProposer ? { to: row.recipient_id, from: row.proposer_id, name: row.proposer_name }
      : { to: row.proposer_id, from: row.recipient_id, name: row.recipient_name }),
    event: event === 'offered' && row.transfer_type === 'gift' ? 'gift' : event,
    note: ['offered', 'countered'].includes(event) ? row.message : null,
  });
}

// event: recorded (by whoever wrote it down), confirmed or disputed (by the other).
async function memberRecord(id, event) {
  const row = await db.get(`SELECT * FROM historical_trades WHERE id = ?`, [id]);
  if (!row) return;
  await tellMember({
    id, event, itemsSql: `SELECT from_user_id, to_user_id, quantity, item_snapshot FROM historical_trade_items WHERE trade_id = ? ORDER BY id`,
    ...(event === 'recorded' ? { to: row.recipient_id, from: row.creator_id, name: row.creator_name }
      : { to: row.creator_id, from: row.recipient_id, name: row.recipient_name }),
    note: event === 'recorded' ? row.message : null,
  });
}

// --- Friends (friends/) -------------------------------------------------------------

const cardsOf = (cards) => cards.map(c => ({ name: c.printed || c.name, qty: c.qty || 1 }));

// `give` and `want` as this account's own row of the trade has them (friends/trades.js).
const friendTrade = (link, event, { give, want, note = null }) => tell(link.user_id, 'friends', () => tradeMessage({
  event, name: nameOf(link), note, get: cardsOf(want), give: cardsOf(give),
}), { key: `trade:friend:${link.public_key}` });

const friendRequest = (link) => tell(link.user_id, 'friends', () => friendMessage('request', nameOf(link)),
  { key: `friend_request:${link.public_key}`, most: 1, withinMs: DAY_MS });

// `since`: when this account asked, for one who may still be looking at the page.
async function friendAdded(link, { since = 0, now = Date.now() } = {}) {
  if (now - since < STILL_THERE_MS) return;
  await tell(link.user_id, 'friends', () => friendMessage('added', nameOf(link)),
    { key: `friend_added:${link.public_key}`, most: 1, withinMs: DAY_MS });
}

// `wanted`: friend_inbox.wants, the post's cards that are on this account's wishlist.
const wantedPost = (userId, linkId, wanted) => tell(userId, 'wishlist', async () => {
  const link = await db.get(`SELECT name, nickname FROM friend_links WHERE id = ? AND user_id = ?`, [linkId, userId]);
  const cards = JSON.parse(wanted);
  return link ? wantedPostMessage(nameOf(link), cards, cards.length >= MAX_SHOWN) : null;
}, { key: `wanted:${linkId}` });

module.exports = { memberTrade, memberRecord, friendTrade, friendRequest, friendAdded, wantedPost };
