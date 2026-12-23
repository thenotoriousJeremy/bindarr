// The rows of friend_links, for everything that makes, changes or drops one: the
// routes (friends/people.js) and what arrives from other servers (friends/receive.js).
'use strict';

const db = require('../db');
const contact = require('./contact');

// Enough for anybody, and what one server can keep calling: a thousand friends elsewhere
// are three or four calls a second. What goes with it is the size of the key cache
// (friends/keys.js) and how often one address may call here (middleware/auth.js).
const MAX_FRIENDS = 1024;

// Told whose friends changed, so that calls to them can be planned again
// (friends/sync.js), and which of them to call soon. It reads the rows later, once
// whatever changed them is committed.
let listener = () => {};
const onChange = (fn) => { listener = fn || (() => {}); };
const changed = (userId, soon = null) => listener(userId, soon);

const linkTo = (userId, publicKey) => db.get(
  `SELECT * FROM friend_links WHERE user_id = ? AND public_key = ?`, [userId, publicKey]
);
// One of an account's friends, by the number the page knows them by. Somebody it only
// follows is none (friends/follow.js).
const ownLink = (userId, id) => db.get(`SELECT * FROM friend_links WHERE id = ? AND user_id = ? AND status <> 'following'`, [id, userId]);

async function hasRoom(userId) {
  const { n } = await db.get(`SELECT COUNT(*) AS n FROM friend_links WHERE user_id = ? AND status IN ('asked', 'friends')`, [userId]);
  return n < MAX_FRIENDS;
}

// A new link. One left from before with the same person starts over: whatever was read,
// muted or nicknamed then belongs to a friendship that ended.
async function makeLink({
  userId, publicKey, localUserId = null, status, name, address = null, secret = null, carries = 0, clock = 0, fresh = false, now = Date.now(),
}) {
  await db.run(
    `INSERT INTO friend_links (user_id, public_key, local_user_id, status, name, address, secret, carries, clock, fresh, news_from, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, public_key) DO UPDATE SET
       local_user_id = excluded.local_user_id, status = excluded.status, name = excluded.name, address = excluded.address,
       secret = excluded.secret, carries = excluded.carries, clock = excluded.clock, fresh = excluded.fresh,
       news_from = excluded.news_from, created_at = excluded.created_at,
       nickname = NULL, muted = 0, picture = NULL, picture_told = NULL, log_id = NULL, seq = 0, acked = 0, direct_at = NULL, mail_at = NULL,
       mailed_seq = 0, mailed_ack = 0, mailed_at = NULL`,
    [userId, publicKey, localUserId, status, name, address, secret, carries ? 1 : 0, clock, fresh ? 1 : 0, now, now]
  );
  const link = await linkTo(userId, publicKey);
  contact.forget(link.id);
  changed(userId);
  return link;
}

// Gone, with everything that came from them: their posts, reactions and held mail go
// with the row.
async function forget(link) {
  await db.run(`DELETE FROM friend_links WHERE id = ?`, [link.id]);
  contact.forget(link.id);
  changed(link.user_id);
}

module.exports = { MAX_FRIENDS, onChange, changed, linkTo, ownLink, hasRoom, makeLink, forget };
