// The friends feed between two servers: a friend code makes two friends, one call brings
// both up to date, and whatever is lost, repeated, forged or out of date on the way
// changes nothing it should not. And how often anybody is called at all.
const assert = require('assert');
const { mock } = require('node:test');
const net = require('./friendsNet');
const { server, user, card, add, turnOn, reads, call } = net;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let alpha;   // reachable
let beta;    // reachable too
let phone;   // has no address: it can call, and nobody can call it
let people = 0;

const person = async (it, name) => {
  const id = await user(it, `${name}${++people}`);
  await turnOn(it, id, `${name}${people}`);
  return { it, id, name: `${name}${people}` };
};
// `b` uses a code `a` made, and calls.
async function connect(a, b) {
  const { code } = await a.it.people.invite(a.id);
  const link = await b.it.people.useCode(b.id, code);
  await b.it.exchange.call(await b.it.profile.profileOf(b.id), link);
}
const linkOf = (who, friend) => who.it.db.get(`SELECT * FROM friend_links WHERE user_id = ? AND name = ?`, [who.id, friend.name]);
const post = async (who, name, extra) => {
  const [id] = await add(who.it, who.id, await card(who.it, name, extra));
  await who.it.composer.compose(who.id, { finish: true });
  return id;
};
const feed = (who, options) => reads(who.it, who.id, options);
const problem = (promise) => promise.then(() => null, error => error.problem || error);
const writes = async (it) => (await it.db.get(`SELECT total_changes() AS n`)).n;

async function testACodeMakesTwoFriends() {
  const [ann, ben, cat] = [await person(alpha, 'ann'), await person(beta, 'ben'), await person(beta, 'cat')];
  const { code, address } = await alpha.people.invite(ann.id);
  assert.strictEqual(address, 'http://alpha.example.com');
  await assert.rejects(alpha.people.useCode(ann.id, code), /your own code/);
  await assert.rejects(beta.people.useCode(ben.id, 'hello'), /not a friend code/);
  await assert.rejects(beta.people.useCode(ben.id, code.slice(0, -4)), /missing a piece/);
  await assert.rejects(beta.people.useCode(ben.id, code, Date.now() + 8 * DAY), /expired/);

  const link = await beta.people.useCode(ben.id, `Hi! Add me: ${code}.`);
  assert.strictEqual(link.status, 'asked');
  assert.strictEqual(link.name, ann.name, 'known by name before the first call');
  await beta.exchange.call(await beta.profile.profileOf(ben.id), link);
  assert.strictEqual((await linkOf(ben, ann)).status, 'friends');
  assert.strictEqual((await linkOf(ann, ben)).status, 'friends', 'handing out the code was her yes');
  assert.strictEqual((await linkOf(ben, ann)).secret, null);

  // Once only, and only by the person it lets in.
  const second = await beta.people.useCode(cat.id, code);
  assert.strictEqual(await problem(beta.exchange.call(await beta.profile.profileOf(cat.id), second)), 'unknown');
  assert.strictEqual(await linkOf(ann, cat), undefined);
}

// Two people who both have it, at the same moment.
async function testACodeLetsInOnePersonEvenAtOnce() {
  const [ann, ben, cat] = [await person(alpha, 'ann'), await person(beta, 'ben'), await person(beta, 'cat')];
  const { code } = await alpha.people.invite(ann.id);
  const letters = [];
  for (const who of [ben, cat]) {
    const link = await beta.people.useCode(who.id, code);
    const profile = await beta.profile.profileOf(who.id);
    letters.push(beta.envelope.seal(profile, link, await beta.messages.build(profile, link)));
  }
  const answers = await Promise.all(letters.map(letter => alpha.friends.answerCall(letter)));
  assert.strictEqual(answers.filter(Boolean).length, 1);
  assert.strictEqual((await alpha.people.listFor(ann.id)).length, 1);
}

// A phone encodes without Buffer, and has to write what a server reads.
async function testKeys() {
  const { encode, decode, encodeSlowly, decodeSlowly, newKeys, sharedKey, seal, open } = alpha.keys;
  for (let n = 0; n < 70; n++) {
    const bytes = new Uint8Array(require('crypto').randomBytes(n));
    assert.strictEqual(encodeSlowly(bytes), encode(bytes));
    assert.deepStrictEqual(decodeSlowly(encode(bytes)), bytes);
    assert.deepStrictEqual(decode(encode(bytes), n), bytes);
  }
  for (const bad of ['a', 'ab=', 'a b c', 'é', null, 5]) assert.strictEqual(decode(bad), null, String(bad));
  const [one, two] = [newKeys(), newKeys()];
  const { n, c } = seal(sharedKey(one, two.publicKey), { hello: 'Zoë 🐉' });
  assert.deepStrictEqual(open(sharedKey(two, one.publicKey), n, c), { hello: 'Zoë 🐉' });
  assert.strictEqual(open(sharedKey(newKeys(), one.publicKey), n, c), null);
  // A key that would make the shared one zero, whoever the other side is: anybody could
  // then write as that "friend".
  assert.strictEqual(sharedKey(one, encode(new Uint8Array(32))), null);
  assert.strictEqual(sharedKey(one, encode(Uint8Array.from({ length: 32 }, (_, i) => (i ? 0 : 1)))), null);
}

async function testCodesSurviveTheirTravels() {
  const { encodeCode, parseCode } = require('../src/friends/codes');
  const pair = alpha.keys.newKeys();
  const make = (name) => encodeCode({ publicKey: pair.publicKey, secret: alpha.keys.randomId(16), expiresAt: Date.now() + DAY, name, address: 'https://x.example.com/bindarr' });
  let dash = make('Zoë 🐉');
  while (!dash.endsWith('-')) dash = make('Zoë 🐉');   // one in 64 does
  for (const text of [dash, `${dash}-`, `(${dash})`, `${dash}.`, `Try ${dash}...`, `https://x.example.com/friend#${dash}`, `>\n${dash}\n`]) {
    const read = parseCode(text);
    assert.deepStrictEqual([read.ok, read.name, read.address], [true, 'Zoë 🐉', 'https://x.example.com/bindarr'], text);
  }
  assert.strictEqual(parseCode(dash.slice(0, -1)).reason, 'damaged');
  assert.strictEqual(parseCode(dash.replace(/.\.([\w-]+)$/, 'A.$1')).reason, 'damaged');
}

async function testOneCallBringsBothUpToDate() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  await post(ann, 'Shock');
  await post(ben, 'Bolt');
  net.traffic.length = 0;
  await call(beta, ben.id, ann.name);
  assert.strictEqual(net.traffic.length, 1, 'one request');
  assert.deepStrictEqual((await feed(ben)).sort(), [`${ann.name} added 1: Shock`, 'me added 1: Bolt']);
  assert.deepStrictEqual((await feed(ann)).sort(), [`${ben.name} added 1: Bolt`, 'me added 1: Shock']);
  assert.strictEqual((await alpha.feed.summary(ann.id)).unread, 1);

  // What it costs when there is nothing new, which is nearly always: one small request,
  // and not one row written on either side. (The next call still says "I have read that".)
  await call(beta, ben.id, ann.name);
  const before = [await writes(alpha), await writes(beta)];
  net.traffic.length = 0;
  await call(beta, ben.id, ann.name);
  await call(alpha, ann.id, ben.name);
  assert.deepStrictEqual([await writes(alpha), await writes(beta)], before);
  assert.strictEqual(net.traffic.length, 2);
  assert.ok(net.traffic.every(request => request.bytes < 1000), `an idle call is under a kilobyte, not ${net.traffic[0].bytes}`);
}

async function testOneReachableSideIsEnough() {
  const [ann, pia] = [await person(alpha, 'ann'), await person(phone, 'pia')];
  await connect(ann, pia);
  assert.strictEqual((await linkOf(ann, pia)).address, null);
  await post(ann, 'Shock');
  await post(pia, 'Bolt');
  await call(phone, pia.id, ann.name);
  assert.strictEqual((await feed(ann)).length, 2);
  assert.strictEqual((await feed(pia)).length, 2);
}

// A phone that was off for days sends what it has when it is next opened. That is news, so
// it goes on top, dated when it was posted.
// Sent once, with the first message to a friend who lacks it, and taken away the same way.
async function testAPictureIsSentOnce() {
  const { jpeg } = net;
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await alpha.pictures.set(ann.id, jpeg('one'));
  await connect(ann, ben);
  const seen = async (who, friend) => beta.pictures.imageOf((await who.it.people.listFor(who.id)).find(f => f.name === friend.name).picture);
  assert.strictEqual(await seen(ben, ann), jpeg('one'), 'with her first answer');
  await call(beta, ben.id, ann.name);
  const quiet = [await writes(alpha), await writes(beta)];
  const before = net.traffic.length;
  await call(beta, ben.id, ann.name);
  assert.deepStrictEqual([await writes(alpha), await writes(beta)], quiet, 'nothing more to write');
  assert.ok(net.traffic.slice(before).every(t => t.back < 1200), 'or to send');

  await alpha.pictures.set(ann.id, jpeg('two'));
  await call(beta, ben.id, ann.name);
  assert.strictEqual(await seen(ben, ann), jpeg('two'));
  await post(ann, 'Pictured');
  await call(beta, ben.id, ann.name);
  const [shown] = (await beta.feed.page(ben.id)).posts;
  assert.strictEqual(await beta.pictures.imageOf(shown.picture), jpeg('two'), 'on her posts too');
  await alpha.pictures.set(ann.id, null);
  await call(beta, ben.id, ann.name);
  assert.strictEqual((await beta.people.listFor(ben.id))[0].picture, null);
  await beta.feed.purge();
  assert.strictEqual(await beta.pictures.imageOf(shown.picture), null, 'and kept nowhere');

  // One that is not what it says it is, or no picture at all, changes nothing.
  const link = await linkOf(ben, ann);
  const id = alpha.keys.hash(jpeg('three'));
  assert.strictEqual(beta.pictures.said({ pic: id, picture: jpeg('four') }, link), undefined);
  assert.strictEqual(beta.pictures.said({ pic: id }, link), undefined);
  assert.deepStrictEqual(beta.pictures.said({ pic: id, picture: jpeg('three') }, link), { id, image: jpeg('three') });
  // A size said twice: a decoder steps over the mark without a length and reads the second.
  const small = Buffer.from(jpeg('x').split(',')[1], 'base64');
  const huge = Buffer.from(small);
  const sof = [...huge].findIndex((b, i) => b === 0xff && huge[i + 1] >= 0xc0 && huge[i + 1] <= 0xc2);
  huge.writeUInt16BE(30000, sof + 5);
  const dressed = (mark) => `data:image/jpeg;base64,${Buffer.concat([small.subarray(0, 2), Buffer.from(mark), Buffer.from([0, 4, 0, 0]), huge.subarray(2)]).toString('base64')}`;
  assert.ok(sof > 0 && beta.pictures.clean(`data:image/jpeg;base64,${small.toString('base64')}`));
  for (const mark of [[0xff, 0x01], [0xff, 0xd0], [0xff, 0xd9], [0xff, 0xda], [0xff, 0x02]]) assert.strictEqual(beta.pictures.clean(dressed(mark)), null, `mark ${mark[1]}`);
  for (const bad of [null, 7, '', 'https://x.example/a.jpg', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,PHN2Zz4=', jpeg('x', 40000), jpeg('x', 0), jpeg('x'.repeat(40000)), `${jpeg('x')}"`]) {
    assert.strictEqual(beta.pictures.clean(bad), null, String(bad).slice(0, 40));
  }
}

async function testWhatComesLateIsOnTop() {
  const [ann, ben, pia] = [await person(alpha, 'ann'), await person(beta, 'ben'), await person(phone, 'pia')];
  await connect(ann, ben);
  await connect(ann, pia);
  await alpha.db.run(`UPDATE friend_links SET news_from = ? WHERE user_id = ?`, [Date.now() - 9 * DAY, ann.id]);
  await add(phone, pia.id, await card(phone, 'Monday'), { at: Date.now() - 4 * DAY });
  await phone.composer.compose(pia.id, { finish: true });
  await post(ben, 'Friday');
  await call(beta, ben.id, ann.name);
  await call(phone, pia.id, ann.name);
  assert.deepStrictEqual(await feed(ann), [`${pia.name} added 1: Monday`, `${ben.name} added 1: Friday`]);
  const [late] = (await alpha.feed.page(ann.id)).posts;
  assert.ok(late.unread && Math.abs(Date.now() - 4 * DAY - late.at) < HOUR);
}

async function testChangesFollow() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  const id = await post(ann, 'Shock');
  await call(beta, ben.id, ann.name);
  const [{ id: theirs }] = (await beta.feed.page(ben.id)).posts;

  // A reaction to it, changed, and taken back.
  await beta.feed.react(ben.id, theirs, 'fire');
  await beta.feed.react(ben.id, theirs, 'heart');
  await call(beta, ben.id, ann.name);
  const news = async () => (await alpha.feed.summary(ann.id)).reactions;
  const { posts: [reactedTo], reacted, newest_reaction: newest } = await alpha.feed.page(ann.id);
  assert.deepStrictEqual(reactedTo.reactions, [{ name: ben.name, reaction: 'heart' }]);
  assert.deepStrictEqual([await news(), reacted.map(p => [p.id, p.reactions])], [1, [[reactedTo.id, reactedTo.reactions]]], 'which is news');
  await beta.feed.react(ben.id, theirs, null);
  await call(alpha, ann.id, ben.name);
  assert.deepStrictEqual((await alpha.feed.page(ann.id)).posts[0].reactions, []);
  assert.strictEqual(await news(), 0);
  await beta.feed.react(ben.id, theirs, 'wow');
  await call(beta, ben.id, ann.name);
  assert.strictEqual(await news(), 1, 'nobody saw the first one');
  await alpha.feed.markSeen(ann.id, null, Date.now());
  await beta.feed.react(ben.id, theirs, 'clap');
  await call(beta, ben.id, ann.name);
  assert.ok(newest && await news() === 0, 'and once it was seen, changing it is not');

  // A correction arrives as one, already read; a deletion takes the post away.
  const elf = await card(alpha, 'Elf');
  await beta.feed.markSeen(ben.id, (await beta.feed.page(ben.id)).newest);
  await alpha.db.run(`UPDATE collection SET card_id = ? WHERE id = ?`, [elf.id, id]);
  await alpha.history.recordEvents(ann.id, [{ entry_id: id, card_id: elf.id, event: 'edited', changes: {} }]);
  await alpha.composer.compose(ann.id);
  await call(beta, ben.id, ann.name);
  assert.deepStrictEqual(await feed(ben), [`${ann.name} added 1: Elf`]);
  assert.strictEqual((await beta.feed.summary(ben.id)).unread, 0);
  await alpha.composer.remove(ann.id, (await alpha.feed.page(ann.id)).posts[0].id);
  await call(alpha, ann.id, ben.name);
  assert.deepStrictEqual(await feed(ben), []);
  assert.strictEqual((await beta.db.get(`SELECT COUNT(*) AS n FROM friend_posts WHERE user_id = ? AND link_id IS NOT NULL`, [ben.id])).n, 0);

  // A new name is known from the next message on.
  await alpha.profile.save(ann.id, { name: 'Renamed' });
  await call(beta, ben.id, ann.name);
  assert.strictEqual((await beta.people.listFor(ben.id))[0].name, 'Renamed');
}

// JSON can hold something that is neither a number nor a text, and that fails when it is
// asked to be one. Wherever a friend's software puts it, only that is passed over.
async function testAnOddValueIsPassedOverAnywhere() {
  const [ann, eve] = [await person(alpha, 'ann'), await person(beta, 'eve')];
  await connect(ann, eve);
  await post(ann, 'Shock');
  const mine = (await alpha.db.get(`SELECT post_id FROM friend_posts WHERE user_id = ? AND link_id IS NULL`, [ann.id])).post_id;
  const eves = await beta.profile.profileOf(eve.id);
  const link = await linkOf(eve, ann);
  const odd = { toString: 1, valueOf: 1 };
  const say = async (extra) => {
    const message = { ...(await beta.messages.build(eves, link)), since: 0, through: 1, ...extra };
    assert.ok(await alpha.friends.answerCall(beta.envelope.seal(eves, link, message)), JSON.stringify(extra).slice(0, 200));
  };
  const each = (thing, fields) => fields.map(field => ({ ...thing, [field]: odd }));

  for (const message of each({}, ['id', 're', 'at', 'name', 'address', 'carries', 'log', 'since', 'through', 'more', 'have', 'items', 'secret', 'mail'])) await say(message);
  for (const have of each({ log: eves.log_id, seq: 1 }, ['log', 'seq'])) await say({ have });
  for (const part of ['ask', 'can', 'put', 'kept', 'give', 'got']) {
    for (const list of [odd, [odd], [{ id: odd, sealed: odd }], [{ id: 'a'.repeat(22), sealed: odd }]]) await say({ mail: { [part]: list } });
  }

  const good = { id: 'card', name: 'Fine', game: 'mtg' };
  let n = 0;
  const posted = (extra) => ({ k: 'post', id: `post-number-${++n}`, at: Date.now(), kind: 'added', count: 1, distinct: 1, cards: [good], ...extra });
  const cards = each(good, ['id', 'name', 'game', 'printed', 'set', 'set_id', 'number', 'rarity', 'image', 'printing', 'language', 'grade', 'qty', 'anything']);
  await say({ items: [
    ...['k', 'id', 'at', 'kind', 'count', 'distinct', 'cards'].map(field => posted({ [field]: odd })),
    ...cards.map(card => posted({ cards: [good, card] })),
    posted({ cards: [{ ...good, game: ['mtg'] }] }),
    ...each({ k: 'react', id: mine, r: 'fire', at: Date.now() }, ['k', 'id', 'r']),
    { k: 'gone', id: odd }, odd, [odd],
  ] });
  const stored = (await alpha.db.all(`SELECT cards FROM friend_posts WHERE user_id = ? AND link_id IS NOT NULL`, [ann.id])).map(row => JSON.parse(row.cards));
  assert.strictEqual(stored.length, 3 + cards.length + 1, 'every post but those that name none, or not when, or no card');
  assert.ok(stored.flat().every(card => Object.values(card).every(value => typeof value === 'string')), 'and nothing odd is kept');
  assert.strictEqual((await alpha.feed.summary(ann.id)).reactions, 0);
}

// Everything a friend's server sends is somebody else's software talking.
async function testWhatArrivesIsChecked() {
  const [ann, eve] = [await person(alpha, 'ann'), await person(beta, 'eve')];
  await connect(ann, eve);
  const eves = await beta.profile.profileOf(eve.id);
  const link = await linkOf(eve, ann);
  const say = async (extra) => {
    const message = { ...(await beta.messages.build(eves, link)), since: 0, through: 5, ...extra };
    return alpha.friends.answerCall(beta.envelope.seal(eves, link, message));
  };
  const good = { k: 'post', id: 'aaaaaaaaaaaaaaaa', at: Date.now() + 400 * DAY, kind: 'nonsense', count: -5, distinct: 1e99, cards: [
    { id: 'x', name: 'Card\u202e\u0000 <b>one</b>', game: 'chess', image: 'https://evil.example.com/pixel.png', qty: '1e9', notes: 'n', price: 5, wanted: true },
    { id: 'y', name: 'Two', game: 'mtg', image: 'https://cards.scryfall.io/normal/2.jpg', set: { toString: 'x' }, number: ['1'] },
    null, 7, { name: 'no id' },
  ] };
  const flood = Array.from({ length: 600 }, (_, i) => ({ k: 'card-of-the-day', id: i }));
  assert.ok(await say({ name: 'E\u202eve\n', items: [good, { k: 'post', id: 'bbbbbbbbbbbbbbbb', at: 5, cards: [] }, { k: 'post' }, null, 'x', ...flood] }));
  const { posts } = await alpha.feed.page(ann.id);
  assert.strictEqual(posts.length, 1);
  assert.ok(posts[0].at <= Date.now(), 'a post cannot sit at the top from the future');
  assert.strictEqual(posts[0].name, 'E ve');
  const { cards, kind } = await alpha.feed.open(ann.id, posts[0].id);
  assert.strictEqual(kind, 'added');
  assert.deepStrictEqual(cards, [
    { id: 'x', name: 'Card <b>one</b>', qty: 9999 },
    { id: 'y', name: 'Two', game: 'mtg', image: 'https://cards.scryfall.io/normal/2.jpg' },
  ]);

  // Reactions only to a post of the reader's own, and only the ones there are.
  await post(ann, 'Shock');
  const mine = (await alpha.db.get(`SELECT post_id FROM friend_posts WHERE user_id = ? AND link_id IS NULL`, [ann.id])).post_id;
  await say({ since: 5, through: 6, items: [{ k: 'react', id: mine, r: '<img>' }, { k: 'react', id: 'aaaaaaaaaaaaaaaa', r: 'fire' }] });
  assert.strictEqual((await alpha.db.get(`SELECT COUNT(*) AS n FROM friend_reactions WHERE who = ?`, [eves.public_key])).n, 0);

  // One from before the two were friends, or that does not say when, is there but is not
  // news. Nor is any from somebody muted.
  const reaction = { k: 'react', id: mine, r: 'fire' };
  const arrives = async (through, item) => {
    await alpha.db.run(`DELETE FROM friend_reactions WHERE who = ?`, [eves.public_key]);
    await say({ since: through - 1, through, items: [item] });
    const stored = await alpha.db.get(`SELECT reaction, at FROM friend_reactions WHERE who = ?`, [eves.public_key]);
    assert.ok(stored.reaction === 'fire' && stored.at <= Date.now(), 'the time it goes by is the one it arrived');
    return (await alpha.feed.summary(ann.id)).reactions;
  };
  assert.strictEqual(await arrives(7, { ...reaction, at: Date.now() - DAY }), 0);
  assert.strictEqual(await arrives(8, reaction), 0);
  assert.strictEqual(await arrives(9, { ...reaction, at: { toString: 'x' } }), 0);
  assert.strictEqual(await arrives(10, { ...reaction, at: Date.now() + 400 * DAY }), 1);
  await alpha.people.edit(ann.id, (await linkOf(ann, eve)).id, { muted: true });
  assert.strictEqual(await arrives(11, { ...reaction, at: Date.now() }), 0);
  await alpha.people.edit(ann.id, (await linkOf(ann, eve)).id, { muted: false });

  // A gap is not read past, and no friend can take away what another one sent.
  const readTo = async () => (await alpha.db.get(`SELECT seq FROM friend_links WHERE user_id = ? AND public_key = ?`, [ann.id, eves.public_key])).seq;
  const seq = await readTo();
  await say({ since: 50, through: 60, items: [{ ...good, id: 'cccccccccccccccc' }] });
  assert.strictEqual(await readTo(), seq);
  const ben = await person(beta, 'ben');
  await connect(ann, ben);
  await post(ben, 'Bolt');
  await call(beta, ben.id, ann.name);
  const bens = (await beta.db.get(`SELECT post_id FROM friend_posts WHERE user_id = ? AND link_id IS NULL`, [ben.id])).post_id;
  await say({ since: seq, through: seq + 1, items: [{ k: 'gone', id: bens }, { ...good, id: bens }] });
  assert.ok((await feed(ann)).includes(`${ben.name} added 1: Bolt`));
}

async function testStrangersLearnNothing() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  const [anns, bens] = [await alpha.profile.profileOf(ann.id), await beta.profile.profileOf(ben.id)];
  const toAnn = await linkOf(ben, ann);
  const ask = (raw) => alpha.friends.answerCall(raw);
  for (const junk of [null, 'x', [], {}, { v: 1 }, { v: 1, from: 'a', to: 'b', n: 'c', c: 'd' }]) assert.strictEqual(await ask(junk), null);

  const stranger = { ...alpha.keys.newKeys() };
  const strange = { public_key: stranger.publicKey, secret_key: stranger.secretKey };
  const hello = { v: 1, id: 'x'.repeat(22), from: strange.public_key, to: anns.public_key, at: Date.now() };
  assert.strictEqual(await ask(alpha.envelope.seal(strange, { public_key: anns.public_key }, hello)), null, 'nobody she knows');
  assert.strictEqual(await ask(alpha.envelope.seal(strange, { public_key: strange.public_key }, hello)), null, 'nobody here');

  const message = await beta.messages.build(bens, toAnn);
  const sealed = beta.envelope.seal(bens, toAnn, message);
  assert.ok(await ask(sealed));
  assert.strictEqual(await ask({ ...sealed, from: strange.public_key }), null, 'somebody else\'s name on it');
  const flipped = sealed.c[9] === 'A' ? 'B' : 'A';
  assert.strictEqual(await ask({ ...sealed, c: sealed.c.slice(0, 9) + flipped + sealed.c.slice(10) }), null, 'one changed character');

  // Ann's own message, handed back to her as if it were Ben's: both seal with one key.
  const own = alpha.envelope.seal(anns, await linkOf(ann, ben), await alpha.messages.build(anns, await linkOf(ann, ben)));
  assert.strictEqual(await ask({ ...own, from: bens.public_key, to: anns.public_key }), null);

  // An old message, sent again by whoever recorded it, puts nothing back.
  await beta.profile.save(ben.id, { name: 'Benjamin' });
  await new Promise(resolve => setTimeout(resolve, 5));
  await call(beta, ben.id, ann.name);
  await ask(sealed);
  assert.strictEqual((await alpha.people.listFor(ann.id))[0].name, 'Benjamin');

  // Friends turned off: the same as not being here.
  await alpha.profile.turnOff(ann.id);
  assert.strictEqual(await problem(call(beta, ben.id, ann.name)), 'unknown');
}

async function testRemovingAndBlocking() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  const start = async () => { await connect(ann, ben); await call(beta, ben.id, ann.name); };
  await start();
  await post(ann, 'Shock');
  await call(beta, ben.id, ann.name);
  await beta.feed.react(ben.id, (await beta.feed.page(ben.id)).posts[0].id, 'fire');
  await call(beta, ben.id, ann.name);

  // Ann removes him while his server is away: gone from hers at once, and he is told later.
  beta.up = false;
  await alpha.people.remove(ann.id, (await linkOf(ann, ben)).id);
  assert.deepStrictEqual(await alpha.people.listFor(ann.id), []);
  assert.deepStrictEqual((await alpha.feed.page(ann.id)).posts[0].reactions, []);
  assert.strictEqual(await problem(call(alpha, ann.id, ben.name)), 'unreachable');
  beta.up = true;
  assert.deepStrictEqual(await call(alpha, ann.id, ben.name), { link: null, more: false });
  assert.deepStrictEqual([await feed(ben), await beta.people.listFor(ben.id)], [[], []], 'her posts are gone from his server');
  assert.strictEqual(await linkOf(ann, ben), undefined);

  // Or he calls first, and hears it then.
  await start();
  await alpha.people.remove(ann.id, (await linkOf(ann, ben)).id);
  await call(beta, ben.id, ann.name);
  assert.strictEqual(await linkOf(ben, ann), undefined);

  // Kept to this server since: blocking calls nobody. (He hears it when he calls.)
  await start();
  const calls = net.traffic.length;
  process.env.FRIENDS = 'local';
  try {
    await alpha.people.block(ann.id, (await linkOf(ann, ben)).id);
    await new Promise(resolve => setTimeout(resolve, 80));
  } finally { delete process.env.FRIENDS; }
  assert.strictEqual(net.traffic.length, calls);
  await alpha.people.remove(ann.id, (await alpha.people.listFor(ann.id))[0].id);
  await beta.people.remove(ben.id, (await linkOf(ben, ann)).id);

  // Blocked: the same for him, and no code lets him back in.
  await start();
  await post(ann, 'Bolt');
  await call(beta, ben.id, ann.name);
  await alpha.people.block(ann.id, (await linkOf(ann, ben)).id);
  for (let i = 0; i < 50 && await linkOf(ben, ann); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepStrictEqual([await feed(ben), await beta.people.listFor(ben.id)], [[], []]);
  await connect(ann, ben);
  assert.strictEqual(await linkOf(ben, ann), undefined, 'told again that he was removed');
  assert.strictEqual((await linkOf(ann, ben)).status, 'blocked');
}

// One that was on its way for days, while the two made up.
async function testAnOldGoodbyeEndsNothingNew() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  const bens = await beta.profile.profileOf(ben.id);
  const goodbye = async () => { const link = await linkOf(ben, ann); return beta.envelope.seal(bens, link, beta.messages.parting(bens, link)); };
  const old = await goodbye();
  await new Promise(resolve => setTimeout(resolve, 5));
  await beta.people.remove(ben.id, (await linkOf(ben, ann)).id);
  await call(beta, ben.id, ann.name);
  await connect(ann, ben);
  assert.strictEqual(await alpha.friends.answerCall(old), null);
  assert.strictEqual((await linkOf(ann, ben)).status, 'friends');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(await alpha.friends.answerCall(await goodbye()));
  assert.strictEqual(await linkOf(ann, ben), undefined, 'and a new one does');
}

async function testALongAbsence() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  const cards = [];
  for (let i = 0; i < 120; i++) cards.push(await card(alpha, `A card with quite a long name, number ${i}`));
  // Two hundred sittings an hour apart, some of them big.
  const rows = [];
  for (let i = 200; i > 0; i--) for (const c of cards.slice(0, i % 20 ? 1 : 120)) rows.push([c.id, i]);
  await alpha.db.withTransaction(async () => {
    for (const [cardId, hours] of rows) {
      const { lastID } = await alpha.db.run(`INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, list_type, game) VALUES (?, ?, 1, 'Near Mint', 'Normal', 'English', 'collection', 'mtg')`, [cardId, ann.id]);
      await alpha.db.run(`INSERT INTO collection_events (user_id, entry_id, card_id, event, created_at) VALUES (?, ?, ?, 'added', datetime('now', ?))`, [ann.id, lastID, cardId, `-${hours} hours`]);
    }
  });
  await alpha.composer.compose(ann.id);
  net.traffic.length = 0;
  assert.strictEqual((await call(beta, ben.id, ann.name)).more, false);
  assert.strictEqual((await beta.db.get(`SELECT COUNT(*) AS n FROM friend_posts WHERE user_id = ? AND link_id IS NOT NULL`, [ben.id])).n, 200);
  assert.strictEqual(net.traffic.length, 4, 'three months of posts in one call of a few requests');
  // "I have read all that" goes at the start of the next one rather than in a fifth.
  await call(beta, ben.id, ann.name);
  assert.strictEqual((await linkOf(ann, ben)).acked, (await alpha.profile.profileOf(ann.id)).seq);
  // The other way too, where it is the request that is big.
  await beta.db.run(`UPDATE friend_links SET seq = 0 WHERE id = ?`, [(await linkOf(ben, ann)).id]);
  await alpha.db.run(`UPDATE friend_links SET acked = 0 WHERE id = ?`, [(await linkOf(ann, ben)).id]);
  net.traffic.length = 0;
  while ((await call(alpha, ann.id, ben.name)).more);
  assert.ok(Math.max(...net.traffic.map(request => request.bytes)) < 400 * 1024, 'no message near the one-megabyte limit');
  assert.strictEqual((await linkOf(ben, ann)).seq, (await alpha.profile.profileOf(ann.id)).seq);
}

async function testALostAnswerIsAskedForAgain() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  await post(ann, 'Shock');
  await post(ben, 'Bolt');
  net.loseAnswers(true);
  assert.strictEqual(await problem(call(beta, ben.id, ann.name)), 'unreachable');
  net.loseAnswers(false);
  assert.strictEqual((await feed(ann)).length, 2, 'hers arrived; only the answer was lost');
  await call(beta, ben.id, ann.name);
  await call(beta, ben.id, ann.name);
  assert.strictEqual((await feed(ann)).length, 2, 'and nothing arrives twice');
  assert.strictEqual((await feed(ben)).length, 2);

  // Somebody else at that address, or an answer recorded earlier, is not believed.
  net.answerWith(() => ({ v: 1, hello: 'router login' }));
  assert.strictEqual(await problem(call(beta, ben.id, ann.name)), 'not_bindarr');
  let recorded;
  net.answerWith(async (envelope) => { recorded = await alpha.friends.answerCall(envelope); return recorded; });
  await call(beta, ben.id, ann.name);
  net.answerWith(() => recorded);
  assert.strictEqual(await problem(call(beta, ben.id, ann.name)), 'not_bindarr');
  net.answerWith(null);
}

// A server whose database was put back from yesterday's copy would hand out numbers its
// friends have already read past, and its posts would never be seen again.
async function testADatabasePutBackFromAnOlderCopy() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await alpha.db.run(`UPDATE friend_profiles SET log_id = ? WHERE user_id = ?`, [`${(Date.now() - DAY).toString(36)}.abcdefgh`, ann.id]);
  await connect(ann, ben);
  await post(ann, 'Kept');
  await call(beta, ben.id, ann.name);
  const then = await alpha.profile.profileOf(ann.id);
  await post(ann, 'Lost one');
  await post(ann, 'Lost two');
  await call(beta, ben.id, ann.name);
  await alpha.db.run(`DELETE FROM friend_posts WHERE user_id = ? AND link_id IS NULL AND seq > ?`, [ann.id, then.seq]);
  await alpha.db.run(`UPDATE friend_profiles SET seq = ? WHERE user_id = ?`, [then.seq, ann.id]);
  await alpha.db.run(`UPDATE friend_links SET acked = ? WHERE id = ?`, [then.seq, (await linkOf(ann, ben)).id]);

  await post(ann, 'New');
  await call(beta, ben.id, ann.name);
  await call(beta, ben.id, ann.name);
  assert.notStrictEqual((await alpha.profile.profileOf(ann.id)).log_id, then.log_id);
  assert.deepStrictEqual((await feed(ben)).sort(), [`${ann.name} added 1: Kept`, `${ann.name} added 1: New`]);
}

async function testANewCodeRepairsAFriendship() {
  const [ann, ben] = [await person(alpha, 'ann'), await person(beta, 'ben')];
  await connect(ann, ben);
  await post(ann, 'Shock');
  await call(beta, ben.id, ann.name);
  // Ann's server moved while neither could reach the other, and lost track of Ben too.
  await beta.db.run(`UPDATE friend_links SET address = 'http://gone.example.com' WHERE user_id = ?`, [ben.id]);
  await alpha.db.run(`DELETE FROM friend_links WHERE user_id = ?`, [ann.id]);
  assert.strictEqual(await problem(call(beta, ben.id, ann.name)), 'unreachable');
  const { code } = await alpha.people.invite(ann.id);
  const link = await beta.people.useCode(ben.id, code);
  assert.deepStrictEqual([link.status, link.address], ['friends', 'http://alpha.example.com']);
  await call(beta, ben.id, ann.name);
  assert.strictEqual((await linkOf(ann, ben)).status, 'friends');
  assert.strictEqual((await linkOf(ben, ann)).secret, null, 'spent');
  assert.strictEqual((await feed(ben)).length, 1, 'and no post twice');
}

async function testPrivateAddresses() {
  const { cleanAddress, looksPrivate, guardFor } = require('../src/friends/address');
  assert.strictEqual(cleanAddress(' https://a.example.com/x/?q=1#h '), 'https://a.example.com/x');
  for (const bad of ['ftp://a.example.com', 'javascript:alert(1)', 'https://u:p@a.example.com', 'a.example.com', `https://${'a'.repeat(300)}.com`]) assert.strictEqual(cleanAddress(bad), null, bad);
  for (const near of ['http://localhost:3001', 'http://192.168.1.5', 'http://100.101.1.1', 'http://nas', 'http://nas.local', 'http://[::1]', 'http://[fd00::1]']) assert.ok(looksPrivate(near), near);
  for (const far of ['https://a.example.com', 'http://8.8.8.8', 'https://[2606:4700::1111]']) assert.ok(!looksPrivate(far), far);
  const warn = console.warn;
  console.warn = () => {};
  for (const near of ['http://127.0.0.1', 'http://10.0.0.1', 'http://169.254.169.254', 'http://[::1]']) assert.throws(() => guardFor(near), /private network/, near);
  // And a name that only turns out to be one when it is looked up.
  const lookup = guardFor('http://localhost');
  const error = await new Promise(resolve => lookup('localhost', {}, resolve));
  console.warn = warn;
  assert.strictEqual(error.code, 'FRIEND_ADDRESS_BLOCKED');
}

// A day on the clock: who calls whom, and how often.
async function testHowOftenAnybodyIsCalled() {
  const [ann, ben, gus] = [await person(alpha, 'ann'), await person(beta, 'ben'), await person(alpha, 'gus')];
  await connect(ann, ben);
  await alpha.db.run(
    `INSERT INTO friend_links (user_id, public_key, status, name, address, created_at) VALUES (?, ?, 'friends', 'Away', 'http://away.example.com', ?)`,
    [gus.id, alpha.keys.newKeys().publicKey, Date.now()]
  );
  // Only these three, so that the counts are about them.
  for (const it of [alpha, beta]) {
    await it.db.run(`UPDATE friend_profiles SET enabled = 0 WHERE user_id NOT IN (${it === alpha ? `${ann.id}, ${gus.id}` : ben.id})`);
  }
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const settle = async () => { for (let i = 0; i < 6; i++) { await new Promise(resolve => setImmediate(resolve)); await alpha.db.get('SELECT 1'); await beta.db.get('SELECT 1'); } };
  const pass = async (ms, step) => { for (let t = 0; t < ms; t += step) { mock.timers.tick(step); await settle(); } };
  try {
    await alpha.friends.start();
    await beta.friends.start();
    await pass(2 * MINUTE, 5000);
    net.traffic.length = 0;
    // In small steps: two calls due within one step go out together, and neither server
    // hears the other first. With steps of a minute that was every second time.
    await pass(6 * HOUR, 5000);
    const to = (name) => net.traffic.filter(request => request.to === `http://${name}.example.com`).length;
    const [calls, away] = [to('alpha') + to('beta'), to('away')];
    assert.ok(calls >= 50 && calls <= 95, `two reachable servers make one call every five minutes between them, not ${calls} in six hours`);
    assert.ok(Math.min(to('alpha'), to('beta')) <= 3, 'and one of the two makes nearly all of them');
    assert.ok(away >= 3 && away <= 9, `a server that is gone is tried less and less, not ${away} times in six hours`);

    // Something new does not wait for the next one.
    await add(alpha, ann.id, await card(alpha, 'Shock'));
    await pass(16 * MINUTE, 30 * 1000);
    assert.ok((await feed(ben)).includes(`${ann.name} added 1: Shock`), 'posted when the sitting ended, and there right after');
  } finally {
    alpha.friends.stop();
    beta.friends.stop();
    mock.timers.reset();
  }
}

(async () => {
  alpha = await server('alpha');
  beta = await server('beta');
  phone = await server('phone', { address: null });
  await net.run('friendsexchange', [
    testKeys, testACodeMakesTwoFriends, testACodeLetsInOnePersonEvenAtOnce, testCodesSurviveTheirTravels, testOneCallBringsBothUpToDate, testOneReachableSideIsEnough,
    testAPictureIsSentOnce, testWhatComesLateIsOnTop, testChangesFollow, testWhatArrivesIsChecked, testAnOddValueIsPassedOverAnywhere, testStrangersLearnNothing, testRemovingAndBlocking, testAnOldGoodbyeEndsNothingNew, testALongAbsence,
    testALostAnswerIsAskedForAgain, testADatabasePutBackFromAnOlderCopy, testANewCodeRepairsAFriendship, testPrivateAddresses,
    testHowOftenAnybodyIsCalled,
  ]);
})();
