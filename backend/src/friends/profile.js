// An account's own side of Friends: whether it is on, its key, and what it shares.
//
// Its owner turns it on, or the server does for all its members (friends/members.js), and
// nothing from before then is ever posted. Turned off again, it stops posting and stops answering friends; its key, friends and
// posts are kept, so turning it back on carries on where it left off. An account that
// came with a backup is in that same state (friends/backup.js).
'use strict';

const db = require('../db');
const { backfill } = require('./delivery');
const keys = require('./keys');
const { changed } = require('./links');
const trades = require('./trades');

// Accounts with Friends on, so that recording history for everyone else costs nothing.
const sharing = new Set();

async function loadSharing() {
  sharing.clear();
  for (const row of await db.all(`SELECT user_id FROM friend_profiles WHERE enabled = 1`)) sharing.add(row.user_id);
  return sharing.size;
}

const profileOf = (userId) => db.get(`SELECT * FROM friend_profiles WHERE user_id = ?`, [userId]);

// A log id says which run of change numbers `seq` counts, and which of two runs is the
// newer: "<when it began>.<random>". `after` is an earlier log of the same account,
// which the new one has to come after even on a machine whose clock is behind.
const epochOf = (logId) => {
  const at = typeof logId === 'string' ? parseInt(logId.split('.')[0], 36) : NaN;
  return Number.isFinite(at) ? at : 0;
};
const newLogId = (after = null) => `${Math.max(Date.now(), epochOf(after) + 1).toString(36)}.${keys.randomId(6)}`;
const isLogId = (text) => typeof text === 'string' && /^[0-9a-z]{1,12}\.[A-Za-z0-9_-]{4,20}$/.test(text);

// Begin a new log: friends are told by its name, and read everything again from the
// start. For an account whose numbers can no longer be trusted to be new ones.
async function newLog(userId) {
  const { log_id: old } = await db.get(`SELECT log_id FROM friend_profiles WHERE user_id = ?`, [userId]);
  await db.run(`UPDATE friend_profiles SET log_id = ? WHERE user_id = ?`, [newLogId(old), userId]);
  await db.run(`UPDATE friend_links SET acked = 0, mailed_seq = 0 WHERE user_id = ?`, [userId]);
}

// Friends follow the newest copy of an account. When there are two (a backup restored on
// a new server, with the old one still running), this makes the one it is called on the
// newest. Its owner's choice, never made for them.
async function takeOver(userId) {
  await db.withTransaction(() => newLog(userId));
  changed(userId);
}

// Friends on this server, to an account that came back with a backup: each knows the
// other as somebody elsewhere. From here on they are two accounts here again, whose posts
// are read from the database, so what came over the network for them goes.
async function meetAgain(userId) {
  const { public_key: ownKey } = await profileOf(userId);
  const pairs = await db.all(
    `SELECT mine.id AS mine, theirs.id AS theirs, mine.log_id AS known, other.user_id AS other, other.log_id AS log
       FROM friend_links mine
       JOIN friend_profiles other ON other.public_key = mine.public_key
       JOIN friend_links theirs ON theirs.user_id = other.user_id AND theirs.public_key = ?
      WHERE mine.user_id = ? AND mine.local_user_id IS NULL AND mine.status = 'friends' AND theirs.status = 'friends'`,
    [ownKey, userId]
  );
  const linkOf = (id) => db.get(`SELECT * FROM friend_links WHERE id = ?`, [id]);
  for (const { mine, theirs, known, other, log } of pairs) {
    if (epochOf(log) < epochOf(known)) continue;   // they moved away, and this is what they left behind
    for (const [link, there] of [[mine, other], [theirs, userId]]) {
      await db.run(
        `UPDATE friend_links SET local_user_id = ?, address = NULL, secret = NULL, log_id = NULL, seq = 0, acked = 0 WHERE id = ?`,
        [there, link]
      );
      await db.run(`DELETE FROM friend_posts WHERE link_id = ?`, [link]);
    }
    await trades.catchUp(await profileOf(userId), await linkOf(mine), await profileOf(other), await linkOf(theirs));
    await backfill(await linkOf(theirs));
    changed(other);
  }
}

// Everything recorded up to here is not news: it was there before Friends was turned
// on, or came back with a restored backup.
const lastEventId = async () => (await db.get(`SELECT COALESCE(MAX(id), 0) AS id FROM collection_events`)).id;

async function makeProfile(userId, name, { cursor = 0, byServer = false, closed = false } = {}) {
  const pair = keys.newKeys();
  await db.run(
    `INSERT INTO friend_profiles (user_id, enabled, closed, name, public_key, secret_key, log_id, event_cursor, open_here, by_server, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    [userId, closed ? 0 : 1, closed ? 1 : 0, name, pair.publicKey, pair.secretKey, newLogId(), cursor, byServer ? 1 : 0, Date.now()]
  );
}

// `byServer`: nobody asked for it, so an account whose owner has chosen in the meantime is
// left as it is.
async function turnOn(userId, name, { byServer = false } = {}) {
  const done = await db.withTransaction(async () => {
    const before = byServer && await profileOf(userId);
    if (before && (before.enabled || !before.by_server)) return false;
    const cursor = await lastEventId();
    const changed = await db.run(
      `UPDATE friend_profiles SET enabled = 1, closed = 0, name = ?, event_cursor = ? WHERE user_id = ?`, [name, cursor, userId]
    );
    if (changed.changes) return true;
    await makeProfile(userId, name, { cursor, byServer });
    return true;
  });
  if (!done) return;
  sharing.add(userId);
  // What friends on this server posted while it was off. The others send theirs.
  await db.withTransaction(async () => {
    await meetAgain(userId);
    const here = await db.all(
      `SELECT * FROM friend_links WHERE user_id = ? AND local_user_id IS NOT NULL AND status = 'friends'`, [userId]
    );
    for (const link of here) await backfill(link);
  });
}

// A sitting still open is dropped: it was never posted, and its owner has just said
// not to post.
async function turnOff(userId) {
  await db.withTransaction(async () => {
    await db.run(`UPDATE friend_profiles SET enabled = 0 WHERE user_id = ?`, [userId]);
    await db.run(`DELETE FROM friend_posts WHERE user_id = ? AND state IN ('open', 'held') AND state = 'open'`, [userId]);
  });
  sharing.delete(userId);
}

// Its owner wants no feed: off, and its tab goes from the app too. Also for an account that
// never had it on, which gets a nameless profile to remember that by, so that the server does
// not turn it on for them later (friends/members.js).
async function close(userId) {
  if (!(await profileOf(userId))) {
    await makeProfile(userId, '', { closed: true });
    return;
  }
  await turnOff(userId);
  await db.run(`UPDATE friend_profiles SET closed = 1, by_server = 0 WHERE user_id = ?`, [userId]);
}

// The tab again. On as it was before, for whoever had it on; anybody else reads first what
// it is, and turns it on there.
async function reopen(userId) {
  const profile = await profileOf(userId);
  if (!profile || !profile.closed) return;
  if (profile.name) await turnOn(userId, profile.name);
  else await db.run(`UPDATE friend_profiles SET closed = 0 WHERE user_id = ?`, [userId]);
}

// Its owner has read the terms and agreed. What was added before then is not posted: a card
// read by composer.compose without this is passed over, so read up to here first.
// A post still open from before there were terms goes too.
const agree = (userId, now = Date.now()) => db.withTransaction(async () => {
  const { changes } = await db.run(`UPDATE friend_profiles SET terms_at = ? WHERE user_id = ? AND terms_at IS NULL`, [now, userId]);
  if (changes) await db.run(`DELETE FROM friend_posts WHERE user_id = ? AND state IN ('open', 'held') AND state = 'open'`, [userId]);
});

// Change what the account shares, or its name. `changes` is columns and values that
// have been checked (routes/friends.js).
async function save(userId, changes) {
  const columns = Object.keys(changes);
  if (!columns.length) return;
  await db.withTransaction(async () => {
    await db.run(
      `UPDATE friend_profiles SET ${columns.map(column => `${column} = ?`).join(', ')} WHERE user_id = ?`,
      [...columns.map(column => changes[column]), userId]
    );
    // Friends elsewhere read the new name in the next message.
    if (changes.name) await db.run(`UPDATE friend_links SET name = ? WHERE local_user_id = ?`, [changes.name, userId]);
    if (changes.carries === 0) await db.run(`DELETE FROM friend_mail WHERE user_id = ?`, [userId]);
  });
}

// The next change number, for the post, retraction or reaction being written. Only
// inside that write's transaction, so a friend reading "everything after N" can never
// miss one that commits late.
async function nextSeq(userId) {
  await db.run(`UPDATE friend_profiles SET seq = seq + 1 WHERE user_id = ?`, [userId]);
  return (await db.get(`SELECT seq FROM friend_profiles WHERE user_id = ?`, [userId])).seq;
}

const gamesOf = (profile) => {
  if (!profile.games) return null;
  try {
    const list = JSON.parse(profile.games);
    return Array.isArray(list) ? list : null;
  } catch { return null; }
};

module.exports = {
  sharing, loadSharing, profileOf, turnOn, turnOff, close, reopen, takeOver, agree, save, nextSeq, gamesOf, newLogId, newLog, epochOf, isLogId, lastEventId,
};
