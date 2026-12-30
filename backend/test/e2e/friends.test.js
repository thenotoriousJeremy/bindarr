// The friends feed end to end: two real servers and the phone's own backend, over HTTP.
//
// Alice's server can be reached, on a port of its own that answers nothing else
// (FRIENDS_PORT). Bob's cannot, and neither can Pia's phone, so each of them calls hers,
// and what Bob and Pia post for each other waits there. The unit suites (test/friends*.test.js)
// cover the cases; this one proves that the mounts, the timers and the network carry them.
//
// Runs offline (harness.js): every card is seeded, and nothing leaves the machine.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const harness = require('./harness');
const { freePort } = require('../freePort');
const jpeg = require('../jpeg');
const { loadEmbedded } = require('../deviceHarness');

const SRC = path.join(__dirname, '..', '..', 'src') + path.sep;
const stops = [];

const seedCard = (db, id, name, price = 1) => db.run(
  `INSERT INTO card_cache (id, name, game, set_id, set_name, number, price_trend, image_url, language, last_updated)
   VALUES (?, ?, 'pokemon', 'base1', 'Base Set', '1', ?, ?, 'English', datetime('now'))`,
  [id, name, price, `https://images.pokemontcg.io/${id}.png`]
);

// One database with everybody on it, copied for the second server: building one takes
// seconds, and who is on it does not matter until somebody turns Friends on.
async function prepareServers() {
  const [a, b] = [harness.tempDatabase('friendsb'), harness.tempDatabase('friendsa')].reverse();
  const db = require('../../src/db');
  await harness.prepare(db);
  const [alice, bob, admin] = [await harness.member(db, 'alice'), await harness.member(db, 'bob'), await harness.admin(db)];
  // Nobody has it on to begin with (the members' switch is at the end).
  await db.run(`UPDATE app_settings SET friends_members = 0 WHERE id = 1`);
  const { hashApiKey, hashPassword } = require('../../src/utils/authHelpers');
  await db.run(`UPDATE users SET password_hash = ? WHERE id = ?`, [await hashPassword('the password of bob'), bob.id]);
  await db.run(`UPDATE users SET api_key = ?, username = 'alice@home.example' WHERE id = ?`, [hashApiKey('key-of-alice'), alice.id]);
  for (const name of ['alice', 'bob']) await seedCard(db, `e2e-${name}`, `${name}'s card`);
  await new Promise(resolve => db.dbConnection.close(() => resolve()));
  fs.copyFileSync(a.file, b.file);
  stops.push(() => harness.cleanup(null, a), () => harness.cleanup(null, b));
  return { a, b, alice, bob, admin, key: { headers: { Authorization: 'Bearer key-of-alice' } } };
}

async function until(what, check, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await check();
    if (last) return last;
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error(`${what}: not in ${ms / 1000} s`);
}

async function main() {
  const made = await prepareServers();
  const port = await freePort();
  // What "Follow Jeremy" reads, from this machine instead of GitHub.
  const file = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ v: 1, posts: [{ id: 'bindarr-post-1', at: Date.now() - 6e4, kind: 'added', count: 1, distinct: 1, cards: [{ id: 'x', name: 'Opt', game: 'mtg' }] }] }));
  });
  await new Promise(resolve => file.listen(0, '127.0.0.1', resolve));
  stops.push(() => new Promise(resolve => { file.close(resolve); file.closeAllConnections(); }));
  const near = { FRIENDS_FOLLOW_URL: `http://127.0.0.1:${file.address().port}/jeremy.json`, FRIENDS_ALLOW_PRIVATE: 'true', PUBLIC_BASE_URL: undefined, FRIENDS: undefined };
  const [serverA, firstB] = await Promise.all([
    harness.startServer(made.a, { env: { ...near, FRIENDS_PORT: String(port), FRIENDS_PUBLIC_URL: `http://localhost:${port}` } }),
    harness.startServer(made.b, { env: { ...near, FRIENDS_PORT: undefined, FRIENDS_PUBLIC_URL: undefined } }),
  ]);
  let serverB = firstB;
  stops.push(() => serverA.stop(), () => serverB.stop());

  // The phone: the same routes, with no server around them. Its friends' calls are its own.
  const adapter = require('axios').defaults.adapter;
  for (const key of Object.keys(require.cache)) if (key.startsWith(SRC)) delete require.cache[key];
  const phone = loadEmbedded('friendsphone');
  stops.push(() => phone.cleanup());
  require('axios').defaults.adapter = adapter;   // the real one: it only has this machine to call
  const { token } = await phone.embedded.start({ background: false });
  await seedCard(phone.db, 'e2e-pia', 'pia\'s card');
  await require('../../src/friends').start({ onPhone: true });
  stops.push(() => require('../../src/friends').stop());

  const over = (server, who) => async (method, url, body, expected = 200) => {
    const res = await server().request(method, `/api${url}`, { as: who, body });
    assert.strictEqual(res.status, expected, `${method} ${url}: ${res.status} ${res.text || res.error}`);
    return res.json;
  };
  const alice = over(() => serverA, made.alice);
  const bob = over(() => serverB, made.bob);
  const pia = async (method, url, body, expected = 200) => {
    const res = await phone.embedded.handle({
      method, url: `/api${url}`, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.strictEqual(res.status, expected, `${method} ${url}: ${res.status} ${res.body}`);
    return JSON.parse(res.body);
  };
  const friendOf = async (who, name) => (await who('GET', '/friends')).friends.find(friend => friend.own_name === name);
  const isFriend = async (who, name) => { const found = await friendOf(who, name); return found && found.status === 'friends' ? found : null; };
  const addAndPost = async (who, cardId) => {
    await who('POST', '/collection', { card_id: cardId, purchase_price: 77.77, notes: 'private words' });
    await who('POST', '/friends/draft/post');
  };
  const feedOf = async (who) => (await who('GET', '/friends/feed')).posts.map(post => `${post.name || 'me'}: ${post.cards.map(card => card.name).join(', ')}`);

  // --- Off until turned on, and not for anybody else -------------------------------
  assert.deepStrictEqual(await alice('GET', '/friends'), { mode: 'on', address: `http://localhost:${port}`, profile: null, known: 0, follow: { name: 'Jeremy', picture: null, offered: false, following: null, last: null, problem: false } });
  assert.strictEqual((await alice('POST', '/friends/follow', undefined, 409)).code, 'friends_off');
  assert.strictEqual((await alice('GET', '/friends/feed', undefined, 409)).code, 'friends_off');
  assert.deepStrictEqual(await alice('GET', '/friends/summary'), { mode: 'on', on: false });
  assert.strictEqual((await serverA.request('GET', '/api/friends')).status, 401);
  assert.strictEqual((await serverA.request('GET', '/api/friends', { as: made.key })).json.code, 'api_key_refused');
  assert.strictEqual((await serverA.request('GET', '/api/backup', { as: made.key })).json.data.friends, null);
  // Turned on without a name: what comes before the @ of an email address, not all of it.
  assert.strictEqual((await alice('PUT', '/friends/profile', { enabled: true }, 409)).code, 'friends_terms');
  assert.strictEqual((await alice('PUT', '/friends/profile', { enabled: true, terms: true })).profile.name, 'alice');
  await alice('PUT', '/friends/profile', { enabled: true, name: 'Alice' });
  await bob('PUT', '/friends/profile', { enabled: true, terms: true, name: 'Bob' });
  await pia('PUT', '/friends/profile', { enabled: true, terms: true, name: 'Pia' });
  assert.strictEqual((await pia('GET', '/friends')).address, null, 'a phone cannot be called');

  // --- A picture, and no feed at all ---------------------------------------------------
  const image = jpeg('alice');
  await alice('PUT', '/friends/picture', { image: 'data:image/png;base64,AAAA' }, 400);
  const { picture } = (await alice('PUT', '/friends/picture', { image })).profile;
  assert.deepStrictEqual(await bob('GET', `/friends/pictures/${picture}`, undefined, 404), await bob('GET', '/friends/pictures/nothing', undefined, 404), 'not on his server yet');
  assert.deepStrictEqual(await alice('GET', `/friends/pictures/${picture}`), { image });
  await alice('POST', '/friends/follow/offered');
  assert.strictEqual((await alice('GET', '/friends')).follow.offered, true);
  const closed = await alice('PUT', '/friends/profile', { enabled: false });
  assert.deepStrictEqual([closed.profile.enabled, closed.profile.closed], [false, true]);
  assert.deepStrictEqual(await alice('GET', '/friends/summary'), { mode: 'on', on: false, closed: true });
  const open = await alice('PUT', '/friends/profile', { closed: false });
  assert.deepStrictEqual([open.profile.enabled, open.profile.closed, open.profile.picture], [true, false, picture]);

  // --- Following, which is one way -----------------------------------------------------
  await alice('POST', '/friends/follow');
  await until('the followed posts', async () => (await feedOf(alice)).join() === 'Jeremy: Opt');
  assert.ok((await alice('GET', '/friends')).follow.following);
  assert.deepStrictEqual((await alice('GET', '/friends')).friends, []);
  const [opt] = (await alice('GET', '/friends/feed')).posts;
  assert.strictEqual((await serverA.request('PUT', `/api/friends/posts/${opt.id}/reaction`, { as: made.alice, body: { reaction: 'heart' } })).status, 404);
  await alice('DELETE', '/friends/follow');
  assert.deepStrictEqual(await feedOf(alice), []);

  // --- The port that is only for friends --------------------------------------------
  const at = (where, init) => fetch(`http://localhost:${port}${where}`, init);
  assert.deepStrictEqual(await (await at('/api/friend-exchange')).json(), { bindarr: 'friends', v: 1 });
  for (const where of ['/', '/api/health', '/api/friends', '/api/auth/login', '/api/collection']) assert.strictEqual((await at(where)).status, 404, where);
  const send = (body) => at('/api/friend-exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  assert.deepStrictEqual([(await send('{}')).status, (await send('{oops')).status, (await send(`{"c":"${'x'.repeat(1100000)}"}`)).status], [404, 400, 413]);
  assert.deepStrictEqual(await alice('POST', '/friends/check-address'), { address: `http://localhost:${port}`, answers: true, problem: null });

  // --- A code, a call by itself, a post, a reaction -----------------------------------
  const { code, link } = await alice('POST', '/friends/invites');
  assert.strictEqual(link, null, 'no link to a port that has no pages');
  assert.strictEqual((await bob('POST', '/friends/people', { code: 'hello' }, 400)).code, 'friend_code_none');
  assert.strictEqual((await bob('POST', '/friends/people', { code })).status, 'asked');
  await until('Bob and Alice are friends', () => isFriend(bob, 'Alice'));
  await until('and she knows it', () => isFriend(alice, 'Bob'));
  await addAndPost(alice, 'e2e-alice');
  await bob('POST', `/friends/people/${(await friendOf(bob, 'Alice')).id}/call`);
  await until('Alice\'s post reaches Bob', async () => (await feedOf(bob)).includes('Alice: alice\'s card'));
  assert.strictEqual((await bob('GET', '/friends/summary')).unread, 1);
  const { posts: [post], newest } = await bob('GET', '/friends/feed');
  assert.deepStrictEqual(await bob('POST', '/friends/seen', { up_to: newest }), { mode: 'on', on: true, unread: 0, requests: 0, held: 0, reactions: 0, trades: 0 });
  assert.strictEqual((await bob('GET', '/friends/feed')).newest, null, 'nothing left to mark');
  const opened = JSON.stringify(await bob('GET', `/friends/posts/${post.id}`));
  assert.ok(!opened.includes('77.77') && !opened.includes('private words'));
  await bob('PUT', `/friends/posts/${post.id}/reaction`, { reaction: 'fire' });
  await until('and his reaction reaches her', async () => (await alice('GET', '/friends/summary')).reactions === 1);
  const read = await alice('GET', '/friends/feed');
  assert.deepStrictEqual([read.newest, read.reacted.map(p => p.reactions)], [null, [[{ name: 'Bob', reaction: 'fire' }]]]);
  assert.deepStrictEqual(read.posts[0].reactions, [{ name: 'Bob', reaction: 'fire' }]);
  assert.strictEqual((await alice('POST', '/friends/seen', { up_to: 0, reacted_to: read.newest_reaction })).reactions, 0);
  assert.deepStrictEqual((await alice('GET', '/friends/feed')).reacted, []);
  await alice('POST', '/friends/seen', { reacted_to: 'x' }, 404);

  // --- A shared container, a look around, and a trade -------------------------------------
  const { id: box } = await alice('POST', '/locations', { name: 'Pages', type: 'Binder' });
  assert.strictEqual((await alice('POST', '/friends/shares', { location_id: box }, 400)).code, 'friend_box_empty');
  assert.strictEqual((await bob('POST', '/friends/shares', { location_id: box }, 404)).code, 'container_not_found', 'only one\'s own');
  const [copy] = await alice('GET', '/collection');
  await alice('PUT', `/collection/${copy.entry_id}`, { location_id: box });
  await alice('POST', '/friends/shares', { location_id: box, note: 'My first page' });
  const alices = (await friendOf(bob, 'Alice')).id;
  await bob('POST', `/friends/people/${alices}/call`);
  const shared = await until('the shared container reaches Bob', async () => (await bob('GET', '/friends/feed')).posts.find(p => p.kind === 'shared'));
  assert.deepStrictEqual([shared.box.name, shared.note], ['Pages', 'My first page']);
  const shelf = (ask) => until(`Bob sees ${ask}`, async () => { const seen = await bob('GET', `/friends/people/${alices}/shelf?${ask}`); return !seen.waiting && seen; });
  assert.strictEqual((await shelf(`view=box&box=${box}`)).cards[0].pos, 1000);
  assert.deepStrictEqual(await shelf('view=cards&of=collection'), { refused: true, waiting: false }, 'the rest stays closed');
  await alice('PUT', '/friends/profile', { opens: ['collection'] });
  const { cards: [wanted] } = await shelf('view=cards&of=collection&sort=name');
  assert.doesNotMatch(JSON.stringify(wanted), /77\.77|private words/);
  await bob('POST', '/friends/trades', { friend: alices, want: [wanted], give: [], note: 'May I?' });
  const asked = await until('the request reaches Alice', async () => (await alice('GET', '/friends/trades')).trades[0]);
  assert.strictEqual((await alice('GET', '/friends/summary')).trades, 1);
  assert.strictEqual((await alice('POST', '/friends/trades/seen', { up_to: asked.changed_at })).trades, 0);
  await alice('POST', `/friends/trades/${asked.id}/answer`, { yes: true, note: 'You may' });
  await bob('POST', `/friends/people/${alices}/call`);
  const agreed = await until('and her answer reaches him', async () => (await bob('GET', '/friends/trades')).trades.find(t => t.state === 'accepted'));
  assert.strictEqual(agreed.answer, 'You may');
  await bob('POST', `/friends/trades/${agreed.id}/complete`, { move: true });
  assert.ok((await bob('GET', '/collection')).some(c => c.name === 'alice\'s card'));
  await bob('POST', '/friends/draft/post');   // the card he got is news of its own
  await bob('DELETE', '/friends/trades');
  assert.deepStrictEqual((await bob('GET', '/friends/trades')).trades, []);

  // --- The phone, and posts between two who cannot call each other ---------------------
  await alice('PUT', '/friends/profile', { carries: true });
  await pia('POST', '/friends/people', { code: (await alice('POST', '/friends/invites')).code });
  await until('Pia and Alice are friends', () => isFriend(pia, 'Alice'));
  await pia('POST', '/friends/people', { code: (await bob('POST', '/friends/invites')).code });
  await addAndPost(pia, 'e2e-pia');
  await addAndPost(bob, 'e2e-bob');
  const visit = async () => {
    await pia('POST', `/friends/people/${(await friendOf(pia, 'Alice')).id}/call`);
    await bob('POST', `/friends/people/${(await friendOf(bob, 'Alice')).id}/call`);
    return (await isFriend(pia, 'Bob')) && (await feedOf(pia)).includes('Bob: bob\'s card') && (await feedOf(bob)).includes('Pia: pia\'s card');
  };
  await until('Pia and Bob read each other through Alice', visit);

  // --- Reports go to the admins ---------------------------------------------------------
  const [fromPia] = (await bob('GET', '/friends/feed')).posts.filter(p => p.name === 'Pia');
  await bob('POST', `/friends/posts/${fromPia.id}/report`, { reason: 'just testing' });
  await bob('GET', '/friends/reports', undefined, 403);
  await bob('DELETE', '/friends/reports/1/post', undefined, 403);
  const [report] = await over(() => serverB, made.admin)('GET', '/friends/reports');
  assert.deepStrictEqual([report.reason, report.friend_name, report.username], ['just testing', 'Pia', 'bob']);

  // --- The members' switch ---------------------------------------------------------------
  const boss = over(() => serverB, made.admin);
  assert.deepStrictEqual(await bob('GET', '/friends/directory'), []);
  await bob('PUT', '/settings', { friends_members: true }, 403);
  await boss('PUT', '/settings', { friends_members: 'yes' }, 400);
  assert.strictEqual((await boss('PUT', '/settings', { friends_members: true })).friends_members, true);
  assert.deepStrictEqual((await bob('GET', '/friends/directory')).map(p => p.name), ['admin', 'alice']);
  await boss('POST', '/admin/users', { username: 'newcomer', password: 'long enough', role: 'member' }, 201);
  assert.deepStrictEqual((await bob('GET', '/friends/directory')).map(p => p.name), ['admin', 'alice', 'newcomer']);
  assert.strictEqual((await boss('GET', '/friends')).profile.by_server, true);
  assert.strictEqual((await boss('PUT', '/friends/profile', { enabled: true, terms: true })).profile.by_server, false, 'noted');
  await boss('PUT', '/friends/profile', { enabled: false });

  // --- Restarts: everything is still there; and the operator's switches -------------------
  await serverB.stop();
  serverB = await harness.startServer(made.b, { env: { ...near, FRIENDS: 'off', FRIENDS_PORT: String(await freePort()) } });
  assert.deepStrictEqual(await bob('GET', '/friends'), { mode: 'off', profile: null });
  assert.strictEqual((await bob('GET', '/friends/feed', undefined, 403)).code, 'friends_off_here');
  assert.deepStrictEqual(await bob('GET', '/friends/summary'), { mode: 'off', on: false });
  assert.strictEqual((await serverB.request('GET', '/api/friend-exchange')).status, 404);
  await serverB.stop();
  serverB = await harness.startServer(made.b, { env: { ...near, FRIENDS_ALLOW_PRIVATE: undefined } });
  assert.ok((await feedOf(bob)).includes('Alice: alice\'s card'));
  assert.deepStrictEqual((await bob('GET', '/friends/directory')).map(p => p.name), ['alice', 'newcomer'], 'who turned it off stays off');
  await bob('POST', `/friends/people/${(await friendOf(bob, 'Alice')).id}/call`);
  const refused = await until('an address on this machine is refused', async () => { const found = await friendOf(bob, 'Alice'); return found.problem && found; });
  assert.strictEqual(refused.problem, 'private');

  // --- Bob deletes his account: his posts leave Alice's server, which is told ---------------
  await serverB.stop();
  serverB = await harness.startServer(made.b, { env: { ...near } });
  assert.ok((await feedOf(alice)).some(line => line.startsWith('Bob')), 'something of his to take away');
  await bob('DELETE', '/account', { password: 'not it' }, 400);
  await bob('DELETE', '/account', { password: 'the password of bob' });
  assert.strictEqual((await serverB.request('GET', '/api/friends', { as: made.bob })).status, 401, 'signed out for good');
  await until('Alice has nothing of Bob\'s', async () => !(await feedOf(alice)).some(line => line.startsWith('Bob')) && !(await friendOf(alice, 'Bob')));

  console.log('friends e2e passed');
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const stop of stops.reverse()) { try { await stop(); } catch (error) { console.warn(error.message); } }
  process.exit(process.exitCode || 0);
});
