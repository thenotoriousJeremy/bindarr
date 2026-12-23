// Passing posts through a mutual friend.
//
// Two people behind home routers, or both on phones, cannot call each other. But a
// friend they both have may be reachable, and both of their Bindarrs call that friend's
// every few minutes anyway. So each leaves what it has for the other there, sealed, and
// picks up what was left for it. The friend in the middle holds something it cannot
// read, and only for people it is friends with itself, on both ends.
//
// It is the ordinary message (friends/messages.js) in an ordinary envelope: arriving
// this way or directly changes nothing about what it says or does. Only two things
// differ. It may be days old, and there is no answer to it, so it carries everything
// since the last change its reader is known to have, and is written again when there is
// more to say. There is one slot for each pair of friends, and a new message takes the
// place of the last.
//
// What travels, as `mail` in the messages to and from the friend in the middle:
//
//   ask   whether the reader can hold mail for these people. Named by a hash of their
//         key: a friend who does not know them learns nothing but that it doesn't.
//   can   those of the reader's `ask` that the sender can
//   put   [{ id, sealed }]  hold these
//   kept  which of the reader's `put` are now held
//   give  [{ id, sealed }]  held for the reader
//   got   which of the reader's `give` arrived, and need not be held any longer
//
// Holding mail for others is off until its owner turns it on (friend_profiles.carries):
// it takes some room, and it tells each of two friends that this account knows the other.
'use strict';

const db = require('../db');
const { ownAddress } = require('./address');
const { LIFETIME_MS } = require('./codes');
const envelopes = require('./envelope');
const keys = require('./keys');
const { changed } = require('./links');
const { build, changesSince, parting, MAIL_ITEMS_MAX } = require('./messages');
const { profileOf } = require('./profile');
const { receive } = require('./receive');

const DAY = 24 * 60 * 60 * 1000;
const UNREACHED_MS = DAY;          // without direct contact for this long, try this way
const COMES_BY_MS = 7 * DAY;       // hold mail only for somebody who has been in touch
const AGAIN_MS = 5 * DAY;          // no word that it was read: leave it again
const KEEP_MS = 30 * DAY;
const MAIL_MAX = 160 * 1024;       // one sealed message
const PART_MAX = 256 * 1024;       // all of them in one message to or from the holder
const SLOTS_MAX = 200;             // held by one account
const BYTES_MAX = 10 * 1024 * 1024;
const LIST_MAX = 50;

const nameFor = (publicKey) => keys.hash(`bindarr-mail:${publicKey}`);
const listOf = (raw) => (Array.isArray(raw) ? raw.slice(0, LIST_MAX) : []);
const isId = (raw) => typeof raw === 'string' && /^[A-Za-z0-9_-]{10,40}$/.test(raw);

// --- Leaving mail -------------------------------------------------------------

// What there is to say to a friend this account has no direct contact with, or null.
async function owedTo(profile, link, now) {
  const never = !link.mailed_at;
  if (link.status === 'leaving') return never ? { link, changes: null } : null;
  const again = !never && now - link.mailed_at > AGAIN_MS;
  const unread = link.seq > link.mailed_ack;   // of theirs, not yet acknowledged
  // Nothing has happened since: most of the time, and settled without a query.
  if (!never && !again && !unread && profile.seq <= link.mailed_seq) return null;
  const changes = await changesSince(profile, link, link.acked, MAIL_ITEMS_MAX);
  const unanswered = again && (changes.items.length > 0 || link.status === 'asked');
  return never || unread || unanswered || changes.newest > link.mailed_seq ? { link, changes } : null;
}

async function owed(profile, holder, now) {
  const links = await db.all(
    `SELECT * FROM friend_links
      WHERE user_id = ? AND id <> ? AND local_user_id IS NULL AND COALESCE(direct_at, 0) < ?
        AND (status IN ('friends', 'leaving') OR (status = 'asked' AND created_at > ?))`,
    [profile.user_id, holder.id, now - UNREACHED_MS, now - LIFETIME_MS]
  );
  const out = [];
  for (const link of links) {
    const owing = await owedTo(profile, link, now);
    if (owing) out.push({ ...owing, name: nameFor(link.public_key) });
    if (out.length === LIST_MAX) break;
  }
  return out;
}

// What each message left somewhere covers, until its holder says it has it. Lost in a
// restart, which costs leaving it a second time.
const written = new Map();   // mail id -> { link, seq, ack }

async function writeTo(profile, owing) {
  const address = await ownAddress();
  const out = [];
  let size = 0;
  for (const { link, changes } of owing) {
    const message = changes ? await build(profile, link, { address, changes }) : parting(profile, link);
    const sealed = envelopes.seal(profile, link, message);
    const length = sealed.c.length + 400;
    if (length > MAIL_MAX || size + length > PART_MAX) continue;
    size += length;
    if (written.size > 2048) written.delete(written.keys().next().value);
    written.set(message.id, { link: link.id, seq: changes ? changes.through : 0, ack: link.seq });
    out.push({ id: message.id, sealed });
  }
  return out;
}

async function noteKept(ids, now) {
  for (const id of listOf(ids)) {
    const left = written.get(id);
    if (!left) continue;
    written.delete(id);
    await db.run(
      `UPDATE friend_links SET mailed_seq = ?, mailed_ack = ?, mailed_at = ? WHERE id = ?`, [left.seq, left.ack, now, left.link]
    );
  }
}

// --- Holding it ---------------------------------------------------------------

// The other friends of this account that mail can be held for: ones who will come for it.
const comingBy = (profile, link, now) => db.all(
  `SELECT id, public_key FROM friend_links
    WHERE user_id = ? AND id <> ? AND status = 'friends' AND local_user_id IS NULL AND direct_at > ?`,
  [profile.user_id, link.id, now - COMES_BY_MS]
);

async function known(profile, link, asked, now) {
  const names = new Set(listOf(asked));
  return names.size ? (await comingBy(profile, link, now)).map(friend => nameFor(friend.public_key)).filter(name => names.has(name)) : [];
}

async function hold(profile, link, put, now) {
  const friends = new Map((await comingBy(profile, link, now)).map(friend => [friend.public_key, friend.id]));
  const kept = [];
  const soon = [];
  await db.withTransaction(async () => {
    for (const item of listOf(put)) {
      const envelope = item && isId(item.id) ? envelopes.clean(item.sealed) : null;
      const to = envelope && friends.get(envelope.to);
      // Only in their own name: nobody leaves mail that claims to be from somebody else.
      if (!to || envelope.from !== link.public_key) continue;
      const text = JSON.stringify(envelope);
      if (text.length > MAIL_MAX) continue;
      const others = await db.get(
        `SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM friend_mail
          WHERE user_id = ? AND NOT (to_link = ? AND from_link = ?)`,
        [profile.user_id, to, link.id]
      );
      if (others.n >= SLOTS_MAX || others.bytes + text.length > BYTES_MAX) continue;
      await db.run(
        `INSERT INTO friend_mail (user_id, from_link, to_link, mail_id, size, at, envelope) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(to_link, from_link) DO UPDATE SET
           mail_id = excluded.mail_id, size = excluded.size, at = excluded.at, envelope = excluded.envelope`,
        [profile.user_id, link.id, to, item.id, text.length, now, text]
      );
      kept.push(item.id);
      soon.push(to);
    }
  });
  for (const id of soon) changed(profile.user_id, id);
  return kept;
}

async function heldFor(link) {
  const waiting = await db.all(`SELECT id, size FROM friend_mail WHERE to_link = ? ORDER BY at`, [link.id]);
  const fits = [];
  let size = 0;
  for (const mail of waiting) {
    size += mail.size;
    if (fits.length && size > PART_MAX) break;
    fits.push(mail.id);
  }
  if (!fits.length) return [];
  const rows = await db.all(`SELECT mail_id, envelope FROM friend_mail WHERE id IN (${fits.map(() => '?').join(',')}) ORDER BY at`, fits);
  return rows.map(row => ({ id: row.mail_id, sealed: JSON.parse(row.envelope) }));
}

async function letGo(link, ids) {
  for (const id of listOf(ids)) {
    if (isId(id)) await db.run(`DELETE FROM friend_mail WHERE to_link = ? AND mail_id = ?`, [link.id, id]);
  }
}

// --- Picking it up ------------------------------------------------------------

// Everything that came is acknowledged, whether or not it could be read: a message that
// makes no sense now will not make any next time. Nor may one stand between this account and
// the friend who only held it, so an error in it goes no further than the log. What it said
// comes again, since its sender never hears that it was read.
async function take(profile, given) {
  const got = [];
  for (const item of listOf(given)) {
    if (!item || !isId(item.id)) continue;
    const envelope = envelopes.clean(item.sealed);
    if (envelope && envelope.to === profile.public_key) {
      await receive(profile, envelope, { direct: false }).catch(error => console.error('friends: reading held mail failed:', error));
    }
    got.push(item.id);
  }
  return got;
}

// The `mail` for the next message to a friend, given the last one from them, or null
// when there is nothing to say. `asked` remembers, for as long as one call lasts, whom
// the caller has already asked about.
async function parts(profile, link, theirs, asked = new Set(), now = Date.now()) {
  if (link.status !== 'friends') return null;
  const mail = theirs && theirs.mail && typeof theirs.mail === 'object' ? theirs.mail : {};
  const out = {};
  if (mail.give) {
    out.got = await take(profile, mail.give);
    profile = await profileOf(profile.user_id);
  }
  if (mail.got) await letGo(link, mail.got);
  if (profile.carries) {
    if (mail.ask) out.can = await known(profile, link, mail.ask, now);
    if (mail.put) out.kept = await hold(profile, link, mail.put, now);
    out.give = await heldFor(link);
  }
  if (link.carries) {
    if (mail.kept) await noteKept(mail.kept, now);
    const owing = await owed(profile, link, now);
    const can = new Set(listOf(mail.can));
    if (can.size) out.put = await writeTo(profile, owing.filter(o => can.has(o.name)));
    out.ask = owing.map(o => o.name).filter(name => !can.has(name) && !asked.has(name));
    for (const name of out.ask) asked.add(name);
  }
  for (const key of Object.keys(out)) if (!out[key].length) delete out[key];
  return Object.keys(out).length ? out : null;
}

const holding = (userId) => db.get(
  `SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes FROM friend_mail WHERE user_id = ?`, [userId]
);

module.exports = { KEEP_MS, UNREACHED_MS, parts, holding, nameFor };
