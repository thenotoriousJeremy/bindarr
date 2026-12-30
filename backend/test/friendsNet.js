// Several Bindarrs in one process, for the friends feed's tests: each `server()` is the
// whole backend loaded again over a database of its own, and what one posts to another
// goes through axios as it does for real, into that other one's answer. So a test
// decides who can reach whom, and can make a day pass, neither of which it could do to
// real server processes (test/e2e/friends.test.js drives those).
//
// Not a test itself (no .test.js), so test/run.js does not run it on its own.
const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');
const jpeg = require('./jpeg');

const SRC = path.join(__dirname, '..', 'src') + path.sep;
const servers = new Map();   // 'http://name.example.com' -> server
const phones = [];           // the ones nobody can call
const traffic = [];          // every request made: { from?, to, bytes, status }
let losing = false;
let answerInstead = null;

process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
process.env.BINDARR_DISABLE_FX_SYNC = '1';
delete process.env.DEFAULT_ADMIN_PASSWORD;
delete process.env.PUBLIC_BASE_URL;
for (const name of ['FRIENDS', 'FRIENDS_PORT', 'FRIENDS_PUBLIC_URL', 'FRIENDS_ALLOW_PRIVATE']) delete process.env[name];

axios.defaults.adapter = async (config) => {
  const url = new URL(config.url);
  const target = servers.get(url.origin);
  const refuse = (code) => Object.assign(new Error(code), { code, config });
  if (!target || !target.up) {
    traffic.push({ to: url.origin, bytes: 0, status: 0 });
    throw refuse('ECONNREFUSED');
  }
  const answer = (status, data) => {
    traffic.push({ to: url.origin, bytes: String(config.data || '').length, back: JSON.stringify(data).length, status });
    return { status, data, headers: {}, config, statusText: '' };
  };
  if (url.pathname !== '/api/friend-exchange') return answer(404, 'no such page');
  if (config.method === 'get') return answer(200, { bindarr: 'friends', v: 1 });
  // Through JSON both ways, as the network would take it.
  const envelope = await (answerInstead || target.friends.answerCall)(JSON.parse(config.data));
  if (losing) throw refuse('ECONNRESET');
  return envelope ? answer(200, JSON.parse(JSON.stringify(envelope))) : answer(404, { error: 'Not found' });
};

// name: [a-z]+, which is also its address, http://<name>.example.com, unless `address` is null.
async function server(name, { address = `http://${name}.example.com` } = {}) {
  const file = path.join(os.tmpdir(), `bindarr-friends-${name}-${process.pid}.db`);
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
  for (const key of Object.keys(require.cache)) if (key.startsWith(SRC)) delete require.cache[key];
  process.env.DB_PATH = file;
  const db = require('../src/db');
  await db.initDb();
  if (address) await db.run(`UPDATE app_settings SET public_base_url = ? WHERE id = 1`, [address]);
  const own = (module) => require(`../src/${module}`);
  const it = {
    name, address, db, file, up: true,
    friends: own('friends'), composer: own('friends/composer'), feed: own('friends/feed'), people: own('friends/people'),
    profile: own('friends/profile'), exchange: own('friends/exchange'), mail: own('friends/mail'), sync: own('friends/sync'),
    keys: own('friends/keys'), wants: own('friends/wants'), messages: own('friends/messages'), contact: own('friends/contact'),
    envelope: own('friends/envelope'), history: own('utils/collectionHistory'), trash: own('utils/collectionTrash'), backup: own('routes/backup'),
    shelf: own('friends/shelf'), share: own('friends/share').share, trading: own('friends/trading'), visit: own('friends/visit').visit, pictures: own('friends/pictures'),
  };
  if (address) servers.set(address, it);
  else phones.push(it);
  return it;
}

async function user(it, username) {
  const { lastID: id } = await it.db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`, [username, `share-${username}-${it.name}`]
  );
  return id;
}

let cards = 0;
async function card(it, name, extra = {}) {
  const row = {
    id: `card-${++cards}`, name, game: 'mtg', set_id: 'tst', set_name: 'Test Set', number: String(cards), rarity: 'Rare',
    image_url: `https://cards.scryfall.io/normal/${cards}.jpg`, price_trend: 1, price_normal: 1, price_currency: 'USD', ...extra,
  };
  const columns = Object.keys(row);
  await it.db.run(`INSERT OR REPLACE INTO card_cache (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row));
  return row;
}

// Copies added to a collection the way the add route does it: the row and its event.
// `at` backdates both.
async function add(it, userId, cardRow, { copies = 1, at = null, event = 'added', changes = { printing: [null, 'Normal'] }, ...extra } = {}) {
  const ids = [];
  for (let i = 0; i < copies; i++) {
    const row = { card_id: cardRow.id, user_id: userId, quantity: 1, condition: 'Near Mint', printing: 'Normal', language: 'English', list_type: 'collection', game: cardRow.game, purchase_price: 0, ...extra };
    const columns = Object.keys(row);
    ids.push((await it.db.run(`INSERT INTO collection (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, Object.values(row))).lastID);
  }
  await it.history.recordEvents(userId, ids.map(id => ({ entry_id: id, card_id: cardRow.id, event, changes })));
  if (at) {
    await it.db.run(
      `UPDATE collection_events SET created_at = ? WHERE entry_id IN (${ids.map(() => '?').join(',')})`,
      [new Date(at).toISOString().slice(0, 19).replace('T', ' '), ...ids]
    );
  }
  return ids;
}

const turnOn = (it, userId, name) => it.profile.turnOn(userId, name).then(() => it.profile.agree(userId)).then(() => it.profile.profileOf(userId));

// What somebody's feed says, short: "Alex added 3: Shock x2, Bolt".
async function reads(it, userId, options) {
  const { posts } = await it.feed.page(userId, options);
  return posts.map(post => `${post.mine ? 'me' : post.name} ${post.kind} ${post.count}: `
    + post.cards.map(c => `${c.name}${c.qty ? ` x${c.qty}` : ''}`).join(', '));
}

// One call from an account to its friend by name, right now.
async function call(it, userId, friendName) {
  const link = await it.db.get(`SELECT * FROM friend_links WHERE user_id = ? AND name = ?`, [userId, friendName]);
  return it.exchange.call(await it.profile.profileOf(userId), link);
}

async function cleanup() {
  for (const it of [...servers.values(), ...phones]) {
    it.friends.stop();
    await new Promise(resolve => { try { it.db.dbConnection.close(() => resolve()); } catch { resolve(); } });
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(it.file + suffix, { force: true, maxRetries: 5, retryDelay: 50 });
  }
}

// Run each test in turn, then remove every database; a failure is the exit code.
async function run(name, tests) {
  try {
    for (const test of tests) {
      await test();
      console.log(`PASS: ${test.name}`);
    }
    console.log(`${name} passed`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
}

module.exports = {
  server, user, card, jpeg, add, turnOn, reads, call, cleanup, run, traffic,
  loseAnswers: (value) => { losing = value; },       // the call arrives, its answer does not
  answerWith: (fn) => { answerInstead = fn; },       // something else answers, for every server
};
