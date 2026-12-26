// Following Jeremy, who makes Bindarr: the one account anybody can see posts of without
// being friends, so that a first feed is not an empty page.
//
// It goes one way. The posts are a public file on GitHub that this server reads a few
// times a day, once for everybody here who follows. Nothing is sent: no name, no key, no
// cards, and Jeremy's own server is never called, so it does not matter how many follow.
// What GitHub sees is what it sees of any download, this server's address.
//
// Nobody follows until they press the button. A follow is a row of friend_links with a
// status of its own, 'following', so that its posts are stored, matched with the wishlist
// and shown like a friend's. links.js ownLink leaves such a row out, which keeps everything
// else a friend can do (trades, a look at the collection, blocking) away from it.
//
// It is offered once: `offered` is set as soon as the page has shown the button, or when it
// is pressed, and from then on nothing brings it up again.
//
// The file is written with backend/scripts/follow-feed.js.
'use strict';

const axios = require('axios');
const db = require('../db');
const backgroundWork = require('../utils/backgroundWork');
const { mode } = require('./address');
const keys = require('./keys');
const { linkTo, makeLink, forget } = require('./links');
const { applyItems } = require('./messages');
const { SHARED } = require('./cards');
const pictures = require('./pictures');

const KEY = 'follow:jeremy';   // where a friend's public key would be; no key looks like it
const NAME = 'Jeremy';
const DEFAULT_URL = 'https://raw.githubusercontent.com/thenotoriousJeremy/bindarr/follow-feed/jeremy.json';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const EVERY_MS = 6 * HOUR;
const RETRY_MS = HOUR;
const FRESH_MS = 5 * MINUTE;      // as long as GitHub itself may answer with an older one
const DEADLINE_MS = 15 * 1000;
const MAX_BYTES = 1024 * 1024;
const MAX_POSTS = 60;

const url = () => String(process.env.FRIENDS_FOLLOW_URL || DEFAULT_URL).trim();
const available = () => mode() === 'on' && url().toLowerCase() !== 'off';

let file = null;       // { posts, picture, version, etag, at } as last read
let problem = false;   // the last try did not work
let timer = null;
let running = false;
let queue = Promise.resolve();

// A container is shown as it was posted. Its number is of no use here: there is nobody to
// ask for how it is now.
const withoutNumber = (post) => (post.kind === SHARED && post.box ? { ...post, box: { ...post.box, id: undefined } } : post);

// The file as it is now. One that is not there has nothing in it yet.
async function read() {
  if (file && Date.now() - file.at < FRESH_MS) return file;
  const response = await axios.get(url(), {
    headers: { Accept: 'application/json', ...(file && file.etag ? { 'If-None-Match': file.etag } : {}) },
    timeout: DEADLINE_MS, maxRedirects: 0, maxContentLength: MAX_BYTES, validateStatus: () => true, responseType: 'json',
  });
  if (response.status === 304 && file) {
    file.at = Date.now();
    return file;
  }
  if (response.status === 404) return { posts: null, version: null };
  const posts = response.status === 200 && response.data && response.data.v === 1 ? response.data.posts : null;
  if (!Array.isArray(posts)) throw new Error(`the followed feed answered ${response.status}`);
  const picture = pictures.clean(response.data.picture);
  file = {
    picture,
    posts: posts.filter(post => post && typeof post === 'object').slice(-MAX_POSTS).map(withoutNumber),
    version: keys.hash(JSON.stringify([posts, picture])), etag: (response.headers && response.headers.etag) || null, at: Date.now(),
  };
  return file;
}

const followers = () => db.all(
  `SELECT l.* FROM friend_links l JOIN friend_profiles p ON p.user_id = l.user_id AND p.enabled = 1 WHERE l.status = 'following'`
);

// One follower's posts made the same as the file's. `log_id` says which version they have.
async function bring(link, { posts, picture, version }) {
  await db.withTransaction(async () => {
    if (!(await db.get(`SELECT 1 FROM friend_links WHERE id = ?`, [link.id]))) return;   // stopped following meanwhile
    if (posts && link.log_id !== version) {
      const listed = new Set(posts.map(post => post.id));
      const gone = (await db.all(`SELECT post_id FROM friend_posts WHERE link_id = ?`, [link.id])).filter(row => !listed.has(row.post_id));
      await applyItems({ user_id: link.user_id }, link, [
        ...gone.map(row => ({ k: 'gone', id: row.post_id })), ...posts.map(post => ({ ...post, k: 'post' })),
      ], Date.now());
      await db.run(`UPDATE friend_links SET log_id = ?, picture = ? WHERE id = ?`, [version, picture && await pictures.keep(picture), link.id]);
    }
    await db.run(`UPDATE friend_links SET direct_at = ? WHERE id = ?`, [Date.now(), link.id]);
  });
}

function arm(at) {
  clearTimeout(timer);
  timer = null;
  if (!running) return;
  if (at === Infinity) return;   // nobody follows
  // Outside any transaction it is armed from: its work is its own.
  timer = db.outsideTransaction(() => setTimeout(() => { check(); }, Math.max(MINUTE / 2, at - Date.now())));
  if (timer.unref) timer.unref();
}

// Read the file for whoever is due, and plan the next time. `userId`: that account now.
// Never throws: what went wrong is said by state(), and tried again in an hour.
function check(userId = null) {
  queue = queue.then(() => backgroundWork.start('followed feed', async () => {
    const all = available() ? await followers() : [];
    if (!all.length) return arm(Infinity);
    const now = Date.now();
    const due = all.filter(link => link.user_id === userId || (link.direct_at || 0) + EVERY_MS <= now);
    try {
      if (due.length) {
        const found = await read();
        for (const link of due) await bring(link, found);
        problem = false;
      }
    } catch (error) {
      problem = true;
      console.warn('friends: the followed feed could not be read:', error.code || error.message);
      return arm(now + RETRY_MS);
    }
    const oldest = Math.min(...(await followers()).map(link => link.direct_at || now));
    return arm(oldest + EVERY_MS * (1 + Math.random() * 0.2));
  })).catch(error => console.error('friends: the followed feed failed:', error));
  return queue;
}

// For the page: whether there is somebody to follow, and whether this account does.
async function state(userId) {
  if (!available()) return null;
  const link = await linkTo(userId, KEY);
  const own = await db.get(`SELECT follow_offered FROM friend_profiles WHERE user_id = ?`, [userId]);
  return { name: NAME, picture: link ? link.picture : null, offered: !!(own && own.follow_offered), following: link ? link.id : null, last: link ? link.direct_at : null, problem: !!link && problem };
}

const offered = (userId) => db.run(`UPDATE friend_profiles SET follow_offered = 1 WHERE user_id = ? AND follow_offered = 0`, [userId]);

async function follow(userId) {
  await offered(userId);
  if (!(await linkTo(userId, KEY))) await makeLink({ userId, publicKey: KEY, status: 'following', name: NAME });
  await check(userId);
}

async function unfollow(userId) {
  const link = await linkTo(userId, KEY);
  if (link) await forget(link);
  await offered(userId);
}

// A follow in a restored backup (friends/backup.js). Its posts come with the next reading.
const restoreFollow = (userId, now) => db.run(
  `INSERT OR IGNORE INTO friend_links (user_id, public_key, status, name, news_from, created_at) VALUES (?, ?, 'following', ?, ?, ?)`,
  [userId, KEY, NAME, now, now]
);

function start() {
  running = true;
  arm(Date.now() + MINUTE);
}

function stop() {
  running = false;
  clearTimeout(timer);
  timer = null;
  file = null;
  problem = false;
}

module.exports = { KEY, MAX_BYTES, available, state, offered, follow, unfollow, check, restoreFollow, start, stop };
