// Reading the feed, and what a reader can do to a post in it.
//
// A page is three queries however many friends and posts there are (and the first one two
// more, for what is new): one index range of friend_inbox joined with the posts it names,
// the account's friends for their names, and the reactions to that page. The full card list
// of a post is only read when somebody opens it.
'use strict';

const db = require('../db');
const { KEEP_MS, keyOf } = require('./cards');
const { changed } = require('./links');
const { REACTIONS } = require('./messages');
const { profileOf, nextSeq } = require('./profile');
const { Refused } = require('./people');
const pictures = require('./pictures');
const wants = require('./wants');

const PAGE = 20;
const NEW_REACTIONS = 200;
const holes = (list) => list.map(() => '?').join(',');
const parsed = (json, otherwise) => { try { return json ? JSON.parse(json) : otherwise; } catch { return otherwise; } };

const SOME = new Map([
  ['matches', 'AND i.wants IS NOT NULL'],
  ['mine', 'AND i.link_id IS NULL'],
]);

// Where a page ended: the place of its last post, and which one that was.
function cursorOf(raw) {
  const match = /^(\d{1,16})\.(\d{1,16})$/.exec(String(raw || ''));
  return match ? [Number(match[1]), Number(match[2])] : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
}

async function namesFor(userId) {
  const links = await db.all(`SELECT l.id, l.public_key, l.name, l.nickname, l.status, ${pictures.OF_LINK} AS picture FROM friend_links l WHERE l.user_id = ?`, [userId]);
  const name = (link) => link.nickname || link.name;
  return {
    byId: new Map(links.map(link => [link.id, name(link)])),
    pictures: new Map(links.map(link => [link.id, link.picture])),
    byKey: new Map(links.map(link => [link.public_key, name(link)])),
    followed: new Set(links.filter(link => link.status === 'following').map(link => link.id)),
  };
}

// Who reacted to what. Everybody sees the reactions to their own posts, and otherwise
// only their own: whom a friend is friends with is not this reader's business.
async function reactionsTo(userId, posts, names) {
  const seen = new Map(posts.map(post => [post.post, { reaction: null, reactions: [] }]));
  if (!posts.length) return seen;
  const own = new Set(posts.filter(post => post.link_id === null).map(post => post.post));
  const rows = await db.all(
    `SELECT post, who, user_id, reaction FROM friend_reactions WHERE post IN (${holes(posts)}) AND reaction IS NOT NULL ORDER BY at`,
    posts.map(post => post.post)
  );
  for (const row of rows) {
    if (own.has(row.post)) {
      if (names.byKey.has(row.who)) seen.get(row.post).reactions.push({ name: names.byKey.get(row.who), reaction: row.reaction });
    } else if (row.user_id === userId) {
      seen.get(row.post).reaction = row.reaction;
    }
  }
  return seen;
}

// How a container's pages are laid out is only of use to somebody who opens the post.
const present = (post, names, reacted, { whole = false } = {}) => {
  const { box, ...head } = parsed(post.head, {});
  const { pages, ...named } = box || {};
  return {
    id: post.post, at: post.at, mine: post.link_id === null, friend: post.link_id,
    name: post.link_id === null ? null : names.byId.get(post.link_id) || null,
    ...(names.pictures.get(post.link_id) ? { picture: names.pictures.get(post.link_id) } : {}),
    ...(names.followed.has(post.link_id) ? { followed: true } : {}),
    unread: !post.seen, ...head, ...(box ? { box: whole ? { ...named, pages } : named } : {}), wants: parsed(post.wants, []), ...reacted,
  };
};

// The newest post not seen yet, for markSeen; null when there is none, so that opening the
// feed again writes nothing.
const newestUnseen = async (userId) => (await db.get(
  `SELECT MAX(post) AS post FROM friend_inbox WHERE user_id = ? AND seen = 0 AND hidden = 0`, [userId]
)).post;

// The account's own posts with reactions it has not seen yet, the latest first, and the time
// of the newest of those, for markSeen. The posts can be on any page by now, which is why
// the first one lists them.
async function newlyReacted(userId, names) {
  const rows = await db.all(
    `SELECT r.who, r.reaction, r.at AS reacted_at, p.id AS post, p.at, p.head
       FROM friend_reactions r JOIN friend_posts p ON p.id = r.post
      WHERE r.news_for = ? AND r.reaction IS NOT NULL ORDER BY r.at DESC LIMIT ${NEW_REACTIONS}`,
    [userId]
  );
  const posts = new Map();
  for (const { who, reaction, post, at, head } of rows) {
    if (!names.byKey.has(who)) continue;
    if (!posts.has(post)) posts.set(post, present({ post, at, head, link_id: null, seen: 1 }, names, { reaction: null, reactions: [] }));
    posts.get(post).reactions.push({ name: names.byKey.get(who), reaction });
  }
  return { reacted: [...posts.values()], newest_reaction: rows.length ? rows[0].reacted_at : null };
}

async function page(userId, { filter = 'all', friend = null, before = null } = {}) {
  const [at, id] = cursorOf(before);
  // A friend's own page has an index that starts with the friend.
  const from = friend ? 'i.link_id = ? AND i.user_id = ?' : 'i.user_id = ?';
  const posts = await db.all(
    `SELECT i.post, i.link_id, i.at AS place, i.seen, i.wants, p.at, p.head
       FROM friend_inbox i JOIN friend_posts p ON p.id = i.post
      WHERE ${from} AND i.hidden ${friend ? '<> 1' : '= 0'} AND (i.at, i.post) < (?, ?) ${SOME.get(filter) || ''}
      ORDER BY i.at DESC, i.post DESC LIMIT ${PAGE + 1}`,
    [...(friend ? [friend, userId] : [userId]), at, id]
  );
  const more = posts.length > PAGE;
  if (more) posts.pop();
  const names = await namesFor(userId);
  const reacted = await reactionsTo(userId, posts, names);
  const last = posts[posts.length - 1];
  return {
    posts: posts.map(post => present(post, names, reacted.get(post.post))),
    next: more ? `${last.place}.${last.post}` : null,
    ...(before || friend || SOME.has(filter) ? {} : { newest: await newestUnseen(userId), ...(await newlyReacted(userId, names)) }),
  };
}

// One post with every card in it, the ones on the reader's wishlist marked. Also the
// owner's own post that is still waiting for approval, which is in nobody's feed.
async function open(userId, id) {
  const post = await db.get(
    `SELECT p.id AS post, p.state, p.at, p.head, p.cards, i.link_id, i.seen, i.wants
       FROM friend_posts p LEFT JOIN friend_inbox i ON i.post = p.id AND i.user_id = ?
      WHERE p.id = ? AND p.state IN ('live', 'held') AND (i.user_id IS NOT NULL OR (p.user_id = ? AND p.link_id IS NULL))`,
    [userId, id, userId]
  );
  if (!post) return null;
  const cards = parsed(post.cards, []);
  const match = post.link_id === null ? null : await wants.matcherFor(userId);
  const wanted = new Set(match ? match(cards).map(keyOf) : []);
  // A picture this server has and the post does not name (another provider's, say).
  const bare = [...new Set(cards.filter(card => !card.image).map(card => card.id))];
  const known = bare.length
    ? new Map((await db.all(`SELECT id, image_url FROM card_cache WHERE id IN (${holes(bare)})`, bare)).map(row => [row.id, row.image_url]))
    : new Map();
  const names = await namesFor(userId);
  const reacted = (await reactionsTo(userId, [post], names)).get(post.post);
  return {
    ...present(post, names, reacted, { whole: true }), held: post.state === 'held',
    cards: cards.map(card => ({
      ...card,
      ...(!card.image && known.get(card.id) ? { image: known.get(card.id) } : {}),
      ...(wanted.has(keyOf(card)) ? { wanted: true } : {}),
    })),
  };
}

const inInbox = (userId, id) => db.get(
  `SELECT i.post, i.link_id, l.status, l.local_user_id, l.public_key, l.name, l.address, p.head
     FROM friend_inbox i JOIN friend_posts p ON p.id = i.post JOIN friend_links l ON l.id = i.link_id
    WHERE i.user_id = ? AND i.post = ?`,
  [userId, id]
);

const gone = () => new Refused('That post was deleted', 404, 'friend_post_gone');

// One reaction each, replaced by the next, taken back with null. It is stored on the
// post for somebody on this server, and is one of this account's changes for a friend
// elsewhere, who reads it with the rest.
async function react(userId, id, reaction) {
  if (reaction !== null && !REACTIONS.includes(reaction)) throw new Refused("That's not a reaction");
  const post = await db.withTransaction(async () => {
    const found = await inInbox(userId, id);
    if (!found || found.status !== 'friends') throw gone();
    const profile = await profileOf(userId);
    if (!profile || !profile.enabled) throw new Refused('Turn on Friends first', 409, 'friends_off');
    const elsewhere = found.local_user_id === null;
    // News to its author, unless they muted this account. On another server that is for the
    // author's side to say, when it arrives (friends/messages.js).
    const theirs = !elsewhere && await db.get(
      `SELECT muted FROM friend_links WHERE user_id = ? AND public_key = ?`, [found.local_user_id, profile.public_key]
    );
    await db.run(
      `INSERT INTO friend_reactions (post, who, user_id, link_id, reaction, seq, at, news_for) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(post, who) DO UPDATE SET reaction = excluded.reaction, seq = excluded.seq, at = excluded.at`,
      [id, profile.public_key, userId, elsewhere ? found.link_id : null, reaction, elsewhere ? await nextSeq(userId) : null, Date.now(),
        theirs && !theirs.muted ? found.local_user_id : null]
    );
    return found;
  });
  if (post.local_user_id === null) changed(userId, post.link_id);
}

async function hide(userId, id) {
  const { changes } = await db.run(`UPDATE friend_inbox SET hidden = 1, seen = 1 WHERE user_id = ? AND post = ? AND link_id IS NOT NULL`, [userId, id]);
  if (!changes) throw gone();
}

// Everything friends have sent, off this account's feed.
const clear = (userId) => db.run(`UPDATE friend_inbox SET hidden = 1, seen = 1 WHERE user_id = ? AND link_id IS NOT NULL AND hidden <> 1`, [userId]);

// For the server's admins, with what the post showed, since the post itself can go. The
// reader does not have to look at it any longer.
async function report(userId, id, reason) {
  await db.withTransaction(async () => {
    const post = await inInbox(userId, id);
    if (!post) throw gone();
    await db.run(
      `INSERT INTO friend_reports (user_id, friend_name, friend_key, friend_address, reason, head, post, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, post.name, post.public_key, post.address, reason || null, post.head, id, Date.now()]
    );
    await hide(userId, id);
  });
}

// A friend, or somebody who asks to be one: for a name or a picture, which no post has.
async function reportPerson(userId, linkId, reason) {
  const link = await db.get(`SELECT name, public_key, address FROM friend_links WHERE id = ? AND user_id = ? AND status NOT IN ('leaving', 'following')`, [linkId, userId]);
  if (!link) throw new Refused("Couldn't find that friend", 404);
  // One of each person from each reader, the last: the list shows only so many.
  await db.withTransaction(async () => {
    await db.run(`DELETE FROM friend_reports WHERE user_id = ? AND friend_key = ? AND head IS NULL`, [userId, link.public_key]);
    await db.run(
      `INSERT INTO friend_reports (user_id, friend_name, friend_key, friend_address, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, link.name, link.public_key, link.address, reason || null, Date.now()]
    );
  });
}

// `friend_username`: the account here it is about, since the name on the feed can be anything.
// `can_delete`: the post is still there, and its author has an account here.
const reports = async () => (await db.all(
  `SELECT r.id, r.friend_name, r.friend_key, r.friend_address, r.reason, r.head, r.created_at, u.username, a.username AS friend_username,
          EXISTS (SELECT 1 FROM friend_posts p WHERE p.id = r.post AND p.link_id IS NULL AND p.state <> 'gone') AS can_delete
     FROM friend_reports r JOIN users u ON u.id = r.user_id
     LEFT JOIN friend_profiles f ON f.public_key = r.friend_key LEFT JOIN users a ON a.id = f.user_id ORDER BY r.id DESC LIMIT 200`
)).map(({ head, can_delete: canDelete, ...row }) => ({ ...row, post: parsed(head, null), can_delete: !!canDelete }));

// Whose post a report is about, for the admin who deletes it (composer.remove): one of an
// account here only. Ids are never used twice.
const reportedPost = (id) => db.get(
  `SELECT p.id, p.user_id FROM friend_reports r JOIN friend_posts p ON p.id = r.post WHERE r.id = ? AND p.link_id IS NULL AND p.state <> 'gone'`, [id]
);

const dropReport = async (id) => (await db.run(`DELETE FROM friend_reports WHERE id = ?`, [id])).changes > 0;

// `upTo` is the newest post there was when the reader's page was made (page() above), and
// `reactedTo` the time of the newest reaction, so what arrived while they were reading stays
// new. All of it up to there, on that page or not: nobody scrolls through two hundred posts
// to clear a number on a tab.
async function markSeen(userId, upTo, reactedTo) {
  if (upTo) await db.run(`UPDATE friend_inbox SET seen = 1 WHERE user_id = ? AND seen = 0 AND hidden = 0 AND post <= ?`, [userId, upTo]);
  if (reactedTo) {
    await db.run(`UPDATE friend_reactions SET news_for = NULL WHERE news_for = ? AND reaction IS NOT NULL AND at <= ?`, [userId, reactedTo]);
  }
}

// For the number on the tab: six index lookups, and no post is read. Nothing counts while
// Friends is off for the account. `closed`: its owner wants no feed, so no tab either.
async function summary(userId) {
  const { on, closed, picture, ...counts } = await db.get(
    `SELECT (SELECT enabled FROM friend_profiles WHERE user_id = ?) AS "on",
            (SELECT closed FROM friend_profiles WHERE user_id = ?) AS closed,
            (SELECT picture FROM friend_profiles WHERE user_id = ?) AS picture,
            (SELECT COUNT(*) FROM friend_inbox WHERE user_id = ? AND seen = 0 AND hidden = 0) AS unread,
            (SELECT COUNT(*) FROM friend_links WHERE user_id = ? AND (status = 'asking' OR (status = 'friends' AND fresh = 1))) AS requests,
            (SELECT COUNT(*) FROM friend_posts WHERE user_id = ? AND state IN ('open', 'held') AND state = 'held') AS held,
            (SELECT COUNT(*) FROM friend_reactions WHERE news_for = ? AND reaction IS NOT NULL) AS reactions,
            (SELECT COUNT(*) FROM friend_trades WHERE user_id = ? AND news = 1) AS trades`,
    Array(8).fill(userId)
  );
  return on ? { on: true, ...(picture ? { picture } : {}), ...counts } : { on: false, ...(closed ? { closed: true } : {}) };
}

// What is past its time, on every account: posts here and received, codes nobody used,
// held mail nobody came for, trades cleared from the list that both sides are done with (the
// others are kept for good), and friends removed so long ago that they have been told
// or never will be. Once a day (server.js and embedded/index.js).
async function purge(now = Date.now()) {
  const mail = require('./mail');
  await db.withTransaction(async () => {
    await db.run(`DELETE FROM friend_posts WHERE at < ? AND state <> 'open'`, [now - KEEP_MS]);
    await db.run(`DELETE FROM friend_trades WHERE changed_at < ? AND hidden = 1 AND (state IN ('declined', 'cancelled') OR (done = 1 AND their_done = 1))`, [now - KEEP_MS]);
    await db.run(`DELETE FROM friend_invites WHERE expires_at < ?`, [now]);
    await db.run(`DELETE FROM friend_mail WHERE at < ?`, [now - mail.KEEP_MS]);
    await db.run(`DELETE FROM friend_links WHERE status = 'leaving' AND created_at < ?`, [now - mail.KEEP_MS]);
    await pictures.sweep();
  });
}

module.exports = { page, open, react, hide, clear, report, reportPerson, reports, reportedPost, dropReport, markSeen, summary, purge };
