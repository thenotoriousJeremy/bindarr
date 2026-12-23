// What two friends' Bindarrs say to each other.
//
// One kind of message, the same in both directions and whichever way it travels (in a
// request, in the answer to one, or left with a mutual friend). It carries what is new
// since the reader last said how far they had read, and says how far the sender has
// read of the reader's own changes:
//
//   v, id, re, from, to, at   which message, and which one it answers
//   name, address, carries    who the sender is and where they answer
//   pic, picture              which picture they have, and the picture while the reader
//                             lacks it (friends/pictures.js)
//   log, since, through, more, items
//                             changes `since`..`through` of the sender's log
//   have: { log, seq, pic }   how far the sender has read the reader's log, and which
//                             picture of the reader's they have
//   secret                    from the friend code being used, on a first message
//   bye                       "I have removed you"
//   mail                      sealed posts for mutual friends (friends/mail.js)
//
// Reading is by number, so it does not matter how often a message arrives, or whether
// its answer does: one that comes twice changes nothing the second time, and one that
// is lost is sent again because its reader never said it had it. `log` names the run of
// numbers. A restored backup starts a new one, and everything is then read again from
// the start, which is also what clears out posts the restored account no longer has.
//
// An item is a post, a post taken back ('gone'), a reaction to one of the reader's own
// posts, or a trade between the two (friends/trades.js). One of a kind this version does not
// know is passed over. A message can also ask to look at something and answer such a
// question (`asks`, `shows`), which are not changes and have no number (friends/shelf.js).
'use strict';

const db = require('../db');
const { KEEP_MS, cleanName, isPostId, numberIn, postOfFriend } = require('./cards');
const { cleanAddress } = require('./address');
const { deliverTo } = require('./delivery');
const { randomId } = require('./keys');
const { epochOf, isLogId, newLog } = require('./profile');
const trades = require('./trades');
const pictures = require('./pictures');
const notices = require('../utils/socialNotices');
const wants = require('./wants');

const VERSION = 1;
const HOUR = 60 * 60 * 1000;
// A message is one JSON body on the other side, under its 1 MB limit once sealed. At
// least one item always goes, however large, or a big post would never get through.
const ITEMS_MAX = 192 * 1024;
const MAIL_ITEMS_MAX = 64 * 1024;
const MAX_POSTS = 60;
const MAX_REACTIONS = 300;
const MAX_TRADES = 60;
const MAX_ITEMS = 500;
const MAX_POSTS_KEPT = 500;   // per friend
const CLOCK_SKEW_MS = 10 * 60 * 1000;

const REACTIONS = ['heart', 'fire', 'wow', 'clap', 'cry'];

const whole = (raw) => {
  const n = Math.trunc(numberIn(raw));
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

// The account's changes after `since` that are this friend's to see, oldest first:
// its posts, its reactions to the friend's own, and their trades. Three index ranges, and
// none is read when the account has done nothing since.
async function changesSince(profile, link, since, budget = ITEMS_MAX) {
  const nothing = { since, through: Math.max(profile.seq, since), more: false, items: [], newest: 0 };
  if (link.status !== 'friends') return { ...nothing, through: since };
  if (profile.seq <= since) return nothing;
  const posts = await db.all(
    `SELECT seq, post_id, state, at, head, cards FROM friend_posts
      WHERE user_id = ? AND seq > ? AND link_id IS NULL AND at > ? ORDER BY seq LIMIT ?`,
    [profile.user_id, since, Date.now() - KEEP_MS, MAX_POSTS + 1]
  );
  const reactions = await db.all(
    `SELECT r.seq, p.post_id, r.reaction, r.at FROM friend_reactions r JOIN friend_posts p ON p.id = r.post
      WHERE r.link_id = ? AND r.seq > ? ORDER BY r.seq LIMIT ?`,
    [link.id, since, MAX_REACTIONS + 1]
  );
  const deals = await db.all(
    `SELECT * FROM friend_trades WHERE link_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
    [link.id, since, MAX_TRADES + 1]
  );
  // A list that was cut short ends the message where it ends: what follows it in the
  // other one has to wait, or the reader would be told it has read past it.
  const ends = [[posts, MAX_POSTS], [reactions, MAX_REACTIONS], [deals, MAX_TRADES]]
    .filter(([list, most]) => list.length > most).map(([list, most]) => list[most - 1].seq);
  const end = Math.min(...ends, Infinity);
  const rows = [...posts, ...reactions, ...deals].filter(row => row.seq <= end).sort((a, b) => a.seq - b.seq);

  const items = [];
  let size = 0;
  let through = since;
  for (const row of rows) {
    const weight = 200 + [row.cards, row.give, row.want].reduce((n, json) => n + (json ? json.length : 0), 0);
    if (items.length && size + weight > budget) return { since, through, more: true, items, newest: through };
    size += weight;
    through = row.seq;
    if (row.trade_id) {
      items.push(trades.itemOf(row));
    } else if (row.state === 'live') {
      items.push({ k: 'post', id: row.post_id, at: row.at, ...JSON.parse(row.head), cards: JSON.parse(row.cards) });
    } else if (row.state === 'gone') {
      if (since > 0) items.push({ k: 'gone', id: row.post_id });   // a new reader never had it
    } else {
      items.push({ k: 'react', id: row.post_id, r: row.reaction, at: row.at });
    }
  }
  const newest = items.length ? through : 0;
  return ends.length ? { since, through, more: true, items, newest } : { ...nothing, items, newest };
}

// `changes` is changesSince's answer, for a caller that had to look at it first.
async function build(profile, link, { address = null, re = null, extra = {}, changes = null } = {}) {
  const { items, more, since, through } = changes || await changesSince(profile, link, link.acked);
  return {
    v: VERSION, id: randomId(), ...(re ? { re } : {}), from: profile.public_key, to: link.public_key, at: Date.now(),
    name: profile.name, ...(await pictures.toSay(profile, link)), address: address || '', ...(profile.carries ? { carries: true } : {}),
    log: profile.log_id, since, through, ...(more ? { more } : {}), ...(items.length ? { items } : {}),
    have: { log: link.log_id, seq: link.seq, pic: link.picture || '' },
    ...(link.secret ? { secret: link.secret } : {}),
    ...extra,
  };
}

// A message with nothing in it: a goodbye, or the answer to one.
const parting = (profile, link, { re = null, bye = true } = {}) => ({
  v: VERSION, id: randomId(), ...(re ? { re } : {}), from: profile.public_key, to: link.public_key, at: Date.now(),
  ...(bye ? { bye } : {}),
});

async function applyItems(profile, link, items, now) {
  let match;
  let posts = 0;
  for (const item of items.slice(0, MAX_ITEMS)) {
    if (!item || typeof item !== 'object') continue;
    if (item.k === 'trade') {
      await trades.apply(profile, link, item, now);
    } else if (item.k === 'post') {
      const post = postOfFriend(item, now);
      if (!post) continue;
      if (match === undefined) match = await wants.matcherFor(profile.user_id);
      await db.run(
        `INSERT INTO friend_posts (user_id, link_id, post_id, state, at, head, cards) VALUES (?, ?, ?, 'live', ?, ?, ?)
         ON CONFLICT(link_id, post_id) WHERE link_id IS NOT NULL
         DO UPDATE SET at = excluded.at, head = excluded.head, cards = excluded.cards, stale = 0`,
        [profile.user_id, link.id, post.postId, post.at, JSON.stringify(post.head), JSON.stringify(post.cards)]
      );
      const { id } = await db.get(`SELECT id FROM friend_posts WHERE link_id = ? AND post_id = ?`, [link.id, post.postId]);
      await deliverTo({
        userId: profile.user_id, post: id, linkId: link.id, at: post.at, muted: !!link.muted,
        seen: post.at < link.news_from - 1000,   // a post's date is only to the second
        wanted: wants.stored(match, post.cards),
      });
      posts++;
    } else if (item.k === 'gone' && isPostId(item.id)) {
      await db.run(`DELETE FROM friend_posts WHERE link_id = ? AND post_id = ?`, [link.id, item.id]);
    } else if (item.k === 'react' && isPostId(item.id) && (item.r === null || REACTIONS.includes(item.r))) {
      const news = !link.muted && whole(item.at) >= link.news_from - 1000;   // what a post goes by, above
      await db.run(
        `INSERT INTO friend_reactions (post, who, link_id, reaction, at, news_for)
         SELECT id, ?, ?, ?, ?, ? FROM friend_posts WHERE user_id = ? AND post_id = ? AND link_id IS NULL AND state = 'live'
         ON CONFLICT(post, who) DO UPDATE SET
           reaction = excluded.reaction, at = excluded.at, link_id = excluded.link_id, user_id = NULL`,
        [link.public_key, link.id, item.r, now, news ? profile.user_id : null, profile.user_id, item.id]
      );
    }
  }
  if (posts) {
    await db.run(
      `DELETE FROM friend_posts WHERE id IN (SELECT id FROM friend_posts WHERE link_id = ? ORDER BY at DESC LIMIT -1 OFFSET ?)`,
      [link.id, MAX_POSTS_KEPT]
    );
  }
  return posts;
}

// When a message says it was written, for ordering it among its sender's others. Not
// believed when it is ahead of our clock: one wrong date would silence every message
// after it.
const writtenAt = (message, now) => Math.min(whole(message.at), now + CLOCK_SKEW_MS);

// Act on an opened message from a friend. One transaction, and not one byte written
// when it says nothing new, which is what most of them do. Returns the link as it now
// is, or null when it has gone meanwhile. `direct` is false for one that came through
// a mutual friend, and may have been on its way for days.
//
// An account can be running in two places, after its backup was restored on a second
// one. The newest log is the account. A message from an older one changes nothing here,
// and the copy that sent it finds out from the `have` in our answer: `elsewhere`, on the
// link this returns there, says that this friend follows a newer copy than ours.
async function apply(profile, linkId, message, { now = Date.now(), direct = true } = {}) {
  const items = Array.isArray(message.items) ? message.items : [];
  return db.withTransaction(async () => {
    const link = await db.get(`SELECT * FROM friend_links WHERE id = ?`, [linkId]);
    if (!link) return null;
    if (isLogId(message.log) && link.log_id && epochOf(message.log) < epochOf(link.log_id)) return link;
    const at = writtenAt(message, now);
    const set = {};
    // I added them, and here they are, sealing messages to me: they have my key, so
    // they added me too, or let my code in.
    if (link.status === 'asked') {
      Object.assign(set, { status: 'friends', clock: at });
      await notices.friendAdded(link, { since: link.created_at, now });
    }
    if (link.secret) set.secret = null;

    let newer = false;
    if (isLogId(message.log)) {
      newer = !link.log_id || epochOf(message.log) > epochOf(link.log_id);
      if (newer) {
        if (link.log_id) await db.run(`UPDATE friend_posts SET stale = 1 WHERE link_id = ?`, [link.id]);
        Object.assign(set, { log_id: message.log, seq: 0, mailed_ack: 0 });
      }
      const read = newer ? 0 : link.seq;
      const [since, through] = [whole(message.since), whole(message.through)];
      // Only what follows on from what has been read. A gap (this side was restored
      // from a backup, say) is left alone: `have` in the next message says where to
      // start again.
      if ((newer || message.log === link.log_id) && since <= read && through >= read) {
        if (items.length) await applyItems(profile, { ...link, ...set }, items, now);
        if (through > read) {
          set.seq = through;
          // Nothing in it to acknowledge, so nothing to write back about by mail.
          if (!items.length && (newer || link.mailed_ack >= read)) set.mailed_ack = through;
        }
        if (!message.more && (newer || items.length)) {
          await db.run(`DELETE FROM friend_posts WHERE link_id = ? AND stale = 1`, [link.id]);
        }
      }
    }

    const have = message.have && typeof message.have === 'object' ? message.have : {};
    const own = await db.get(`SELECT log_id, seq FROM friend_profiles WHERE user_id = ?`, [profile.user_id]);
    const elsewhere = isLogId(have.log) && epochOf(have.log) > epochOf(own.log_id);
    const claimed = have.log === own.log_id ? whole(have.seq) : 0;
    if (elsewhere) {
      // What they have read is the other copy's.
    } else if (claimed > own.seq && now - epochOf(own.log_id) > HOUR) {
      // They have read further than we have written: this server's database was put
      // back from an older copy. New changes would reuse numbers they have passed, and
      // they would never see them, so a new log begins. Once an hour at most, since a
      // friend's word is all this goes by.
      await newLog(profile.user_id);
    } else {
      // Back as well as forward: a friend who was restored has to be sent everything
      // again. But not on the word of old mail, which only says what they had read then.
      const acked = Math.min(claimed, own.seq);
      if (acked > link.acked || (acked < link.acked && (direct || newer))) set.acked = acked;
    }

    // Who they are now, unless this message is older than the last change to it.
    const picture = pictures.said(message, link);
    const said = {
      name: cleanName(message.name) || link.name, address: cleanAddress(message.address), carries: message.carries ? 1 : 0,
      picture: picture ? picture.id : link.picture,
    };
    if (at > link.clock && Object.keys(said).some(key => said[key] !== link[key])) {
      if (picture && picture.image) await pictures.keep(picture.image);
      Object.assign(set, said, { clock: at });
    }
    const told = pictures.told(have);
    if (told !== null && told !== link.picture_told) set.picture_told = told;

    // When they were last heard from, to the hour: enough to tell whether they can be
    // reached, without a write for every message.
    const heard = direct ? 'direct_at' : 'mail_at';
    if (now - (link[heard] || 0) > HOUR) set[heard] = now;

    const columns = Object.keys(set);
    if (columns.length) {
      await db.run(`UPDATE friend_links SET ${columns.map(c => `${c} = ?`).join(', ')} WHERE id = ?`, [...columns.map(c => set[c]), link.id]);
    }
    return { ...link, ...set, elsewhere };
  });
}

module.exports = {
  applyItems,
  VERSION, REACTIONS, ITEMS_MAX, MAIL_ITEMS_MAX, writtenAt, changesSince, build, parting, apply,
};
