// Following Jeremy: posts from a public file, one way. Whoever follows reads them like a
// friend's, and is no friend by it; nothing about them leaves this server. Also that an
// older database can hold a follow, and that messages are deflated before they are sealed.
const assert = require('assert');
const axios = require('axios');
const { zlibSync } = require('fflate');
const net = require('./friendsNet');
const { server, user, card, add, turnOn, reads } = net;

const DAY = 24 * 60 * 60 * 1000;
const FILE = 'https://feed.example.com/jeremy.json';
process.env.FRIENDS_FOLLOW_URL = FILE;

let published = null;   // what the public file holds; null is no such file
let down = false;
const asked = [];
const others = axios.defaults.adapter;
axios.defaults.adapter = async (config) => {
  if (config.url !== FILE) return others(config);
  asked.push(config);
  if (down) throw Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED', config });
  const answer = (status, data, headers = {}) => ({ status, data, headers, config, statusText: '' });
  if (!published) return answer(404, '404: Not Found');
  const etag = `"${JSON.stringify(published).length}-${published.posts.length}"`;
  return config.headers['If-None-Match'] === etag ? answer(304, '') : answer(200, JSON.parse(JSON.stringify(published)), { etag });
};

const post = (n, name, extra = {}) => ({
  id: `bindarr-post-${n}`, at: Date.now() - n * DAY, kind: 'added', count: 1, distinct: 1, cards: [{ id: `x-${n}`, name, game: 'mtg' }], ...extra,
});
let passed = 0;
const inADay = async (it, follow) => {
  await it.db.run(`UPDATE friend_links SET direct_at = direct_at - ? WHERE status = 'following'`, [DAY]);
  const real = Date.now;
  passed += 10 * 60 * 1000;
  Date.now = () => real() + passed;   // past the five minutes one reading is good for
  try { await follow.check(); } finally { Date.now = real; }
};

async function main() {
  const it = await server('alpha');
  const follow = require('../src/friends/follow');
  const links = require('../src/friends/links');
  const { db } = it;
  const [ann, ben, cat] = [await user(it, 'ann'), await user(it, 'ben'), await user(it, 'cat')];
  await turnOn(it, ann, 'Ann');
  await turnOn(it, ben, 'Ben');

  // Nobody follows until they say so, and then nothing is asked for either.
  await follow.check();
  assert.strictEqual(asked.length, 0);
  assert.deepStrictEqual(await follow.state(ann), { name: 'Jeremy', picture: null, offered: false, following: null, last: null, problem: false });
  await follow.offered(ben);
  assert.deepStrictEqual([(await follow.state(ann)).offered, (await follow.state(ben)).offered], [false, true], 'put to each of them once');

  // Before anything is published: followed, and nothing to see.
  await follow.follow(ann);
  assert.ok((await follow.state(ann)).following);
  assert.deepStrictEqual(await reads(it, ann), []);

  published = { v: 1, posts: [post(3, 'Bolt'), post(1, 'Shock'), post(200, 'Too old'), post(2, 'A box', { kind: 'shared', box: { id: 7, name: 'Best', type: 'Binder', pages: [{ i: 1, capacity: 9 }] } })] };
  await inADay(it, follow);
  assert.deepStrictEqual((await reads(it, ann)).sort(), ['Jeremy added 1: Bolt', 'Jeremy added 1: Shock', 'Jeremy shared 1: A box'], 'not one that is too old');
  const shown = (await it.feed.page(ann)).posts.find(p => p.box);
  const { box: seen } = await it.feed.open(ann, shown.id);
  assert.deepStrictEqual([seen.name, seen.pages.length, seen.id], ['Best', 1, undefined], 'as it was posted, with nothing to ask for');
  assert.deepStrictEqual(await reads(it, ben), [], 'only whoever follows');
  const [first] = (await it.feed.page(ann)).posts;
  assert.strictEqual(first.followed, true);

  // What was sent: a request for a file, saying nothing about who asks.
  assert.ok(asked.every(config => config.method === 'get' && !config.data && !/Ann|alpha/.test(JSON.stringify(config.headers))));

  // A second follower here costs no second download, and older posts are not news.
  const before = asked.length;
  const now = Date.now;
  Date.now = () => now() + passed;
  await follow.follow(ben);
  Date.now = now;
  assert.strictEqual(asked.length, before);
  assert.strictEqual((await reads(it, ben)).length, 3);
  assert.strictEqual((await it.feed.summary(ben)).unread, 0);

  // Unchanged: 304, and only the time of the visit is written. Changed: taken over.
  await inADay(it, follow);
  assert.strictEqual((await reads(it, ann)).length, 3);
  published = { v: 1, posts: [post(1, 'Shock'), post(0, 'Counterspell')] };
  await inADay(it, follow);
  assert.deepStrictEqual((await reads(it, ann)).sort(), ['Jeremy added 1: Counterspell', 'Jeremy added 1: Shock']);
  assert.strictEqual((await it.feed.summary(ann)).unread, 1, 'a new one is news');

  // A picture in the file is the followed name's, on every post.
  assert.strictEqual((await follow.state(ann)).picture, null);
  published = { ...published, picture: net.jpeg('jeremy') };
  await inADay(it, follow);
  const { picture } = await follow.state(ann);
  assert.strictEqual(await it.pictures.imageOf(picture), published.picture);
  assert.ok((await it.feed.page(ann)).posts.every(p => p.picture === picture));

  // Out of reach, or nonsense: what is there stays.
  down = true;
  await inADay(it, follow);
  assert.strictEqual((await follow.state(ann)).problem, true);
  down = false;
  const good = published;
  published = { v: 1, posts: 'no' };
  await inADay(it, follow);
  published = good;
  assert.strictEqual((await reads(it, ann)).length, 2);

  // No friend: not in the list, not counted, and nothing a friend can do reaches it.
  const { following: id } = await follow.state(ann);
  assert.deepStrictEqual(await it.people.listFor(ann), []);
  assert.strictEqual(await links.ownLink(ann, id), undefined);
  for (const what of [() => it.people.block(ann, id), () => it.people.remove(ann, id), () => it.people.edit(ann, id, { muted: true }),
    () => it.trading.offer(ann, id, { want: [{ id: 'x-1', name: 'Shock' }] }), () => it.feed.react(ann, first.id, 'heart')]) {
    await assert.rejects(what, error => error.status === 404 || error.status === 409);
  }
  await add(it, ann, await card(it, 'Mine'));
  await it.composer.compose(ann, { finish: true });
  const sent = asked.length;
  await it.sync.replan(ann);
  assert.strictEqual(asked.length, sent, 'a post of one\'s own goes nowhere near it');

  // The maintainer's script: real posts of an account, by number, in the form that is read here.
  const { run } = require('../scripts/follow-feed');
  const dan = await user(it, 'dan');
  await turnOn(it, dan, 'Dan');
  const row = await card(it, 'Opt', { game: 'mtg' });
  await add(it, dan, row, { purchase_price: 73.19, notes: 'private' });
  await it.composer.compose(dan, { finish: true });
  const said = [];
  await run(['list', 'dan'], line => said.push(line));
  assert.strictEqual(said.length, 1, said.join());
  const number = said[0].split('\t')[0];
  const file = require('path').join(require('os').tmpdir(), `bindarr-follow-${process.pid}.json`);
  const fs = require('fs');
  try {
    await run(['add', 'dan', file, number, number], () => {});
    const text = fs.readFileSync(file, 'utf8');
    const { posts } = JSON.parse(text);
    assert.deepStrictEqual(posts.map(p => [p.id, p.kind, p.cards.map(c => c.name)]), [[`bindarr-post-${number}`, 'added', ['Opt']]]);
    // A price no timestamp in the text can contain: 42 once matched the post's own time.
    assert.doesNotMatch(text, /73\.19|private|purchase/);
    await it.pictures.set(dan, net.jpeg('dan'));
    await run(['picture', 'dan', file], () => {});
    await run(['add', 'dan', file, number], () => {});
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).picture, net.jpeg('dan'), 'and it stays');
    await it.pictures.set(dan, null);
    await run(['picture', 'dan', file], () => {});
    await assert.rejects(run(['add', 'ann', file, number], () => {}), /not one this account has posted/);
    await assert.rejects(run(['add', 'dan', file], () => {}), /Usage/);
    // A container, as it is laid out and without this server's number for it.
    const { lastID: box } = await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Best', 'Binder', ?)`, [dan]);
    const { lastID: page } = await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)`, [box]);
    await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = 2000 WHERE user_id = ?`, [box, page, dan]);
    const { id: shared } = await require('../src/friends/share').share(dan, box, 'Look');
    const lines = [];
    await run(['list', 'dan'], line => lines.push(line));
    assert.ok(lines.some(line => line.includes('Best: Opt')), lines.join());
    await run(['add', 'dan', file, String(shared)], () => {});
    const whole = fs.readFileSync(file, 'utf8');
    const put = JSON.parse(whole).posts.find(p => p.kind === 'shared');
    assert.deepStrictEqual([put.box.name, put.box.id, put.note, put.cards[0].pos], ['Best', undefined, 'Look', 2000]);
    assert.doesNotMatch(whole, /private|purchase|"value"/);
    await run(['drop', 'dan', file, number, String(shared)], () => {});
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { v: 1, posts: [] });
  } finally { fs.rmSync(file, { force: true }); }

  // With a backup to another account, which starts empty and reads the file again.
  const saved = await require('../src/friends/backup').dump(ann);
  assert.ok(saved.links.some(link => link.status === 'following'));
  await db.run(`UPDATE friend_profiles SET public_key = 'moved' WHERE user_id = ?`, [ann]);
  await require('../src/friends/backup').restore(cat, saved);
  assert.ok((await follow.state(cat)).following);

  // Turned off by whoever runs the server.
  process.env.FRIENDS = 'local';
  assert.strictEqual(await follow.state(ann), null);
  delete process.env.FRIENDS;

  await follow.unfollow(ann);
  assert.deepStrictEqual([(await follow.state(ann)).following, (await follow.state(ann)).offered], [null, true], 'and is not offered again');
  assert.deepStrictEqual(await reads(it, ann), ['me added 1: Mine']);
  assert.strictEqual((await reads(it, ben)).length, 2, 'somebody else\'s follow is theirs');

  // A database from before there was following: its table refuses one, until it is opened.
  const old = `CHECK (status IN ('asked', 'asking', 'friends', 'blocked', 'leaving'))`;
  await db.run('PRAGMA writable_schema = ON');
  await db.run(`UPDATE sqlite_master SET sql = replace(sql, ', ''following'')', ')') WHERE name = 'friend_links'`);
  await db.run('PRAGMA writable_schema = RESET');
  assert.ok((await db.get(`SELECT sql FROM sqlite_master WHERE name = 'friend_links'`)).sql.includes(old));
  await db.run(`DELETE FROM friend_links WHERE status = 'following'`);
  await assert.rejects(() => follow.follow(ann), /CHECK/);
  await require('../src/friends/schema').ensureFriendTables();
  await follow.follow(ann);
  assert.ok((await follow.state(ann)).following);
  assert.strictEqual((await db.get('PRAGMA integrity_check')).integrity_check, 'ok');
  await assert.rejects(() => db.run(`UPDATE friend_links SET status = 'nonsense'`), /CHECK/);
  follow.stop();

  // --- Deflated before sealed ----------------------------------------------------
  const { keys } = it;
  const [a, b] = [keys.newKeys(), keys.newKeys()];
  const shared = keys.sharedKey(a, b.publicKey);
  const big = { cards: Array.from({ length: 50 }, (_, i) => ({ id: `sv3pt5-${i}`, name: `Card ${i}`, set: 'Scarlet & Violet 151', image: `https://images.pokemontcg.io/sv3pt5/${i}.png` })) };
  const sealed = keys.seal(shared, big);
  assert.ok(sealed.c.length < JSON.stringify(big).length / 3, `${sealed.c.length} of ${JSON.stringify(big).length}`);
  assert.deepStrictEqual(keys.open(keys.sharedKey(b, a.publicKey), sealed.n, sealed.c), big);
  const small = keys.seal(shared, { hi: 'é' });
  assert.deepStrictEqual(keys.open(shared, small.n, small.c), { hi: 'é' });
  // Something small that unpacks to far more than any message, and something cut short.
  const nacl = require('tweetnacl');
  const sealBytes = (bytes) => { const n = nacl.randomBytes(24); return [keys.encode(n), keys.encode(nacl.box.after(bytes, n, shared))]; };
  const json = new TextEncoder().encode(JSON.stringify({ x: 'a'.repeat(50 * 1024 * 1024) }));
  const bomb = zlibSync(json);
  assert.ok(bomb.length < 100 * 1024);
  const began = Date.now();
  assert.strictEqual(keys.open(shared, ...sealBytes(bomb)), null);
  assert.ok(Date.now() - began < 1000);
  const packed = zlibSync(new TextEncoder().encode(JSON.stringify(big)));
  assert.strictEqual(keys.open(shared, ...sealBytes(packed.subarray(0, packed.length - 20))), null);
  assert.strictEqual(keys.open(shared, ...sealBytes(new Uint8Array(0))), null);

  console.log('following, and deflated messages: ok');
}

main().then(() => (net.cleanup ? net.cleanup() : null)).then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
