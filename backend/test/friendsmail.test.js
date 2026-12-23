// Two friends who can never call each other, and the friend they both have who holds
// their sealed posts until they are picked up (friends/mail.js).
const assert = require('assert');
const net = require('./friendsNet');
const { server, user, card, add, turnOn, reads, call } = net;

const DAY = 24 * 60 * 60 * 1000;

let mid;      // the one server anybody can call
let left;     // two phones
let right;
let people = 0;

const person = async (it, name) => {
  const id = await user(it, `${name}${++people}`);
  await turnOn(it, id, `${name}${people}`);
  return { it, id, name: `${name}${people}` };
};
const linkOf = (who, friend) => who.it.db.get(`SELECT * FROM friend_links WHERE user_id = ? AND name = ?`, [who.id, friend.name]);
const post = async (who, name) => {
  await add(who.it, who.id, await card(who.it, name));
  await who.it.composer.compose(who.id, { finish: true });
};
const feed = (who) => reads(who.it, who.id);
const visit = (who, friend) => call(who.it, who.id, friend.name);
const held = async (who) => (await who.it.mail.holding(who.id)).count;
async function connect(a, b) {
  const { code } = await a.it.people.invite(a.id);
  const link = await b.it.people.useCode(b.id, code);
  await b.it.exchange.call(await b.it.profile.profileOf(b.id), link);
}

// Amy and Cal, on phones, with Meg between them. `carries` is Meg's setting.
async function three({ carries = true, met = true } = {}) {
  const [amy, meg, cal] = [await person(left, 'amy'), await person(mid, 'meg'), await person(right, 'cal')];
  if (carries) await mid.profile.save(meg.id, { carries: 1 });
  await connect(meg, amy);
  await connect(meg, cal);
  if (met) {
    // Each used the other's code, which neither of them could deliver.
    const [amys, cals] = [(await left.people.invite(amy.id)).code, (await right.people.invite(cal.id)).code];
    await right.people.useCode(cal.id, amys);
    await left.people.useCode(amy.id, cals);
  }
  return { amy, meg, cal };
}
// Everybody's phone looks in with Meg a few times.
async function round({ amy, meg, cal }, times = 3) {
  for (let i = 0; i < times; i++) { await visit(amy, meg); await visit(cal, meg); }
}

async function testPostsGoThroughAMutualFriend() {
  const all = await three();
  const { amy, meg, cal } = all;
  await round(all);
  assert.strictEqual((await linkOf(amy, cal)).status, 'friends', 'each heard from the other');
  assert.strictEqual((await linkOf(cal, amy)).status, 'friends');

  await post(amy, 'Secret Shock');
  await visit(amy, meg);
  assert.strictEqual(await held(meg), 1);
  const stored = JSON.stringify(await mid.db.all(`SELECT * FROM friend_mail WHERE user_id = ?`, [meg.id]));
  assert.ok(!stored.includes('Shock') && !stored.includes(amy.name), 'what Meg holds says nothing to her');
  const feedOfMeg = await feed(meg);
  assert.deepStrictEqual(feedOfMeg, [`${amy.name} added 1: Secret Shock`], 'she has only what Amy sent to her');

  await visit(cal, meg);
  assert.deepStrictEqual(await feed(cal), [`${amy.name} added 1: Secret Shock`]);
  const [{ id }] = (await right.feed.page(cal.id)).posts;
  await right.feed.react(cal.id, id, 'clap');
  await round(all);
  assert.deepStrictEqual((await left.feed.page(amy.id)).posts[0].reactions, [{ name: cal.name, reaction: 'clap' }]);
  assert.strictEqual((await left.feed.summary(amy.id)).reactions, 1);
  assert.strictEqual(await held(meg), 0, 'nothing is held once it has been picked up');
}

// A trade request, its note and the answer travel the same way.
async function testATradeGoesThroughAMutualFriend() {
  const all = await three();
  const { amy, meg, cal } = all;
  await round(all);
  const shock = await card(left, 'Shock');
  await add(left, amy.id, shock);
  await left.trading.offer(amy.id, (await linkOf(amy, cal)).id, { give: [{ id: shock.id, name: 'Shock', game: 'mtg', condition: 'Near Mint' }], want: [], note: 'A secret present' });
  await visit(amy, meg);
  const stored = JSON.stringify([await mid.db.all(`SELECT * FROM friend_mail WHERE user_id = ?`, [meg.id]), await mid.db.all(`SELECT * FROM friend_trades`)]);
  assert.ok(!/Shock|secret present/.test(stored), 'Meg cannot read it');
  await visit(cal, meg);
  const [got] = (await right.trading.list(cal.id)).trades;
  assert.deepStrictEqual([got.state, got.note, got.want[0].name, got.news], ['open', 'A secret present', 'Shock', true]);
  await right.trading.answer(cal.id, got.id, true, 'Thank you');
  await round(all);
  const [asked] = (await left.trading.list(amy.id)).trades;
  assert.deepStrictEqual([asked.state, asked.answer], ['accepted', 'Thank you']);
  assert.strictEqual(await held(meg), 0);
}

// One code is enough: it goes with the first message, whichever way that travels.
async function testAFriendCodeUsedThroughAMutualFriend() {
  const all = await three({ met: false });
  const { amy, cal } = all;
  await right.people.useCode(cal.id, (await left.people.invite(amy.id)).code);
  assert.strictEqual(await linkOf(amy, cal), undefined);
  await round(all);
  assert.strictEqual((await linkOf(amy, cal)).status, 'friends');
  assert.strictEqual((await linkOf(cal, amy)).status, 'friends');
}

// Quiet when there is nothing to say: no mail left, nothing written, on any of the three.
async function testQuietWhenNothingIsNew() {
  const all = await three();
  await round(all, 4);
  const writes = async () => Promise.all([left, mid, right].map(async it => (await it.db.get(`SELECT total_changes() AS n`)).n));
  const before = await writes();
  net.traffic.length = 0;
  await round(all, 2);
  assert.deepStrictEqual(await writes(), before);
  assert.strictEqual(net.traffic.length, 4, 'one request a visit');
  assert.ok(net.traffic.every(request => request.bytes < 1000));

  // And a post costs its own mail once, not one a visit.
  await post(all.amy, 'Shock');
  await round(all, 3);
  net.traffic.length = 0;
  const after = await writes();
  await round(all, 2);
  assert.deepStrictEqual(await writes(), after);
}

// Reading what was held goes wrong: the friend who held it is heard all the same, it does not
// stay there to go wrong again, and what it said comes with the next one.
async function testALetterThatCannotBeReadIsInNobodysWay() {
  const all = await three();
  const { amy, meg, cal } = all;
  await round(all);
  await post(amy, 'Shock');
  await visit(amy, meg);
  assert.strictEqual(await held(meg), 1);
  const [{ matcherFor }, { error }] = [right.wants, console];
  const logged = [];
  right.wants.matcherFor = async () => { throw new Error('cannot be read'); };
  console.error = (...said) => logged.push(said.join(' '));
  try {
    await visit(cal, meg);
  } finally {
    right.wants.matcherFor = matcherFor;
    console.error = error;
  }
  assert.deepStrictEqual([logged.length, await held(meg), await feed(cal)], [1, 0, []]);
  await post(amy, 'Elf');
  await round(all);
  assert.deepStrictEqual((await feed(cal)).sort(), ['Elf', 'Shock'].map(name => `${amy.name} added 1: ${name}`));
}

// A few days' posts wait together, and a newer message takes the place of the last.
async function testOneSlotForEachPair() {
  const all = await three();
  const { amy, meg, cal } = all;
  await round(all);
  for (const name of ['One', 'Two', 'Three']) { await post(amy, name); await visit(amy, meg); }
  assert.strictEqual(await held(meg), 1);
  await visit(cal, meg);
  assert.deepStrictEqual((await feed(cal)).sort(), ['One', 'Three', 'Two'].map(name => `${amy.name} added 1: ${name}`));
}

async function testHoldingIsTheMiddleFriendsChoice() {
  const all = await three({ carries: false });
  const { amy, meg, cal } = all;
  await post(amy, 'Shock');
  await round(all);
  assert.strictEqual(await held(meg), 0);
  assert.strictEqual((await linkOf(amy, cal)).status, 'asked');

  await mid.profile.save(meg.id, { carries: 1 });
  await visit(amy, meg);   // hears that she does now
  await visit(amy, meg);
  assert.strictEqual(await held(meg), 1);
  await mid.profile.save(meg.id, { carries: 0 });
  assert.strictEqual(await held(meg), 0, 'turned off, it is all dropped');
  await visit(cal, meg);
  assert.deepStrictEqual(await feed(cal), []);
}

async function testOnlyForPeopleSheKnows() {
  const [amy, meg, cal] = [await person(left, 'amy'), await person(mid, 'meg'), await person(right, 'cal')];
  await mid.profile.save(meg.id, { carries: 1 });
  await connect(meg, amy);
  await right.people.useCode(cal.id, (await left.people.invite(amy.id)).code);
  await left.people.useCode(amy.id, (await right.people.invite(cal.id)).code);
  await post(amy, 'Shock');
  for (let i = 0; i < 3; i++) await visit(amy, meg);
  assert.strictEqual(await held(meg), 0, 'she does not know Cal, and holds nothing for him');

  // Handed something anyway: for a stranger, or with somebody else's name on it.
  const [amys, megs, cals] = [await left.profile.profileOf(amy.id), await mid.profile.profileOf(meg.id), await right.profile.profileOf(cal.id)];
  const toMeg = await linkOf(amy, meg);
  const hand = async (sealed) => {
    const message = await left.messages.build(amys, toMeg, { extra: { mail: { put: [{ id: 'm'.repeat(22), sealed }] } } });
    return mid.envelope.open(megs, { ...(await mid.friends.answerCall(left.envelope.seal(amys, toMeg, message))), from: amys.public_key, to: megs.public_key });
  };
  const letter = (from, to) => ({ v: 1, from, to, n: 'n'.repeat(32), c: 'c'.repeat(200) });
  await hand(letter(amys.public_key, cals.public_key));
  assert.strictEqual(await held(meg), 0);
  const dan = await person(right, 'dan');
  await connect(meg, dan);
  const dans = (await right.profile.profileOf(dan.id)).public_key;
  await hand(letter(cals.public_key, dans));
  assert.strictEqual(await held(meg), 0, 'mail only in one\'s own name');
  await hand({ ...letter(amys.public_key, dans), c: 'c'.repeat(200 * 1024) });
  assert.strictEqual(await held(meg), 0, 'nor more than there is room for');
  await hand(letter(amys.public_key, dans));
  assert.strictEqual(await held(meg), 1);
  // Which Dan cannot read, does not trip over, and does not leave there.
  await visit(dan, meg);
  await visit(dan, meg);
  assert.strictEqual(await held(meg), 0);
  assert.deepStrictEqual(await feed(dan), []);
}

async function testGoodbyesAndForgottenMail() {
  const all = await three();
  const { amy, meg, cal } = all;
  await round(all);
  await post(amy, 'Shock');
  await round(all);
  assert.strictEqual((await feed(cal)).length, 1);
  await left.people.remove(amy.id, (await linkOf(amy, cal)).id);
  await round(all);
  assert.strictEqual(await linkOf(cal, amy), undefined, 'he hears it the same way');
  assert.deepStrictEqual(await feed(cal), []);

  // Mail nobody comes for is dropped after a month.
  const more = await three();
  await round(more);
  await post(more.amy, 'Shock');
  await visit(more.amy, more.meg);
  assert.strictEqual(await held(more.meg), 1);
  await mid.friends.purge(Date.now() + 29 * DAY);
  assert.strictEqual(await held(more.meg), 1);
  await mid.friends.purge(Date.now() + 31 * DAY);
  assert.strictEqual(await held(more.meg), 0);
  // And left again by Amy, who never heard that it was read.
  await left.db.run(`UPDATE friend_links SET mailed_at = ? WHERE id = ?`, [Date.now() - 6 * DAY, (await linkOf(more.amy, more.cal)).id]);
  await visit(more.amy, more.meg);
  assert.strictEqual(await held(more.meg), 1);
}

async function testNotForFriendsWhoCanBeReached() {
  const all = await three();
  const { amy, meg, cal } = all;
  await round(all);
  await left.db.run(`UPDATE friend_links SET direct_at = ? WHERE id = ?`, [Date.now(), (await linkOf(amy, cal)).id]);
  await post(amy, 'Shock');
  await visit(amy, meg);
  assert.strictEqual(await held(meg), 0);
}

(async () => {
  mid = await server('mid');
  left = await server('left', { address: null });
  right = await server('right', { address: null });
  await net.run('friendsmail', [
    testPostsGoThroughAMutualFriend, testATradeGoesThroughAMutualFriend, testAFriendCodeUsedThroughAMutualFriend, testQuietWhenNothingIsNew, testOneSlotForEachPair, testALetterThatCannotBeReadIsInNobodysWay,
    testHoldingIsTheMiddleFriendsChoice, testOnlyForPeopleSheKnows, testGoodbyesAndForgottenMail, testNotForFriendsWhoCanBeReached,
  ]);
})();
