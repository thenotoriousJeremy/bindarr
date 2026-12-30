// Making, answering and ending friendships, for the account's own side of them
// (routes/friends.js). What the other side's server does about it is friends/receive.js.
//
// Two accounts on one server are two rows, written together: nothing is sent, and
// neither can be in a state the other does not know of. A block is the exception, and
// is only ever visible to whoever made it.
'use strict';

const db = require('../db');
const backgroundWork = require('../utils/backgroundWork');
const notices = require('../utils/socialNotices');
const contact = require('./contact');
const keys = require('./keys');
const { mode, ownAddress } = require('./address');
const { MAX_NAME, cleanName, cleanText } = require('./cards');
const { LIFETIME_MS, encodeCode, parseCode } = require('./codes');
const { MUTED, backfill } = require('./delivery');
const { membersMeet } = require('./members');
const envelopes = require('./envelope');
const { linkTo, ownLink, hasRoom, makeLink, forget, changed } = require('./links');
const { OF_LINK } = require('./pictures');
const { parting } = require('./messages');
const { profileOf } = require('./profile');
const { post } = require('./transport');
const { offends } = require('./words');

const INVITES_MAX = 20;

// Something the person asked for that cannot be done, said in words they can be shown.
// `code` is for the page, which has its own words for it in the interface language
// (frontend/src/utils/apiError.js), and `params` what those need.
class Refused extends Error {
  constructor(message, status = 400, code = null, params = null) {
    super(message);
    Object.assign(this, { status, code, params });
  }
}

async function profileOn(userId) {
  const profile = await profileOf(userId);
  if (!profile || !profile.enabled) throw new Refused('Turn on Friends first', 409, 'friends_off');
  return profile;
}

// The same, for whatever lets others see something of this account's: its owner has agreed to
// the terms. Somebody who has not can still read, hide, report, block and turn it off.
async function agreedOn(userId) {
  const profile = await profileOn(userId);
  if (!profile.terms_at) throw new Refused("Agree to the terms first. If you don't see them on the feed, update the app.", 409, 'friends_terms');
  return profile;
}

// Typed text that friends would read. Refused here, so its writer knows; what comes in from
// elsewhere is starred out instead (friends/cards.js).
function decent(...texts) {
  if (texts.some(text => typeof text === 'string' && offends(text))) {
    throw new Refused("That has a word your friends shouldn't have to read. Change it and try again.", 400, 'friend_words');
  }
}

const full = () => new Refused('Your friends list is full. Remove someone to add another.', 409, 'friends_full');
const gone = () => new Refused("You're no longer friends", 404, 'friend_gone');
const blocked = () => new Refused('You blocked this person. Unblock them first.', 409, 'friend_blocked');
const hereOnly = () => new Refused("This server doesn't allow friends from other servers", 403, 'friends_here_only');

// --- Two accounts on this server ------------------------------------------------

// `a` did this, so `b` is told. `fresh`: `b` was not asked, and sees that on the page too.
async function befriend(a, b, { fresh = false } = {}) {
  const link = await db.withTransaction(async () => {
    const mine = await makeLink({ userId: a.user_id, publicKey: b.public_key, localUserId: b.user_id, status: 'friends', name: b.name });
    const theirs = await makeLink({ userId: b.user_id, publicKey: a.public_key, localUserId: a.user_id, status: 'friends', name: a.name, fresh });
    await backfill(mine);
    await backfill(theirs);
    await notices.friendAdded(theirs);
    return mine;
  });
  return link;
}

// Friends at once with somebody who lets members of this server add them (open_here), and
// a request to anybody else. One who blocked this account, or has no room, looks like the latter.
async function ask(userId, otherId) {
  const profile = await profileOn(userId);
  const other = await membersMeet()
    && await db.get(`SELECT * FROM friend_profiles WHERE user_id = ? AND enabled = 1 AND listed = 1`, [otherId]);
  if (!other || other.user_id === userId) throw new Refused("They haven't turned on Friends", 404, 'friend_not_here');
  return db.withTransaction(async () => {
    const mine = await linkTo(userId, other.public_key);
    const theirs = await linkTo(other.user_id, profile.public_key);
    if (mine && mine.status === 'blocked') throw blocked();
    if (mine && mine.status === 'friends') return mine;
    if (!(await hasRoom(userId))) throw full();
    if (mine && mine.status === 'asking') return befriend(profile, other);
    if (other.open_here && theirs?.status !== 'blocked' && await hasRoom(other.user_id)) return befriend(profile, other, { fresh: true });
    if (!theirs || theirs.status !== 'blocked') {
      const request = await makeLink({ userId: other.user_id, publicKey: profile.public_key, localUserId: userId, status: 'asking', name: profile.name });
      await notices.friendRequest(request);
    }
    return makeLink({ userId, publicKey: other.public_key, localUserId: other.user_id, status: 'asked', name: other.name });
  });
}

async function accept(userId, id) {
  const profile = await profileOn(userId);
  const link = await ownLink(userId, id);
  const other = link && link.status === 'asking' && await profileOf(link.local_user_id);
  if (!other) throw new Refused('That friend request is gone', 404, 'friend_request_gone');
  if (!(await hasRoom(userId))) throw full();
  return befriend(profile, other);
}

// --- Friend codes ---------------------------------------------------------------

async function invite(userId, now = Date.now()) {
  if (mode() !== 'on') throw hereOnly();
  const profile = await profileOn(userId);
  const secret = keys.randomId(16);
  const expiresAt = now + LIFETIME_MS;
  await db.withTransaction(async () => {
    await db.run(`DELETE FROM friend_invites WHERE user_id = ? AND expires_at <= ?`, [userId, now]);
    await db.run(
      `DELETE FROM friend_invites WHERE hash IN (SELECT hash FROM friend_invites WHERE user_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET ?)`,
      [userId, INVITES_MAX - 1]
    );
    await db.run(
      `INSERT INTO friend_invites (hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`, [keys.hash(secret), userId, expiresAt, now]
    );
  });
  const address = await ownAddress();
  const code = encodeCode({ publicKey: profile.public_key, secret, expiresAt, name: profile.name, address });
  // As a link too, where this server's pages can be opened at that address: a port that is
  // only for friends' servers (FRIENDS_PUBLIC_URL) has none. After the "#", so the secret
  // is never sent to a server or kept in its log.
  const link = address && !process.env.FRIENDS_PUBLIC_URL ? `${address}/friends#${code}` : null;
  return { code, link, address, expires_at: expiresAt };
}

const cancelInvites = (userId) => db.run(`DELETE FROM friend_invites WHERE user_id = ?`, [userId]);

async function useCode(userId, pasted, now = Date.now()) {
  if (mode() !== 'on') throw hereOnly();
  const profile = await profileOn(userId);
  const code = parseCode(pasted, now);
  if (!code.ok) {
    throw new Refused({
      none: 'That\'s not a friend code. They start with "bindarr1".',
      damaged: 'That code is missing a piece. Copy all of it and try again.',
      expired: 'That friend code has expired. Ask for a new one.',
    }[code.reason], 400, `friend_code_${code.reason}`);
  }
  if (code.publicKey === profile.public_key) {
    throw new Refused("That's your own code. Send it to a friend.", 400, 'friend_code_own');
  }
  const link = await linkTo(userId, code.publicKey);
  const friends = !!link && link.status === 'friends';
  if (friends && link.local_user_id) {
    const name = link.nickname || link.name;
    throw new Refused(`You and ${name} are already friends`, 409, 'friends_already', { name });
  }
  if (link && link.status === 'blocked') throw blocked();
  if (!friends && !(await hasRoom(userId))) throw full();

  // Somebody with an account here. Their code is their yes, as it is from elsewhere.
  const here = await db.get(`SELECT * FROM friend_profiles WHERE public_key = ? AND enabled = 1`, [code.publicKey]);
  if (here) {
    const used = new Refused('That friend code was already used. Ask for a new one.', 409, 'friend_code_used');
    return db.withTransaction(async () => {
      const theirs = await linkTo(here.user_id, profile.public_key);
      if (theirs && theirs.status === 'blocked') throw used;
      const spent = await db.run(
        `DELETE FROM friend_invites WHERE hash = ? AND user_id = ? AND expires_at > ?`, [keys.hash(code.secret), here.user_id, now]
      );
      if (!spent.changes) throw used;
      return befriend(profile, here);
    });
  }
  // A friend already, who has moved or no longer knows this account: a new code says where
  // they are now, and lets this account back in.
  if (friends) {
    await db.run(`UPDATE friend_links SET address = COALESCE(?, address), secret = ? WHERE id = ?`, [code.address, code.secret, link.id]);
    changed(userId, link.id);
    return ownLink(userId, link.id);
  }
  // Called straight away when there is an address to call (friends/sync.js). Without one
  // it waits for them to use this account's code, or for a mutual friend to pass it on.
  return makeLink({
    userId, publicKey: code.publicKey, status: 'asked', name: code.name || '?', address: code.address, secret: code.secret, clock: now, now,
  });
}

// --- Ending one -----------------------------------------------------------------

// Everything of theirs that is here goes at once. Their side is told: in the database
// for somebody on this server, and by the next exchange for anybody else, which is what
// takes this account's posts off their server too.
async function part(userId, link) {
  await db.run(`DELETE FROM friend_trades WHERE link_id = ?`, [link.id]);
  if (link.local_user_id) {
    const profile = await profileOf(userId);
    const theirs = profile && await linkTo(link.local_user_id, profile.public_key);
    for (const [who, author] of [[userId, link.local_user_id], [link.local_user_id, userId]]) {
      await db.run(
        `DELETE FROM friend_reactions WHERE user_id = ? AND post IN (SELECT id FROM friend_posts WHERE user_id = ? AND link_id IS NULL)`,
        [who, author]
      );
    }
    if (theirs && theirs.status !== 'blocked') await forget(theirs);
    return;
  }
  await db.run(`DELETE FROM friend_posts WHERE link_id = ?`, [link.id]);
  await db.run(`DELETE FROM friend_reactions WHERE link_id = ?`, [link.id]);
  await db.run(`DELETE FROM friend_mail WHERE from_link = ? OR to_link = ?`, [link.id, link.id]);
}

// Also how a request is declined or taken back, and how somebody is unblocked.
async function remove(userId, id, now = Date.now()) {
  const link = await ownLink(userId, id);
  if (!link || link.status === 'leaving') throw gone();
  await db.withTransaction(async () => {
    if (link.status !== 'blocked') await part(userId, link);
    if (link.local_user_id || link.status !== 'friends') return forget(link);
    return db.run(
      `UPDATE friend_links SET status = 'leaving', created_at = ?, mailed_at = NULL WHERE id = ?`, [now, link.id]
    );
  });
  changed(userId, link.id);
}

// Like removing, and they cannot come back: their code, request or message is refused
// until this account unblocks them. On another server they are told they were removed,
// by one call now or whenever they next call.
async function block(userId, id) {
  const link = await ownLink(userId, id);
  if (!link || link.status === 'leaving') throw gone();
  await db.withTransaction(async () => {
    await part(userId, link);
    await db.run(`UPDATE friend_links SET status = 'blocked', secret = NULL, muted = 0, carries = 0 WHERE id = ?`, [link.id]);
    await db.run(`DELETE FROM friend_inbox WHERE link_id = ?`, [link.id]);
  });
  contact.forget(link.id);
  changed(userId);
  if (link.status === 'friends' && !link.local_user_id && link.address && mode() === 'on') {
    const profile = await profileOf(userId);
    backgroundWork.start('friends goodbye', () => post(link.address, envelopes.seal(profile, { ...link, secret: null }, parting(profile, link))))
      .catch(() => {});   // they will hear it when they call
  }
}

// --- The rest -------------------------------------------------------------------

async function edit(userId, id, { nickname, muted, fresh }) {
  const link = await ownLink(userId, id);
  if (!link || link.status === 'leaving') throw gone();
  await db.withTransaction(async () => {
    if (nickname !== undefined) await db.run(`UPDATE friend_links SET nickname = ? WHERE id = ?`, [cleanText(nickname, MAX_NAME) || null, link.id]);
    if (fresh === false) await db.run(`UPDATE friend_links SET fresh = 0 WHERE id = ?`, [link.id]);
    if (muted !== undefined) {
      await db.run(`UPDATE friend_links SET muted = ? WHERE id = ?`, [muted ? 1 : 0, link.id]);
      await db.run(
        `UPDATE friend_inbox SET hidden = ? WHERE link_id = ? AND hidden = ?`, muted ? [MUTED, link.id, 0] : [0, link.id, MUTED]
      );
      if (muted) {
        await db.run(`UPDATE friend_reactions SET news_for = NULL WHERE news_for = ? AND who = ?`, [userId, link.public_key]);
        await db.run(`UPDATE friend_trades SET news = 0 WHERE user_id = ? AND news = 1 AND link_id = ?`, [userId, link.id]);
      }
    }
  });
  return ownLink(userId, id);
}

// Members of this server who can be asked: Friends on, not hidden from this list, and
// not already a friend, asked or blocked. `open`: adding them needs no yes. Nobody, where
// an admin does not want members to find each other.
const directory = async (userId) => (!await membersMeet() ? [] : db.all(
  `SELECT p.user_id AS id, p.name, p.picture, p.open_here AS open FROM friend_profiles p
    WHERE p.enabled = 1 AND p.listed = 1 AND p.user_id <> ?
      AND NOT EXISTS (SELECT 1 FROM friend_links l WHERE l.user_id = ? AND l.public_key = p.public_key)
    ORDER BY p.name COLLATE NOCASE LIMIT 200`,
  [userId, userId]
));

// A friend as the Friends page shows them.
function shown(link) {
  const { okAt = 0, inAt = 0, problem = null } = contact.of(link.id);
  const local = !!link.local_user_id;
  return {
    id: link.id, status: link.status, name: link.nickname || link.name, own_name: link.name, nickname: link.nickname,
    picture: link.shown_picture || null, here: local, muted: !!link.muted, fresh: link.status === 'friends' && !!link.fresh, since: link.created_at,
    // How they are reached. `last` is to the hour, except since this server started.
    ...(local ? {} : {
      address: link.address, carries: !!link.carries, problem,
      last: Math.max(link.direct_at || 0, okAt, inAt) || null, by_mail: link.mail_at,
    }),
  };
}

const listFor = async (userId) => (await db.all(
  `SELECT l.*, ${OF_LINK} AS shown_picture FROM friend_links l WHERE user_id = ? AND status NOT IN ('leaving', 'following') ORDER BY COALESCE(nickname, name) COLLATE NOCASE, id`, [userId]
)).map(shown);

module.exports = { Refused, profileOn, agreedOn, decent, ask, accept, invite, cancelInvites, useCode, remove, block, edit, directory, listFor, shown };
