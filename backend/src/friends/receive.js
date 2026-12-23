// A sealed message has arrived for an account here: who is it from, may they, and what
// does it change. The same for one that came in a request and one that a mutual friend
// was holding (friends/mail.js).
//
// Nobody unknown costs more than two indexed reads. The arithmetic of opening a message
// is only done for a key this account already has, or for one that names a friend code
// the account has handed out.
'use strict';

const db = require('../db');
const notices = require('../utils/socialNotices');
const keys = require('./keys');
const { cleanAddress } = require('./address');
const { cleanName } = require('./cards');
const envelopes = require('./envelope');
const { linkTo, hasRoom, makeLink, forget, changed } = require('./links');
const { apply, writtenAt } = require('./messages');
const { profileOf, epochOf, nextSeq } = require('./profile');

const NAMELESS = '?';

const findInvite = (profile, hash, now) => db.get(
  `SELECT hash FROM friend_invites WHERE hash = ? AND user_id = ? AND expires_at > ?`, [hash, profile.user_id, now]
);

// Somebody using a friend code: a friend from here on, without another question, since
// handing out the code was the answer. The code is spent by it, in the same transaction,
// so two people who both have it cannot both come in.
async function letIn(profile, envelope, message, now) {
  if (typeof message.secret !== 'string' || keys.hash(message.secret) !== envelope.i) return null;
  return db.withTransaction(async () => {
    if (!(await hasRoom(profile.user_id))) return null;
    const spent = await db.run(
      `DELETE FROM friend_invites WHERE hash = ? AND user_id = ? AND expires_at > ?`, [envelope.i, profile.user_id, now]
    );
    if (!spent.changes) return null;
    const link = await makeLink({
      userId: profile.user_id, publicKey: envelope.from, status: 'friends', name: cleanName(message.name) || NAMELESS,
      address: cleanAddress(message.address), carries: message.carries, clock: writtenAt(message, now), now,
    });
    await notices.friendAdded(link);
    return link;
  });
}

// A friend with an account here who writes from somewhere else has moved: they restored
// their backup on another server. What they posted here is dropped, because the same
// posts now come from there. Only what they posted since the move is news.
async function movedAway(link, since) {
  await db.withTransaction(async () => {
    await db.run(
      `UPDATE friend_links SET local_user_id = NULL, log_id = NULL, seq = 0, acked = 0, news_from = ? WHERE id = ?`, [since, link.id]
    );
    await db.run(`DELETE FROM friend_inbox WHERE link_id = ?`, [link.id]);
    // What was written into their database from here has to be sent to the new one.
    for (const { id } of await db.all(`SELECT id FROM friend_trades WHERE link_id = ? ORDER BY id`, [link.id])) {
      await db.run(`UPDATE friend_trades SET seq = ? WHERE id = ?`, [await nextSeq(link.user_id), id]);
    }
  });
  changed(link.user_id);
}

// null when there is nothing to answer: not a message for this account, or not from
// anybody it knows. Otherwise { link, message } and one of
//   gone     they removed this account, and are now removed here too
//   removed  this account removed or blocked them, and they should be told
async function receive(profile, envelope, { direct = true, now = Date.now() } = {}) {
  let link = await linkTo(profile.user_id, envelope.from);
  const known = !!link && (link.status === 'friends' || link.status === 'asked');
  const barred = !!link && link.status === 'blocked';
  const invited = !known && !barred && !!envelope.i && !!(await findInvite(profile, envelope.i, now));
  if (!known && !invited && !(link && ['blocked', 'leaving'].includes(link.status))) return null;

  const message = envelopes.open(profile, envelope);
  if (!message) return null;
  if (!known && !invited) return { link, message, removed: true };

  if (message.bye) {
    // Held mail can bring a goodbye from before the two were friends again.
    if (!known || writtenAt(message, now) <= link.clock) return null;
    await forget(link);
    return { link, message, gone: true };
  }
  if (!known) {
    link = await letIn(profile, envelope, message, now);
    if (!link) return null;
  } else {
    if (link.local_user_id) {
      const here = await profileOf(link.local_user_id);
      if (here && here.enabled && epochOf(message.log) <= epochOf(here.log_id)) return null;
      await movedAway(link, Math.min(now, epochOf(message.log)));
    }
    // They used this account's code while it was using theirs: that one is spent too.
    if (envelope.i) await db.run(`DELETE FROM friend_invites WHERE hash = ? AND user_id = ?`, [envelope.i, profile.user_id]);
  }
  const was = link;
  link = await apply(profile, link.id, message, { now, direct });
  if (!link) return null;
  if (link.status !== was.status || link.address !== was.address || link.carries !== was.carries) changed(profile.user_id);
  return { link, message };
}

module.exports = { receive };
