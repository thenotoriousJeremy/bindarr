// Friends in an account's full backup: they come along to another server, nothing old is
// posted again after a restore, and a file cannot make anybody somebody else.
const assert = require('assert');
const express = require('express');
const http = require('http');
const net = require('./friendsNet');
const { server, user, card, add, turnOn, reads, call } = net;

let alpha;
let beta;
let gamma;
let people = 0;
const listening = [];

const person = async (it, name) => {
  const id = await user(it, `${name}${++people}`);
  await turnOn(it, id, `${name}${people}`);
  return { it, id, name: `${name}${people}` };
};
const linkOf = (who, friend) => who.it.db.get(`SELECT * FROM friend_links WHERE user_id = ? AND name = ?`, [who.id, friend.name]);
const post = async (who, name, options) => {
  await add(who.it, who.id, await card(who.it, name), options);
  await who.it.composer.compose(who.id, { finish: true });
};
const feed = async (who, options) => (await reads(who.it, who.id, options)).sort();
const profileOf = (who) => who.it.profile.profileOf(who.id);
async function connect(a, b) {
  const { code } = await a.it.people.invite(a.id);
  const link = await b.it.people.useCode(b.id, code);
  await b.it.exchange.call(await profileOf(b), link);
}
async function befriend(a, b) {   // on one server
  await a.it.people.ask(a.id, b.id);
  await b.it.people.ask(b.id, a.id);
}

// The real routes, with whoever the header names signed in.
async function listen(it) {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use((req, res, next) => { req.user = { id: Number(req.headers['x-user']), role: 'admin', via_api_key: !!req.headers['x-key'] }; next(); });
  app.use('/api', it.backup);
  const web = http.createServer(app);
  await new Promise(resolve => web.listen(0, '127.0.0.1', resolve));
  listening.push(web);
  it.base = `http://127.0.0.1:${web.address().port}/api`;
}
const save = async (who, headers = {}) => (await fetch(`${who.it.base}/backup`, { headers: { 'x-user': String(who.id), ...headers } })).json();
async function restore(who, backup) {
  const response = await fetch(`${who.it.base}/backup/restore`, {
    method: 'POST', headers: { 'x-user': String(who.id), 'Content-Type': 'application/json' }, body: JSON.stringify({ backup }),
  });
  const body = await response.json();
  assert.strictEqual(response.status, 200, JSON.stringify(body));
  return body;
}

// Friends on, a full history restored under new row ids: none of it is news.
async function testARestoreIsNotPosted() {
  const [ann, dan] = [await person(alpha, 'ann'), await person(alpha, 'dan')];
  await befriend(ann, dan);
  await post(ann, 'Shock');
  await post(ann, 'Bolt');
  const file = await save(ann);
  await add(alpha, ann.id, await card(alpha, 'Unposted'));
  await alpha.composer.compose(ann.id);
  const before = await feed(dan);
  assert.strictEqual(before.length, 2);

  const counts = await restore(ann, file);
  assert.deepStrictEqual([counts.cards, counts.friends], [2, undefined], 'friends as they are now are kept');
  assert.ok((await alpha.db.get(`SELECT COUNT(*) AS n FROM collection_events WHERE user_id = ?`, [ann.id])).n >= 2, 'the history came back');
  await alpha.composer.compose(ann.id, { finish: true });
  assert.deepStrictEqual(await feed(dan), before);
  assert.deepStrictEqual(await alpha.composer.waiting(ann.id), []);
  // And the feed goes on from there.
  await post(ann, 'After');
  assert.strictEqual((await feed(dan)).length, 3);

  // A file from before Friends existed changes nothing about them either.
  delete file.data.friends;
  await restore(ann, file);
  await alpha.composer.compose(ann.id, { finish: true });
  assert.strictEqual((await feed(dan)).length, 3);
  assert.strictEqual((await linkOf(ann, dan)).status, 'friends');
}

async function testMovingToAnotherServer() {
  const [ann, dan, ben] = [await person(alpha, 'ann'), await person(alpha, 'dan'), await person(beta, 'ben')];
  await befriend(ann, dan);
  await connect(ann, ben);
  await alpha.people.edit(ann.id, (await linkOf(ann, ben)).id, { nickname: 'Benny' });
  await alpha.pictures.set(ann.id, net.jpeg('ann'));
  await alpha.profile.save(ann.id, { follow_offered: 1, ask_over: 50, games: JSON.stringify(['mtg']) });
  const earlier = { at: Date.now() - 60 * 60 * 1000 };
  await post(ann, 'Shock', earlier);
  await post(dan, 'Elf', earlier);
  await post(ben, 'Bolt', earlier);
  await call(beta, ben.id, ann.name);
  await beta.feed.react(ben.id, (await beta.feed.page(ben.id)).posts.find(p => p.name === ann.name).id, 'fire');
  await beta.db.run(`UPDATE friend_reactions SET at = ? WHERE user_id = ?`, [earlier.at, ben.id]);

  const moved = { it: gamma, id: await user(gamma, 'moved'), name: ann.name };
  const file = await save(ann);
  assert.ok(!JSON.stringify(file.data.friends).includes('Bolt'), 'what friends posted is theirs, and stays out');
  const counts = await restore(moved, file);
  assert.strictEqual(counts.friends, 2);

  // It came turned off: nobody is called, and the account on the old server is still hers.
  let there = await profileOf(moved);
  assert.deepStrictEqual([there.enabled, there.ask_over, there.games, there.follow_offered], [0, 50, '["mtg"]', 1]);
  assert.strictEqual(await gamma.pictures.imageOf(there.picture), net.jpeg('ann'));
  await post(ann, 'Still from the old one');
  await call(beta, ben.id, ann.name);
  assert.strictEqual((await feed(ben)).length, 3);
  await call(alpha, ann.id, ben.name);

  // Turned on, it is.
  await gamma.profile.turnOn(moved.id, ann.name);

  await gamma.profile.agree(moved.id);
  await post(moved, 'From the new one');
  for (const friend of [ben, dan]) {
    await call(gamma, moved.id, friend.name);
    await call(gamma, moved.id, friend.name);
  }
  assert.deepStrictEqual(await feed(ben), [`${ann.name} added 1: From the new one`, `${ann.name} added 1: Shock`, 'me added 1: Bolt'],
    'exactly what the account now has, once');
  assert.deepStrictEqual(await feed(dan), [`${ann.name} added 1: From the new one`, `${ann.name} added 1: Shock`, 'me added 1: Elf'],
    'a friend she left behind on the old server follows her too');
  assert.deepStrictEqual(await feed(moved), ['Benny added 1: Bolt', `${dan.name} added 1: Elf`, 'me added 1: From the new one', 'me added 1: Shock']);
  assert.strictEqual((await linkOf(ben, ann)).address, 'http://gamma.example.com');
  // Everything was read again, and is not news again.
  const { unread, reactions } = await gamma.feed.summary(moved.id);
  assert.deepStrictEqual([unread, reactions], [0, 0]);
  assert.deepStrictEqual((await gamma.feed.page(moved.id)).posts.filter(p => p.mine).map(p => p.reactions), [[], [{ name: 'Benny', reaction: 'fire' }]],
    'his reaction came again as well');
  assert.strictEqual((await alpha.feed.summary(dan.id)).unread, 1, 'only what she posted since');

  // The copy she left behind is told, not believed.
  await post(ann, 'Into the void');
  await call(alpha, ann.id, ben.name);
  assert.ok(!(await feed(ben)).some(line => line.includes('void')));
  assert.strictEqual((await linkOf(ben, ann)).address, 'http://gamma.example.com');
  const shown = (await alpha.people.listFor(ann.id)).find(friend => friend.own_name === ben.name);
  assert.strictEqual(shown.problem, 'elsewhere');

  // Unless she says that this is the one.
  await alpha.profile.takeOver(ann.id);
  await call(alpha, ann.id, ben.name);
  await call(alpha, ann.id, ben.name);
  assert.ok((await feed(ben)).some(line => line.includes('void')));
  assert.ok(!(await feed(ben)).some(line => line.includes('new one')));
  assert.strictEqual((await alpha.people.listFor(ann.id)).find(friend => friend.own_name === ben.name).problem, null);
  await call(gamma, moved.id, ben.name);
  assert.strictEqual((await gamma.people.listFor(moved.id)).find(friend => friend.own_name === ben.name).problem, 'elsewhere');
}

// Trades, what friends may look at, and a shared container come along too.
async function testTradesAndSharedContainersMove() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  const [bolt, shock] = [await card(alpha, 'Bolt'), await card(alpha, 'Shock')];
  for (const row of [bolt, shock]) await card(gamma, row.name, { ...row });
  const { lastID: box } = await alpha.db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Pages', 'Binder', ?)`, [ann.id]);
  const { lastID: page } = await alpha.db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)`, [box]);
  await add(alpha, ann.id, bolt, { location_id: box, compartment_id: page, position: 1000 });
  await alpha.profile.save(ann.id, { opens: JSON.stringify(['trade', 'wishlist']) });
  await alpha.share(ann.id, box, 'Look at this');
  const named = (row) => ({ id: row.id, name: row.name, game: row.game, condition: 'Near Mint' });
  const to = (await linkOf(ann, ben)).id;
  await alpha.trading.offer(ann.id, to, { give: [named(bolt)], want: [], note: 'First' });
  await alpha.trading.offer(ann.id, to, { give: [], want: [named(shock)], note: 'Second' });
  await call(alpha, ann.id, ben.name);
  assert.strictEqual((await beta.trading.list(ben.id)).trades.length, 2);
  const longAgo = Date.now() - 400 * 24 * 60 * 60 * 1000;   // however old
  await alpha.db.run(`UPDATE friend_trades SET at = ?, changed_at = ? WHERE user_id = ? AND note = 'First'`, [longAgo, longAgo, ann.id]);

  const moved = { it: gamma, id: await user(gamma, 'moved-too'), name: ann.name };
  await restore(moved, await save(ann));
  assert.deepStrictEqual((await gamma.trading.list(moved.id)).trades.map(t => [t.name, t.mine, t.state, t.note]).sort(), [
    [ben.name, true, 'open', 'First'], [ben.name, true, 'open', 'Second'],
  ]);
  assert.strictEqual((await profileOf(moved)).opens, '["trade","wishlist"]');
  await gamma.profile.turnOn(moved.id, ann.name);

  await gamma.profile.agree(moved.id);
  const [shown] = (await gamma.feed.page(moved.id)).posts;
  assert.deepStrictEqual([shown.kind, shown.box.name, shown.box.id, shown.note], ['shared', 'Pages', undefined, 'Look at this'], 'its old number leads nowhere');

  // The friend answers, and the answer finds the account where it is now.
  for (let i = 0; i < 2; i++) await call(gamma, moved.id, ben.name);
  const bens = (await beta.trading.list(ben.id)).trades;
  assert.strictEqual(bens.length, 2, 'not there twice');
  await beta.trading.answer(ben.id, bens.find(t => t.note === 'First').id, true, 'Yes');
  await call(beta, ben.id, ann.name);
  assert.deepStrictEqual((await gamma.trading.list(moved.id)).trades.map(t => [t.note, t.state, t.answer]).sort(), [['First', 'accepted', 'Yes'], ['Second', 'open', null]]);
}

// Deleted, and put back on the same server from a backup: the two find each other here.
async function testBackOnTheSameServer() {
  const [ann, dan] = [await person(alpha, 'ann'), await person(alpha, 'dan')];
  await befriend(ann, dan);
  await post(ann, 'Shock');
  await post(dan, 'Elf');
  const file = await save(ann);
  await alpha.db.run(`DELETE FROM users WHERE id = ?`, [ann.id]);
  assert.deepStrictEqual(await feed(dan), ['me added 1: Elf']);
  const again = { it: alpha, id: await user(alpha, 'ann-again'), name: ann.name };
  assert.strictEqual((await restore(again, file)).friends, 1);
  await alpha.profile.turnOn(again.id, ann.name);

  await alpha.profile.agree(again.id);
  assert.deepStrictEqual(await feed(dan), [`${ann.name} added 1: Shock`, 'me added 1: Elf']);
  assert.deepStrictEqual(await feed(again), [`${dan.name} added 1: Elf`, 'me added 1: Shock']);
  assert.ok((await alpha.people.listFor(dan.id)).every(friend => friend.here));
  await post(again, 'New');
  assert.strictEqual((await feed(dan)).length, 3, 'in the database again, with no call');
}

async function testWhatAFileCannotDo() {
  const [ann, ben, eve] = [await person(alpha, 'ann'), await person(beta, 'ben'), await person(gamma, 'eve')];
  await connect(ann, ben);
  await post(ann, 'Shock');
  const file = await save(ann);
  const fresh = async () => { const id = await user(gamma, `fresh${++people}`); return { it: gamma, id, name: 'fresh' }; };

  // Somebody else's public key with one's own secret.
  const forged = structuredClone(file);
  forged.data.friends.profile.public_key = (await beta.profile.profileOf(ben.id)).public_key;
  let who = await fresh();
  assert.strictEqual((await restore(who, forged)).friends, undefined);
  assert.strictEqual(await profileOf(who), undefined);

  // An account with friends of its own keeps them, and says so.
  const dora = await person(gamma, 'dora');
  await befriend(eve, dora);
  const kept = await profileOf(eve);
  assert.strictEqual((await restore(eve, file)).friends_kept, true);
  assert.strictEqual((await profileOf(eve)).public_key, kept.public_key);
  assert.strictEqual((await linkOf(eve, dora)).status, 'friends');

  // On only because everybody's is: the file's friends come, whoever added it meanwhile, and
  // without any in the file it stays on.
  const given = { it: gamma, id: await user(gamma, 'given'), name: 'given' };
  await gamma.profile.turnOn(given.id, 'given', { byServer: true });
  const alone = structuredClone(file);
  const lone = gamma.keys.newKeys();
  Object.assign(alone.data.friends.profile, { public_key: lone.publicKey, secret_key: lone.secretKey });
  alone.data.friends.links = [];
  await restore(given, alone);
  let now = await profileOf(given);
  assert.deepStrictEqual([now.public_key, now.enabled, now.by_server], [lone.publicKey, 1, 1]);
  await gamma.people.ask(dora.id, given.id);
  assert.strictEqual((await restore(given, file)).friends, 1);
  now = await profileOf(given);
  assert.deepStrictEqual([now.enabled, now.by_server], [0, 0], 'its owner says from where it goes on');
  assert.strictEqual(await linkOf(dora, given), undefined);
  await gamma.db.run(`DELETE FROM users WHERE id = ?`, [given.id]);

  // Turned on but never used: the file's friends are the better ones.
  const unused = await person(gamma, 'unused');
  assert.strictEqual((await restore(unused, file)).friends, 1);
  assert.strictEqual((await profileOf(unused)).public_key, file.data.friends.profile.public_key);
  // One account for one key: a second one here stays without.
  who = await fresh();
  assert.strictEqual((await restore(who, file)).friends, undefined);
  assert.strictEqual(await profileOf(who), undefined);
  await gamma.db.run(`DELETE FROM users WHERE id = ?`, [unused.id]);

  // Nonsense in every field is cleaned like anything a friend sends.
  const odd = structuredClone(file);
  Object.assign(odd.data.friends.profile, { name: 'A\u202eB', games: ['mtg', 'chess'], ask_over: 'lots', ask_currency: '$', carries: 'yes', log_id: '<x>', enabled: 1 });
  odd.data.friends.links.push({ public_key: 'x' }, null, { public_key: gamma.keys.newKeys().publicKey, status: 'admin' },
    { public_key: gamma.keys.newKeys().publicKey, status: 'friends', name: '', address: 'javascript:alert(1)', created_at: 'soon', local_user_id: 1 });
  odd.data.friends.posts.push({ id: 'dddddddddddddddd', at: Date.now(), cards: [{ id: 'z', name: 'Odd', image: 'https://evil.example.com/x.png' }] }, { id: 'short' }, 'x');
  who = await fresh();
  assert.strictEqual((await restore(who, odd)).friends, 2);
  const profile = await profileOf(who);
  assert.deepStrictEqual([profile.enabled, profile.name, profile.games, profile.ask_over, profile.ask_currency, profile.carries], [0, 'A B', '["mtg"]', 0, 'USD', 1]);
  const stranger = await gamma.db.get(`SELECT * FROM friend_links WHERE user_id = ? AND name = '?'`, [who.id]);
  assert.deepStrictEqual([stranger.address, stranger.local_user_id], [null, null]);
  assert.ok(!JSON.stringify(await gamma.db.all(`SELECT head, cards FROM friend_posts WHERE user_id = ?`, [who.id])).includes('evil'));
}

async function testAnApiKeyIsNotGivenTheKey() {
  const ann = await person(alpha, 'ann');
  const { secret_key: secret } = await profileOf(ann);
  assert.ok(JSON.stringify(await save(ann)).includes(secret), 'its owner is');
  const file = await save(ann, { 'x-key': '1' });
  assert.strictEqual(file.data.friends, null);
  assert.ok(!JSON.stringify(file).includes(secret));
}

(async () => {
  alpha = await server('alpha');
  beta = await server('beta');
  gamma = await server('gamma');
  for (const it of [alpha, beta, gamma]) await listen(it);
  await net.run('friendsbackup', [
    testARestoreIsNotPosted, testMovingToAnotherServer, testTradesAndSharedContainersMove, testBackOnTheSameServer, testWhatAFileCannotDo, testAnApiKeyIsNotGivenTheKey,
    async function closed() { for (const web of listening) { web.closeAllConnections(); await new Promise(resolve => web.close(resolve)); } },
  ]);
  for (const web of listening) { web.closeAllConnections(); web.close(); }
})();
