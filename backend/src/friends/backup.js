// Friends in an account's full backup (routes/backup.js): its key, its friends, what it has
// posted, and its trades with friends. What friends posted stays out; they send it again.
//
// The key is what an account is to its friends, so a backup brings them along to another
// server or phone, and nobody has to be added a second time. It also means that whoever
// has the file could post as its owner, which is why an API key is not given this part.
//
// It arrives turned off. Friends follow the newest copy of an account (friends/messages.js),
// so one restored somewhere just to look at it would otherwise take them away from the one
// its owner uses. Turning Friends on there is what says "from now on, here". Without friends
// there is nobody to take away, and an account that is on because all of them here are
// (friends/members.js) stays on.
'use strict';

const db = require('../db');
const keys = require('./keys');
const { cleanAddress, ownAddress } = require('./address');
const { KEEP_MS, MAX_NAME, cleanName, cleanNote, cleanText, isPostId, postOfFriend } = require('./cards');
const { deliverTo } = require('./delivery');
const { KEY: FOLLOW_KEY, restoreFollow } = require('./follow');
const { MAX_FRIENDS } = require('./links');
const { gamesOf, isLogId, lastEventId, newLogId, profileOf } = require('./profile');
const pictures = require('./pictures');
const { opensOf } = require('./shelf');
const { cleanSide } = require('./trades');
const { isGame } = require('../utils/games');

const MAX_POSTS = 500;
const MAX_TRADES = 20000;

async function dump(userId, now = Date.now()) {
  const profile = await profileOf(userId);
  if (!profile) return null;
  // Friends on this server are called at its own address from anywhere else. A request
  // one of them has not answered means nothing there.
  const address = await ownAddress();
  const links = await db.all(
    `SELECT * FROM friend_links WHERE user_id = ? AND (status IN ('friends', 'blocked', 'following') OR (status = 'asked' AND local_user_id IS NULL)) ORDER BY id`,
    [userId]
  );
  const posts = await db.all(
    `SELECT post_id, at, head, cards FROM friend_posts WHERE user_id = ? AND link_id IS NULL AND state = 'live' AND at > ? ORDER BY at`,
    [userId, now - KEEP_MS]
  );
  const trades = await db.all(
    `SELECT t.*, l.public_key FROM friend_trades t JOIN friend_links l ON l.id = t.link_id WHERE t.user_id = ? ORDER BY t.id`,
    [userId]
  );
  return {
    profile: {
      enabled: profile.enabled, public_key: profile.public_key, secret_key: profile.secret_key, log_id: profile.log_id, name: profile.name,
      listed: profile.listed, open_here: profile.open_here, games: gamesOf(profile), share_trades: profile.share_trades,
      ask_over: profile.ask_over, ask_currency: profile.ask_currency, carries: profile.carries, opens: opensOf(profile),
      picture: await pictures.imageOf(profile.picture), follow_offered: profile.follow_offered,
    },
    links: links.map(link => ({
      public_key: link.public_key, status: link.status, name: link.name, nickname: link.nickname,
      address: link.local_user_id ? address : link.address, secret: link.secret, muted: link.muted,
      log_id: link.log_id, created_at: link.created_at,
    })),
    posts: posts.map(({ post_id: id, at, head, cards }) => ({ id, at, ...JSON.parse(head), cards: JSON.parse(cards) })),
    trades: trades.map(t => ({
      friend: t.public_key, id: t.trade_id, mine: t.mine, state: t.state, done: t.done, their_done: t.their_done, said_yes: t.said_yes, hidden: t.hidden,
      at: t.at, changed_at: t.changed_at, note: t.note, answer: t.answer, give: JSON.parse(t.give), want: JSON.parse(t.want),
    })),
  };
}

const flag = (value) => (value ? 1 : 0);
const amount = (value) => {
  if (value === null || value === undefined) return null;
  return Number(value) >= 0 && Number(value) < 1e9 ? Number(value) : 0;   // unreadable: ask about everything
};

async function restoreLinks(userId, links, ownKey, now) {
  let friends = 0;
  for (const link of (Array.isArray(links) ? links : []).slice(0, MAX_FRIENDS * 2)) {
    if (link && link.status === 'following' && link.public_key === FOLLOW_KEY) await restoreFollow(userId, now);
    if (!link || !keys.isKey(link.public_key) || link.public_key === ownKey) continue;
    if (!['asked', 'friends', 'blocked'].includes(link.status)) continue;
    const since = Number(link.created_at);
    // `log_id` is kept and `seq` is not: everything of theirs is read again, but never
    // from an older copy of their account than the one that was known.
    const { changes } = await db.run(
      `INSERT OR IGNORE INTO friend_links (user_id, public_key, status, name, nickname, address, secret, muted, log_id, news_from, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, link.public_key, link.status, cleanName(link.name) || '?', cleanText(link.nickname, MAX_NAME) || null, cleanAddress(link.address),
        link.status === 'blocked' || typeof link.secret !== 'string' || !keys.decode(link.secret, 16) ? null : link.secret,
        flag(link.muted), isLogId(link.log_id) ? link.log_id : null, now, since > 0 && since <= now ? Math.trunc(since) : now]
    );
    if (changes && link.status === 'friends') friends++;
  }
  return friends;
}

// Its posts, read the way a friend's are: a file can say anything, and friends on this
// server see them from here.
async function restorePosts(userId, posts, now) {
  const read = (Array.isArray(posts) ? posts : []).slice(-MAX_POSTS).map(item => postOfFriend(item, now)).filter(Boolean)
    .sort((a, b) => a.at - b.at);
  let seq = 0;
  for (const { postId, at, head, cards } of read) {
    // A container is another one here, or none: nobody may be led to it by its old number.
    if (head.box) delete head.box.id;
    const { changes, lastID } = await db.run(
      `INSERT OR IGNORE INTO friend_posts (user_id, post_id, state, seq, at, head, cards) VALUES (?, ?, 'live', ?, ?, ?, ?)`,
      [userId, postId, seq + 1, at, JSON.stringify(head), JSON.stringify(cards)]
    );
    if (!changes) continue;
    seq++;
    await deliverTo({ userId, post: lastID, linkId: null, at, seen: true });
  }
  return seq;
}

// Its trades, each with its friend's new row. Numbered after the posts, so friends are told
// where they stand; a friend who has gone further says so when they answer.
async function restoreTrades(userId, trades, seq, now) {
  const links = new Map((await db.all(`SELECT id, public_key FROM friend_links WHERE user_id = ? AND status = 'friends'`, [userId])).map(l => [l.public_key, l.id]));
  const when = (raw) => (Number(raw) >= 1 && Number(raw) <= now ? Math.trunc(Number(raw)) : null);
  let last = seq;
  for (const t of (Array.isArray(trades) ? trades : []).slice(-MAX_TRADES)) {
    if (!t || !isPostId(t.id) || !links.has(t.friend) || !['open', 'accepted', 'declined', 'cancelled'].includes(t.state) || !when(t.changed_at)) continue;
    const [give, want] = [cleanSide(t.give), cleanSide(t.want)];
    if (!give.length && !want.length) continue;
    const { changes } = await db.run(
      `INSERT OR IGNORE INTO friend_trades (user_id, link_id, trade_id, mine, state, seq, done, their_done, said_yes, hidden, at, changed_at, note, answer, give, want)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, links.get(t.friend), t.id, flag(t.mine), t.state, last + 1, flag(t.done), flag(t.their_done),
        // A file from before `said_yes` says it with the state.
        flag(t.said_yes ?? (!t.mine && t.state === 'accepted')), flag(t.hidden),
        when(t.at) || when(t.changed_at), when(t.changed_at), cleanNote(t.note) || null, cleanNote(t.answer) || null, JSON.stringify(give), JSON.stringify(want)]
    );
    if (changes) last++;
  }
  return last;
}

// Part of the restore's own transaction, once the copies and their history are back.
// Resolves { friends } when they came with the file, { friends_kept: true } when the
// account has friends of its own that they would have replaced, and {} otherwise.
async function restore(userId, saved, now = Date.now()) {
  const own = await profileOf(userId);
  if (own) {
    // Every copy is a new row now, and its history came with it: none of that is news,
    // and the posts there are stay the way they read. What was not posted yet was about
    // copies that are gone.
    await db.run(`UPDATE friend_profiles SET event_cursor = ? WHERE user_id = ?`, [await lastEventId(), userId]);
    await db.run(`DELETE FROM friend_posts WHERE user_id = ? AND state IN ('open', 'held')`, [userId]);
    await db.run(`UPDATE friend_posts SET box = NULL WHERE user_id = ? AND box IS NOT NULL`, [userId]);   // other containers now
    await db.run(`DELETE FROM friend_post_entries WHERE post IN (SELECT id FROM friend_posts WHERE user_id = ? AND link_id IS NULL)`, [userId]);
  }
  const { profile, links, posts, trades } = saved && typeof saved === 'object' ? saved : {};
  if (!profile || typeof profile !== 'object' || !keys.isPair(profile.public_key, profile.secret_key)) return {};
  // The same account, put back to how it was. Its friends as they are now are newer
  // than the file, and some of them may have been removed since on purpose.
  if (own && own.public_key === profile.public_key) return {};
  if (await db.get(`SELECT 1 FROM friend_profiles WHERE public_key = ?`, [profile.public_key])) return {};
  // An account nobody has chosen anything for (friends/members.js) gives way to the one in
  // the file. A member who added it knows it by a key that goes now, and can add it again.
  if (own && own.by_server) {
    await db.run(`DELETE FROM friend_links WHERE public_key = ? AND status <> 'blocked'`, [own.public_key]);
  } else if (own && await db.get(`SELECT 1 FROM friend_links WHERE user_id = ? AND status NOT IN ('leaving', 'following')`, [userId])) {
    return { friends_kept: true };
  }
  if (own) {
    await db.run(`DELETE FROM friend_posts WHERE user_id = ?`, [userId]);
    await db.run(`DELETE FROM friend_links WHERE user_id = ?`, [userId]);
    await db.run(`DELETE FROM friend_invites WHERE user_id = ?`, [userId]);
    await db.run(`DELETE FROM friend_profiles WHERE user_id = ?`, [userId]);
  }
  const stays = !!(own && own.by_server && own.enabled) && profile.enabled !== 0
    && !(Array.isArray(links) && links.some(link => link && ['asked', 'friends'].includes(link.status)));
  const games = Array.isArray(profile.games) ? JSON.stringify(profile.games.filter(isGame)) : null;
  const picture = pictures.clean(profile.picture);
  await db.run(
    `INSERT INTO friend_profiles (user_id, enabled, name, public_key, secret_key, log_id, event_cursor, listed, open_here, games, share_trades,
                                  ask_over, ask_currency, carries, opens, by_server, picture, follow_offered, terms_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [userId, flag(stays), cleanName(profile.name) || '?', profile.public_key, profile.secret_key, newLogId(isLogId(profile.log_id) ? profile.log_id : null),
      await lastEventId(), flag(profile.listed), flag(profile.open_here), games, flag(profile.share_trades), amount(profile.ask_over),
      /^[A-Z]{3}$/.test(String(profile.ask_currency)) ? profile.ask_currency : 'USD', flag(profile.carries),
      JSON.stringify(opensOf({ opens: JSON.stringify(Array.isArray(profile.opens) ? profile.opens : []) })), flag(stays), picture && await pictures.keep(picture), flag(profile.follow_offered),
      (own && own.terms_at) || null, now]   // agreed to here, whatever the file is from
  );
  const friends = await restoreLinks(userId, links, profile.public_key, now);
  const seq = await restoreTrades(userId, trades, await restorePosts(userId, posts, now), now);
  await db.run(`UPDATE friend_profiles SET seq = ? WHERE user_id = ?`, [seq, userId]);
  return { friends };
}

module.exports = { dump, restore };
