// Putting a post in front of the people on this server who should see it: its author,
// and the author's friends here. A friend on another server gets it through the
// exchange (friends/messages.js) and lands in the same table.
//
// Everything here runs inside the caller's transaction.
'use strict';

const db = require('../db');
const notices = require('../utils/socialNotices');
const { KEEP_MS } = require('./cards');
const wants = require('./wants');

const MUTED = 2;

// One reader's row. News goes on top of the feed whatever its date: a phone that was off
// for a week sends its posts when it is next opened, and by their date they would land
// where nobody is looking. Written again when the post changes, which leaves it where it
// is, seen or hidden as it was. News with a wanted card in it is told, once: a post that
// had one already, or that its reader took off the feed, is not told again.
async function deliverTo({ userId, post, linkId, at, muted = false, seen = false, wanted = null }) {
  const before = wanted && await db.get(`SELECT wants, hidden FROM friend_inbox WHERE post = ? AND user_id = ?`, [post, userId]);
  await db.run(
    `INSERT INTO friend_inbox (user_id, post, link_id, at, seen, hidden, wants) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(post, user_id) DO UPDATE SET wants = excluded.wants, link_id = excluded.link_id`,
    [userId, post, linkId, seen ? at : Date.now(), seen ? 1 : 0, muted ? MUTED : 0, wanted]
  );
  if (wanted && linkId && !seen && !muted && !(before && (before.wants || before.hidden))) await notices.wantedPost(userId, linkId, wanted);
}

// The author's friends on this server, as those friends' own links to the author: only
// ones who have Friends on themselves.
const localReaders = (authorId) => db.all(
  `SELECT l.id, l.user_id, l.muted FROM friend_links l JOIN friend_profiles p ON p.user_id = l.user_id AND p.enabled = 1
    WHERE l.local_user_id = ? AND l.status = 'friends'`,
  [authorId]
);

async function deliver(authorId, post, at, cards) {
  await deliverTo({ userId: authorId, post, linkId: null, at, seen: true });
  for (const reader of await localReaders(authorId)) {
    const match = await wants.matcherFor(reader.user_id);
    await deliverTo({
      userId: reader.user_id, post, linkId: reader.id, at, muted: !!reader.muted, wanted: wants.stored(match, cards),
    });
  }
}

// A new friend on this server, or one who has just turned Friends on again: what the
// author has posted and still keeps. Already read, so making a friend does not light up
// the badge with weeks of posts.
async function backfill(link, now = Date.now()) {
  const posts = await db.all(
    `SELECT id, at, cards FROM friend_posts
      WHERE user_id = ? AND link_id IS NULL AND state = 'live' AND at > ?
        AND NOT EXISTS (SELECT 1 FROM friend_inbox i WHERE i.post = friend_posts.id AND i.user_id = ?)`,
    [link.local_user_id, now - KEEP_MS, link.user_id]
  );
  if (!posts.length) return;
  const match = await wants.matcherFor(link.user_id);
  for (const post of posts) {
    await deliverTo({
      userId: link.user_id, post: post.id, linkId: link.id, at: post.at, muted: !!link.muted, seen: true,
      wanted: match ? wants.stored(match, JSON.parse(post.cards || '[]')) : null,
    });
  }
}

// Off everybody's feed here, and its reactions with it.
async function withdraw(post) {
  await db.run(`DELETE FROM friend_inbox WHERE post = ?`, [post]);
  await db.run(`DELETE FROM friend_reactions WHERE post = ?`, [post]);
}

module.exports = { MUTED, deliverTo, deliver, backfill, withdraw };
