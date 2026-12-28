// Profile pictures: the account's own, and the ones friends have.
//
// A picture is one small square JPEG, cut and made smaller by the page before it is sent
// (frontend/src/utils/squarePicture.js), so it is kept as the text of a data: URL and needs
// no file and no image library, which a phone does not have. It is stored once, under the
// hash of itself, and everything else only names that hash: a list of friends stays small,
// and a page asks for each picture once. The hash is only told to people who may see the
// picture, and cannot be guessed, so knowing it is what lets somebody read it.
//
// Friends elsewhere get it with the exchange (friends/messages.js). Every message names its
// sender's picture (`pic`) and the one its sender has of the reader (`have.pic`). The
// picture itself goes along only while those differ, so it is sent once.
'use strict';

const db = require('../db');
const keys = require('./keys');

const MAX_CHARS = 40 * 1024;   // about 30 KB of JPEG
const MAX_SIDE = 512;
const START = 'data:image/jpeg;base64,';
const ID = /^[A-Za-z0-9_-]{43}$/;

// How large the JPEG says it is, or null when it is none. A few bytes can claim to be a
// picture of 65,000 pixels a side, which whoever is shown it would have to make room for.
function sizeOf(base64) {
  let bytes;
  try { bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0)); } catch { return null; }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const two = (at) => (bytes[at] << 8) | bytes[at + 1];
  for (let at = 2; at + 9 < bytes.length;) {
    const marker = bytes[at + 1];
    if (bytes[at] !== 0xff) return null;
    if (marker === 0xff) { at++; continue; }   // padding
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: two(at + 5), width: two(at + 7) };
    // Marks without a length, or the picture itself before anything said its size: no
    // camera or app writes that, and a decoder that steps over it reads another size.
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xda)) return null;
    if (two(at + 2) < 2) return null;
    at += 2 + two(at + 2);
  }
  return null;
}

// The picture in something that arrived, from a member or a friend's server, or null.
function clean(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_CHARS || !raw.startsWith(START)) return null;
  const base64 = raw.slice(START.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const size = sizeOf(base64);
  return size && size.width > 0 && size.height > 0 && size.width <= MAX_SIDE && size.height <= MAX_SIDE ? raw : null;
}

// Keep a clean picture, and say what it is called from here on.
async function keep(image) {
  const id = keys.hash(image);
  await db.run(`INSERT OR IGNORE INTO friend_pictures (id, image) VALUES (?, ?)`, [id, image]);
  return id;
}

const imageOf = async (id) => {
  const row = typeof id === 'string' && ID.test(id) && await db.get(`SELECT image FROM friend_pictures WHERE id = ?`, [id]);
  return row ? row.image : null;
};

// The account's own; null takes it away. Having chosen one is a choice of its owner's
// (friends/members.js).
const set = (userId, image) => db.withTransaction(async () => {
  await db.run(`UPDATE friend_profiles SET picture = ?, by_server = 0 WHERE user_id = ?`, [image && await keep(image), userId]);
});

// The picture of the friend in a row `l` of friend_links, for a query's column list. A
// friend here has it in their own profile. Somebody blocked has none.
const OF_LINK = `CASE WHEN l.status = 'blocked' THEN NULL WHEN l.local_user_id IS NULL THEN l.picture
  ELSE (SELECT o.picture FROM friend_profiles o WHERE o.user_id = l.local_user_id) END`;

// --- In a message -------------------------------------------------------------------

// What a message to this friend says about the two pictures.
async function toSay(profile, link) {
  const own = profile.picture || '';
  const image = own && link.picture_told !== own ? await imageOf(own) : null;
  return { pic: own, ...(image ? { picture: image } : {}) };
}

// Which picture a friend's message says they have: { id, image }, with an `image` when it is
// new here. undefined when it does not say, or names one it did not bring.
function said(message, link) {
  if (message.pic === '') return { id: null };
  if (typeof message.pic !== 'string' || !ID.test(message.pic)) return undefined;
  if (message.pic === link.picture) return { id: link.picture };
  const image = clean(message.picture);
  return image && keys.hash(image) === message.pic ? { id: message.pic, image } : undefined;
}

// Which of ours they say they have, as friend_links.picture_told keeps it.
const told = (have) => (typeof have.pic === 'string' && (have.pic === '' || ID.test(have.pic)) ? have.pic : null);

// Pictures nobody has any more. Once a day, with the rest (friends/feed.js purge).
const sweep = () => db.run(
  `DELETE FROM friend_pictures WHERE id NOT IN (
     SELECT picture FROM friend_profiles WHERE picture IS NOT NULL UNION SELECT picture FROM friend_links WHERE picture IS NOT NULL)`
);

module.exports = { MAX_CHARS, MAX_SIDE, OF_LINK, clean, keep, imageOf, set, toSay, said, told, sweep };
