// The friends feed between accounts on one server: what becomes a post and what never
// does, who sees it, and that a post stays true to the copies it is about.
const assert = require('assert');
const net = require('./friendsNet');
const { user, card, add, turnOn, reads } = net;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let it;
let people = 0;

// Two accounts on the server that are friends.
async function friends() {
  const [a, b] = [`ann${++people}`, `ben${people}`];
  const [ann, ben] = [await user(it, a), await user(it, b)];
  await turnOn(it, ann, a);
  await turnOn(it, ben, b);
  await it.people.ask(ann, ben);
  return { ann, ben, annName: a, benName: b };
}
const post = (userId, options = {}) => it.composer.compose(userId, { finish: true, ...options });
const lines = async (userId, options) => (await reads(it, userId, options));
const link = async (userId, name) => (await it.people.listFor(userId)).find(f => f.own_name === name);

async function testFriendRequests() {
  const [ann, ben, cat] = [await user(it, 'ann'), await user(it, 'ben'), await user(it, 'cat')];
  await assert.rejects(it.people.ask(ann, ben), /Turn on Friends/, 'not before turning it on');
  assert.deepStrictEqual(await it.feed.summary(ann), { on: false });
  await turnOn(it, ann, 'Ann');
  await assert.rejects(it.people.ask(ann, ben), /haven't turned on Friends/, 'nor somebody who has not');
  await turnOn(it, ben, 'Ben');
  await turnOn(it, cat, 'Cat');
  await it.profile.save(cat, { listed: 0 });
  assert.deepStrictEqual((await it.people.directory(ann)).map(p => p.name), ['Ben'], 'only who wants to be listed');
  await assert.rejects(it.people.ask(ann, cat), /haven't turned on Friends/, 'an unlisted member looks like one without it');

  await it.profile.save(ben, { open_here: 0 });
  assert.deepStrictEqual((await it.people.directory(ann)).map(p => p.open), [0]);
  await it.people.ask(ann, ben);
  assert.strictEqual((await link(ann, 'Ben')).status, 'asked');
  assert.strictEqual((await link(ben, 'Ann')).status, 'asking');
  assert.strictEqual((await it.feed.summary(ben)).requests, 1);
  assert.deepStrictEqual(await it.people.directory(ann), [], 'asked already');
  await assert.rejects(it.people.accept(ann, (await link(ann, 'Ben')).id), /request is gone/, 'nobody answers their own request');
  // Asking somebody who has asked you is a yes.
  await it.people.ask(ben, ann);
  assert.strictEqual((await link(ann, 'Ben')).status, 'friends');
  assert.strictEqual((await link(ben, 'Ann')).status, 'friends');
}

// Whoever lets this server's members add them is a friend at once, and is told by whom.
async function testAddedWithoutAsking() {
  const [dee, eve] = [await user(it, 'dee'), await user(it, 'eve')];
  await turnOn(it, dee, 'Dee');
  await turnOn(it, eve, 'Eve');
  assert.strictEqual((await it.people.directory(dee)).find(p => p.name === 'Eve').open, 1, 'on for whoever turns Friends on');
  assert.strictEqual((await it.people.ask(dee, eve)).status, 'friends');
  const [mine, theirs] = [await link(dee, 'Eve'), await link(eve, 'Dee')];
  assert.deepStrictEqual([mine.status, mine.fresh, theirs.status, theirs.fresh], ['friends', false, 'friends', true]);
  assert.strictEqual((await it.feed.summary(dee)).requests, 0);
  assert.strictEqual((await it.feed.summary(eve)).requests, 1, 'it counts as waiting until it is noted');
  await it.people.edit(eve, theirs.id, { fresh: false });
  assert.strictEqual((await it.feed.summary(eve)).requests, 0);

  // One who blocked them looks like somebody who has not answered.
  await it.people.block(eve, theirs.id);
  assert.strictEqual((await it.people.ask(dee, eve)).status, 'asked');
  assert.strictEqual((await link(eve, 'Dee')).status, 'blocked');
}

async function testASittingIsOnePost() {
  const { ann, ben, annName } = await friends();
  const [shock, bolt, elf] = [await card(it, 'Shock', { price_trend: 2, price_normal: 2 }), await card(it, 'Bolt', { price_trend: 9, price_normal: 9 }), await card(it, 'Elf')];
  await add(it, ann, shock, { copies: 2 });
  await add(it, ann, bolt);
  await add(it, ann, elf);
  const first = await it.composer.compose(ann);
  assert.strictEqual(first.changed, false, 'nothing is posted while the sitting goes on');
  assert.ok(first.openUntil > Date.now() + 14 * MINUTE);
  assert.deepStrictEqual(await lines(ben), []);
  const [draft] = await it.composer.waiting(ann);
  assert.strictEqual(draft.state, 'open');
  assert.strictEqual(draft.count, 4);

  // A quarter of an hour after the last card.
  await it.composer.compose(ann, { now: Date.now() + 16 * MINUTE });
  assert.deepStrictEqual(await lines(ben), [`${annName} added 4: Bolt, Shock x2, Elf`], 'one post, the best card first');
  assert.deepStrictEqual(await lines(ann), ['me added 4: Bolt, Shock x2, Elf'], 'and in her own feed');
  assert.deepStrictEqual(await it.composer.waiting(ann), []);
  assert.strictEqual((await it.feed.summary(ben)).unread, 1);
  assert.strictEqual((await it.feed.summary(ann)).unread, 0, 'her own post is not news to her');

  // Two sittings an hour apart are two posts, however late they are read.
  await add(it, ann, shock, { at: Date.now() - 3 * HOUR });
  await add(it, ann, elf, { at: Date.now() - 2 * HOUR });
  await it.composer.compose(ann);
  assert.strictEqual((await lines(ben)).length, 3);
}

// What a post may say about a card, and nothing else. A field added to this list is a
// decision; one that turns up here without it is a leak.
async function testAPostSaysNothingPrivate() {
  const { ann, ben } = await friends();
  const slab = await card(it, 'Lotus');
  await add(it, ann, slab, {
    purchase_price: 123.45, notes: 'SECRETNOTE from the vault', grader: 'PSA', grade: '10', cert_number: 'CERT998877',
    condition: 'Damaged', market_value: 4321.99,
  });
  await post(ann);
  const { posts } = await it.feed.page(ben);
  const opened = await it.feed.open(ben, posts[0].id);
  assert.deepStrictEqual(Object.keys(opened.cards[0]).sort(), ['game', 'grade', 'id', 'image', 'name', 'number', 'rarity', 'set', 'set_id']);
  assert.strictEqual(opened.cards[0].grade, 'PSA 10');
  const everything = JSON.stringify(await it.db.all(`SELECT * FROM friend_posts`)) + JSON.stringify(opened) + JSON.stringify(posts);
  for (const secret of ['SECRETNOTE', 'CERT998877', '123.45', '4321.99', 'Damaged']) {
    assert.ok(!everything.includes(secret), `${secret} is in a post`);
  }
}

async function testWhatIsNeverPosted() {
  const { ann, ben } = await friends();
  const [old, imported, proxy, pokemon, lorcana] = [
    await card(it, 'Imported'), await card(it, 'Imported too'), await card(it, 'Proxy'),
    await card(it, 'Pikachu', { game: 'pokemon' }), await card(it, 'Elsa', { game: 'lorcana' }),
  ];
  await add(it, ann, imported, { changes: { created: [null, true], source: [null, 'import'] } });
  await add(it, ann, old, { changes: { created: [null, true], source: [null, 'import'] } });
  await add(it, ann, proxy, { proxy: 1 });
  await post(ann);
  assert.deepStrictEqual(await lines(ben), [], 'neither an import nor a proxy');
  assert.strictEqual((await it.db.get(`SELECT COUNT(*) AS n FROM friend_posts WHERE user_id = ?`, [ann])).n, 0, 'nor an empty post');

  await it.profile.save(ann, { games: JSON.stringify(['pokemon']), share_trades: 0 });
  await add(it, ann, pokemon);
  await add(it, ann, lorcana);
  await add(it, ann, pokemon, { event: 'received' });
  await post(ann);
  assert.deepStrictEqual((await lines(ben)).map(l => l.replace(/^\S+ /, '')), ['added 1: Pikachu'], 'only the games and kinds she shares');
}

async function testNothingFromBeforeTurningItOn() {
  const [ann, ben] = [await user(it, 'before-a'), await user(it, 'before-b')];
  const shock = await card(it, 'Shock');
  await add(it, ann, shock);
  await turnOn(it, ann, 'BeforeA');
  await turnOn(it, ben, 'BeforeB');
  await it.people.ask(ann, ben);
  await it.people.ask(ben, ann);
  await post(ann);
  assert.deepStrictEqual(await lines(ben), []);
  // Off, a card, and on again: that card was added in private.
  await it.profile.turnOff(ann);
  await add(it, ann, shock);
  await post(ann);
  await it.profile.turnOn(ann, 'BeforeA');
  await post(ann);
  assert.deepStrictEqual(await lines(ben), []);
  await add(it, ann, shock);
  await post(ann);
  assert.strictEqual((await lines(ben)).length, 1);
}

async function testAPostFollowsItsCopies() {
  const { ann, ben, annName } = await friends();
  const [shock, bolt, elf, orc] = [await card(it, 'Shock'), await card(it, 'Bolt', { price_trend: 5, price_normal: 5 }), await card(it, 'Elf'), await card(it, 'Orc', { price_trend: 50, price_normal: 50 })];
  const [s1] = await add(it, ann, shock);
  const [b1] = await add(it, ann, bolt);
  const [e1] = await add(it, ann, elf);
  await post(ann);
  assert.deepStrictEqual(await lines(ben), [`${annName} added 3: Bolt, Shock, Elf`]);

  // Corrected to another card: corrected in the post too, in its place at the end,
  // whatever it is worth.
  await it.db.run(`UPDATE collection SET card_id = ? WHERE id = ?`, [orc.id, e1]);
  await it.history.recordEvents(ann, [{ entry_id: e1, card_id: orc.id, event: 'edited', changes: { card_id: [elf.id, orc.id] } }]);
  await it.composer.compose(ann);
  assert.deepStrictEqual(await lines(ben), [`${annName} added 3: Bolt, Shock, Orc`]);

  // Filed away: not a change to the post, and nobody is sent it again.
  const { seq } = await it.profile.profileOf(ann);
  await it.history.recordEvents(ann, [{ entry_id: s1, card_id: shock.id, event: 'moved', changes: { position: [0, 1000] } }]);
  await it.history.recordEvents(ann, [{ entry_id: s1, card_id: shock.id, event: 'edited', changes: { notes: [null, 'hello'] } }]);
  await it.composer.compose(ann);
  assert.strictEqual((await it.profile.profileOf(ann)).seq, seq, 'an edit no friend can see is not news');

  // Sold: it was still added. Deleted: it was a mistake.
  await it.trash.trashEntries([b1], ann, { event: 'sold' });
  const { batchId } = await it.trash.trashEntries([s1], ann);
  await it.composer.compose(ann);
  assert.deepStrictEqual(await lines(ben), [`${annName} added 2: Bolt, Orc`]);
  await it.trash.trashEntries([e1], ann);
  await it.composer.compose(ann);
  assert.deepStrictEqual(await lines(ben), [`${annName} added 1: Bolt`]);

  // Back out of the trash, and back in the post.
  assert.strictEqual((await it.trash.restoreBatch(batchId, ann)).restored, 1);
  await it.composer.compose(ann);
  assert.deepStrictEqual(await lines(ben), [`${annName} added 2: Bolt, Shock`]);
}

async function testAnUndoneAddTakesThePostBack() {
  const { ann, ben } = await friends();
  const shock = await card(it, 'Shock');
  const batch = it.history.newBatchId();
  const [id] = await add(it, ann, shock);
  await it.db.run(`UPDATE collection_events SET batch_id = ?, changes = '{"created":[null,true]}' WHERE entry_id = ?`, [batch, id]);
  await post(ann);
  assert.strictEqual((await lines(ben)).length, 1);
  await it.history.undoBatch(ann, batch);
  assert.strictEqual(await it.db.get(`SELECT 1 FROM collection WHERE id = ?`, [id]), undefined);
  await it.composer.compose(ann);
  assert.deepStrictEqual(await lines(ben), []);
  assert.deepStrictEqual(await lines(ann), []);
  assert.strictEqual((await it.db.get(`SELECT state FROM friend_posts WHERE user_id = ?`, [ann])).state, 'gone', 'kept, so friends elsewhere are told');
}

async function testAskingBeforeADearCard() {
  const { ann, ben, annName } = await friends();
  await it.profile.save(ann, { ask_over: 100 });
  const [cheap, dear, paid] = [await card(it, 'Cheap'), await card(it, 'Dear', { price_trend: 500, price_normal: 500 }), await card(it, 'Paid')];
  await add(it, ann, cheap);
  await add(it, ann, dear);
  await add(it, ann, paid, { purchase_price: 250 });
  assert.strictEqual((await it.composer.compose(ann)).changed, false);
  assert.strictEqual((await it.composer.waiting(ann))[0].asks, 2, 'the draft says how many will be asked about');
  await post(ann);
  assert.deepStrictEqual(await lines(ben), [`${annName} added 1: Cheap`], 'the rest is posted without them');
  const [held] = await it.composer.waiting(ann);
  assert.strictEqual(held.state, 'held');
  assert.deepStrictEqual(held.cards.map(c => c.name), ['Dear', 'Paid']);
  assert.strictEqual((await it.feed.summary(ann)).held, 1);
  assert.strictEqual(await it.feed.open(ben, held.id), null, 'nobody else can open it');
  assert.strictEqual((await it.feed.open(ann, held.id)).cards.length, 2);
  assert.strictEqual(await it.composer.approve(ben, held.id), false, 'or approve it');
  assert.strictEqual(await it.composer.approve(ann, held.id), true);
  assert.strictEqual((await lines(ben))[0], `${annName} added 2: Dear, Paid`);

  // An edit cannot bring one in by the back door.
  const [id] = await add(it, ann, cheap);
  await add(it, ann, cheap);
  await post(ann);
  await it.db.run(`UPDATE collection SET card_id = ? WHERE id = ?`, [dear.id, id]);
  await it.history.recordEvents(ann, [{ entry_id: id, card_id: dear.id, event: 'edited', changes: { card_id: [cheap.id, dear.id] } }]);
  await it.composer.compose(ann);
  assert.deepStrictEqual((await lines(ben)).sort(), [`${annName} added 1: Cheap`, `${annName} added 1: Cheap`, `${annName} added 2: Dear, Paid`]);
  assert.strictEqual((await it.composer.waiting(ann))[0].cards[0].name, 'Dear');
  // And one its owner decides against is gone.
  await it.composer.remove(ann, (await it.composer.waiting(ann))[0].id);
  assert.deepStrictEqual(await it.composer.waiting(ann), []);

  // Zero asks about everything.
  await it.profile.save(ann, { ask_over: 0 });
  await add(it, ann, cheap);
  await post(ann);
  assert.strictEqual((await it.composer.waiting(ann)).length, 1);
}

async function testTheLimitIsInItsOwnCurrency() {
  const { ann, ben } = await friends();
  await it.db.run(`INSERT OR REPLACE INTO fx_rates (rate_date, currency, rate, fetched_at) VALUES ('2026-12-01', 'USD', 1.2, '2026-12-01'), ('2026-12-01', 'JPY', 160, '2026-12-01')`);
  await it.profile.save(ann, { ask_over: 1000, ask_currency: 'JPY' });
  const [under, over] = [await card(it, 'Under', { price_trend: 5, price_normal: 5 }), await card(it, 'Over', { price_trend: 9, price_normal: 9 })];
  await add(it, ann, under);   // $5 is about 667 yen
  await add(it, ann, over);    // $9 is 1200
  await post(ann);
  assert.deepStrictEqual((await lines(ben)).map(l => l.split(': ')[1]), ['Under']);
  await it.db.run(`DELETE FROM fx_rates`);
}

async function testDraftsAndDeleting() {
  const { ann, ben } = await friends();
  const shock = await card(it, 'Shock');
  await add(it, ann, shock);
  assert.strictEqual(await it.composer.discardSitting(ann), true);
  await post(ann);
  assert.deepStrictEqual(await lines(ben), [], '"do not post" is the last word');
  const [id] = await add(it, ann, shock);
  await post(ann);
  const [mine] = (await it.feed.page(ann)).posts;
  assert.strictEqual(await it.composer.remove(ben, mine.id), false, 'only the author deletes a post');
  assert.strictEqual(await it.composer.remove(ann, mine.id), true);
  assert.deepStrictEqual(await lines(ben), []);
  // Deleted by hand stays deleted, whatever happens to its copies.
  await it.history.recordEvents(ann, [{ entry_id: id, card_id: shock.id, event: 'edited', changes: { language: ['English', 'German'] } }]);
  await it.composer.compose(ann);
  assert.deepStrictEqual(await lines(ben), []);
}

async function testWishlistMatches() {
  const { ann, ben } = await friends();
  const [want, reprint, other, poke] = [
    await card(it, 'Wanted'), await card(it, 'Any Version', { set_id: 'aaa' }), await card(it, 'Other'),
    await card(it, 'Pikachu', { game: 'pokemon', set_id: 'sv3pt5', set_name: '151', number: '025' }),
  ];
  const reprinted = await card(it, 'Any Version', { set_id: 'bbb' });
  // The same Pokémon card as another provider names it.
  const pokeElsewhere = await card(it, 'Pikachu', { game: 'pokemon', set_id: 'sv03.5', set_name: '151', number: '25' });
  const list = (await it.db.run(`INSERT INTO card_lists (user_id, name, kind) VALUES (?, 'Wishlist', 'wishlist')`, [ben])).lastID;
  const wantIt = (id, any = 0) => it.db.run(`INSERT INTO card_list_items (list_id, card_id, any_printing) VALUES (?, ?, ?)`, [list, id, any]);
  await wantIt(want.id);
  await wantIt(reprint.id, 1);
  await wantIt(poke.id);
  for (const c of [want, reprinted, other, pokeElsewhere]) await add(it, ann, c);
  await post(ann);
  const [entry] = (await it.feed.page(ben, { filter: 'matches' })).posts;
  assert.deepStrictEqual(entry.wants.map(c => c.name).sort(), ['Any Version', 'Pikachu', 'Wanted']);
  assert.deepStrictEqual((await it.feed.open(ben, entry.id)).cards.filter(c => c.wanted).length, 3);
  assert.deepStrictEqual((await it.feed.page(ann)).posts[0].wants, [], 'the author is not told');

  // Bought it: the match goes when the wishlist changes, and comes with a new wish.
  await it.wants.refreshWants(ben);
  assert.strictEqual(await it.wants.refreshWants(ben), false, 'an unchanged wishlist is not compared again');
  await it.db.run(`DELETE FROM card_list_items WHERE list_id = ?`, [list]);
  assert.strictEqual(await it.wants.refreshWants(ben), true);
  assert.deepStrictEqual((await it.feed.page(ben, { filter: 'matches' })).posts, []);
  await wantIt(other.id);
  await it.wants.refreshWants(ben);
  assert.deepStrictEqual((await it.feed.page(ben, { filter: 'matches' })).posts[0].wants.map(c => c.name), ['Other']);
}

async function testReactions() {
  const { ann, ben, annName, benName } = await friends();
  const cat = await user(it, `cat${people}`);
  await turnOn(it, cat, `cat${people}`);
  await it.people.ask(cat, ann);
  await it.people.ask(ann, cat);
  await add(it, ann, await card(it, 'Shock'));
  await post(ann);
  const [{ id }] = (await it.feed.page(ben)).posts;
  await it.feed.react(ben, id, 'fire');
  await it.feed.react(ben, id, 'heart');
  await assert.rejects(it.feed.react(ben, id, '<script>'), /not a reaction/);
  await assert.rejects(it.feed.react(ann, id, 'fire'), /was deleted/, 'not to your own');
  assert.deepStrictEqual((await it.feed.page(ann)).posts[0].reactions, [{ name: benName, reaction: 'heart' }], 'one each');
  assert.strictEqual((await it.feed.page(ben)).posts[0].reaction, 'heart');
  const [seenByCat] = (await it.feed.page(cat)).posts;
  assert.deepStrictEqual([seenByCat.reaction, seenByCat.reactions], [null, []], `whom ${annName} is friends with is not Cat's business`);
  await it.feed.react(ben, id, null);
  assert.deepStrictEqual((await it.feed.page(ann)).posts[0].reactions, []);
}

// A reaction to one of your own posts is news once: one per person and post, until the feed
// has been read.
async function testNewReactionsAreNews() {
  const { ann, ben, annName, benName } = await friends();
  const catName = `cat${people}`;
  const cat = await user(it, catName);
  await turnOn(it, cat, catName);
  await it.people.ask(cat, ann);
  await it.people.ask(ann, cat);
  const say = async (name) => {
    await add(it, ann, await card(it, name));
    await post(ann);
    return (await it.feed.page(ann)).posts[0].id;
  };
  const [first, second] = [await say('Shock'), await say('Bolt')];
  const news = async (userId = ann) => (await it.feed.summary(userId)).reactions;
  const listed = async () => (await it.feed.page(ann)).reacted.map(p => [p.id, p.reactions.map(r => `${r.name} ${r.reaction}`).sort()]);
  assert.strictEqual(await news(), 0);
  assert.deepStrictEqual([await listed(), (await it.feed.page(ann)).newest_reaction], [[], null]);

  await it.feed.react(ben, first, 'fire');
  await it.feed.react(ben, first, 'heart');
  assert.strictEqual(await news(), 1, 'somebody who changes their mind counts once');
  await it.feed.react(cat, first, 'wow');
  await it.db.run(`UPDATE friend_reactions SET at = at - 1000 WHERE post = ?`, [first]);
  await it.feed.react(cat, second, 'clap');
  assert.strictEqual(await news(), 3);
  assert.deepStrictEqual([await news(ben), await news(cat)], [0, 0], 'only to whoever posted');
  assert.deepStrictEqual(await listed(), [[second, [`${catName} clap`]], [first, [`${benName} heart`, `${catName} wow`]]], 'the latest first');
  const page = await it.feed.page(ann);
  assert.deepStrictEqual([page.reacted[0].mine, page.reacted[0].cards[0].name, page.newest], [true, 'Bolt', null], 'news without a new post');
  for (const part of [{ filter: 'mine' }, { filter: 'matches' }, { friend: (await link(ann, benName)).id }, { before: '9999999999999.1' }]) {
    assert.ok(!('reacted' in await it.feed.page(ann, part)), 'only over the whole feed');
  }
  assert.ok(!JSON.stringify(await it.feed.page(cat)).includes(benName), 'and nobody else is told who');

  // Reading the feed settles what was in it, and not what came while it was being read.
  await it.feed.react(ben, second, 'cry');
  await it.db.run(`UPDATE friend_reactions SET at = ? WHERE post = ? AND reaction = 'cry'`, [page.newest_reaction + 1, second]);
  await it.feed.markSeen(ann, null, page.newest_reaction);
  assert.deepStrictEqual(await listed(), [[second, [`${benName} cry`]]]);
  await it.feed.react(ben, first, 'clap');
  await it.feed.react(cat, first, null);
  await it.feed.react(cat, first, 'heart');
  assert.strictEqual(await news(), 1, 'one that was seen is not news again, whatever becomes of it');
  await it.feed.react(ben, second, null);
  assert.deepStrictEqual([await news(), await listed()], [0, []], 'taken back before it was seen');
  await it.feed.react(ben, second, 'wow');
  assert.strictEqual(await news(), 1);

  // Not from somebody muted, neither what is waiting nor what comes; the post still says it.
  const bens = (await link(ann, benName)).id;
  await it.people.edit(ann, bens, { muted: true });
  assert.strictEqual(await news(), 0);
  const third = await say('Elf');
  await it.feed.react(ben, third, 'fire');
  assert.strictEqual(await news(), 0);
  assert.deepStrictEqual((await it.feed.page(ann)).posts[0].reactions, [{ name: benName, reaction: 'fire' }]);
  await it.people.edit(ann, bens, { muted: false });
  assert.strictEqual(await news(), 0, 'what came meanwhile stays old');
  await it.feed.react(cat, third, 'fire');
  await it.feed.markSeen(ben, null, Date.now() + DAY);
  assert.strictEqual(await news(), 1, 'nobody marks another account\'s as seen');

  // It goes with the post, and with the friend.
  await it.people.remove(ann, (await link(ann, catName)).id);
  assert.strictEqual(await news(), 0);
  await it.feed.react(ben, await say('Ogre'), 'fire');
  assert.strictEqual(await news(), 1);
  await it.composer.remove(ann, (await it.feed.page(ann)).posts[0].id);
  assert.deepStrictEqual([await news(), await listed()], [0, []]);
  await it.feed.react(ben, await say('Orc'), 'fire');
  await it.profile.turnOff(ann);
  assert.deepStrictEqual(await it.feed.summary(ann), { on: false }, `${annName} has turned it off`);
}

async function testMuteHideReportBlockRemove() {
  const { ann, ben, annName, benName } = await friends();
  const shock = await card(it, 'Shock');
  const say = async () => { await add(it, ann, shock); await post(ann); };
  await say();
  const bens = await link(ben, annName);

  await it.people.edit(ben, bens.id, { muted: true, nickname: '  Annie \u202e ' });
  await say();
  assert.deepStrictEqual(await lines(ben), []);
  assert.strictEqual((await it.feed.summary(ben)).unread, 0);
  assert.strictEqual((await lines(ben, { friend: bens.id })).length, 2, 'still there on the friend\'s own page');
  await it.people.edit(ben, bens.id, { muted: false });
  assert.deepStrictEqual(await lines(ben), ['Annie added 1: Shock', 'Annie added 1: Shock']);

  const [first, second] = (await it.feed.page(ben)).posts;
  await it.feed.hide(ben, first.id);
  await it.feed.report(ben, second.id, 'rude');
  assert.deepStrictEqual(await lines(ben), []);
  const [report] = await it.feed.reports();
  assert.strictEqual(report.reason, 'rude');
  assert.strictEqual(report.friend_name, annName, 'by the name she gave herself, not a nickname');
  assert.strictEqual(report.post.count, 1);
  assert.strictEqual(await it.feed.dropReport(report.id), true);

  // Blocked: gone from both sides, and asking again reaches nobody.
  await say();
  await it.people.block(ben, bens.id);
  assert.deepStrictEqual(await it.people.listFor(ann), []);
  assert.deepStrictEqual(await lines(ben), []);
  await it.people.ask(ann, ben);
  assert.strictEqual((await link(ann, benName)).status, 'asked');
  assert.strictEqual((await it.people.listFor(ben))[0].status, 'blocked');
  assert.strictEqual((await it.feed.summary(ben)).requests, 0);
  const { code } = await it.people.invite(ben);
  await assert.rejects(it.people.useCode(ann, code), /already used/, 'nor does a code of his');
  await assert.rejects(it.people.ask(ben, ann), /Unblock/);
  await it.people.remove(ben, (await it.people.listFor(ben))[0].id);
  await it.people.ask(ben, ann);
  await it.people.ask(ann, ben);
  assert.strictEqual((await link(ben, annName)).status, 'friends');
  assert.strictEqual((await lines(ben)).length, 3, 'what she has posted is there again');
  assert.strictEqual((await it.feed.summary(ben)).unread, 0, 'and none of it is news');

  // Removed: each loses the other's posts and reactions.
  const [{ id }] = (await it.feed.page(ben)).posts;
  await it.feed.react(ben, id, 'wow');
  await it.people.remove(ann, (await link(ann, benName)).id);
  assert.deepStrictEqual(await lines(ben), []);
  assert.deepStrictEqual(await it.people.listFor(ben), []);
  assert.strictEqual((await it.db.get(`SELECT COUNT(*) AS n FROM friend_reactions WHERE user_id = ?`, [ben])).n, 0);
}

async function testOneAccountCannotTouchAnothers() {
  const { ann, ben, benName } = await friends();
  const stranger = await user(it, `stranger${people}`);
  await turnOn(it, stranger, 'Stranger');
  await add(it, ann, await card(it, 'Shock'));
  await post(ann);
  const [{ id }] = (await it.feed.page(ben)).posts;
  const bond = await link(ann, benName);
  assert.strictEqual(await it.feed.open(stranger, id), null);
  assert.deepStrictEqual((await it.feed.page(stranger, { friend: bond.id })).posts, []);
  for (const attempt of [
    () => it.feed.react(stranger, id, 'fire'), () => it.feed.hide(stranger, id), () => it.feed.report(stranger, id, ''),
    () => it.people.remove(stranger, bond.id), () => it.people.block(stranger, bond.id), () => it.people.edit(stranger, bond.id, { muted: true }),
  ]) await assert.rejects(attempt, /was deleted|no longer friends/);
  assert.strictEqual(await it.composer.remove(stranger, id), false);
  assert.strictEqual((await lines(ben)).length, 1);
}

async function testDeletingAnAccountTakesItsFriendsDataWithIt() {
  const { ann, ben, annName } = await friends();
  await add(it, ann, await card(it, 'Shock'));
  await post(ann);
  const [{ id }] = (await it.feed.page(ben)).posts;
  await it.feed.react(ben, id, 'fire');
  await it.db.run(`DELETE FROM users WHERE id = ?`, [ann]);
  assert.deepStrictEqual(await lines(ben), []);
  for (const table of ['friend_profiles', 'friend_posts', 'friend_inbox', 'friend_links']) {
    assert.strictEqual((await it.db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, [ann])).n, 0, table);
  }
  assert.deepStrictEqual(await it.db.all(`PRAGMA foreign_key_check`), []);
  const left = await link(ben, annName);
  assert.strictEqual(left.here, false, 'known by her key still, should she turn up on another server');
}

async function testPagesAndPurge() {
  const { ann, ben } = await friends();
  const shock = await card(it, 'Shock');
  for (let i = 45; i > 0; i--) await add(it, ann, shock, { at: Date.now() - i * HOUR });
  await post(ann);
  const seen = [];
  let before = null;
  let pages = 0;
  do {
    const page = await it.feed.page(ben, { before });
    seen.push(...page.posts.map(p => p.id));
    before = page.next;
    pages++;
  } while (before);
  assert.strictEqual(pages, 3);
  assert.strictEqual(new Set(seen).size, 45, 'every post once');
  const { newest } = await it.feed.page(ben);
  assert.strictEqual(newest, seen[0]);
  for (const filter of ['matches', 'mine']) assert.ok(!('newest' in await it.feed.page(ben, { filter })), 'only the whole feed says what was seen');
  assert.strictEqual((await it.feed.page(ben, { filter: 'constructor' })).posts.length, 20, 'an unknown filter is none');
  await add(it, ann, shock);
  await post(ann);
  await it.feed.markSeen(ben, newest);
  assert.strictEqual((await it.feed.summary(ben)).unread, 1, 'one that arrived after the page was read stays unread');
  await it.feed.markSeen(ben, (await it.feed.page(ben)).newest);
  assert.strictEqual((await it.feed.page(ben)).newest, null, 'nothing left to mark');

  await it.feed.purge(Date.now() + 90 * DAY - 10.5 * HOUR);
  assert.strictEqual((await it.db.get(`SELECT COUNT(*) AS n FROM friend_posts WHERE user_id = ?`, [ann])).n, 11, 'ninety days, then gone');
}

// Nothing here may cost more as posts pile up. Every statement that a day of ordinary use
// runs is collected and its plan read: none goes through a table that grows, or sorts what
// it reads. The daily purge is the exception, and is not in it.
async function testQueriesUseTheirIndexes() {
  const seen = new Map();
  const real = { all: it.db.all, get: it.db.get, run: it.db.run };
  for (const how of Object.keys(real)) it.db[how] = (sql, params) => { seen.set(sql, params); return real[how](sql, params); };
  let pages;
  try {
    const { ann, ben, annName } = await friends();
    seen.clear();
    await it.feed.page(ben);
    pages = [seen.size];
    const shock = await card(it, 'Shock');
    const [id] = await add(it, ann, shock);
    await post(ann);
    seen.clear();
    await it.feed.page(ben);
    pages.push(seen.size);
    seen.clear();

    const [entry] = (await it.feed.page(ben, { filter: 'matches' })).posts.concat((await it.feed.page(ben)).posts);
    const bens = await link(ben, annName);
    await it.feed.page(ben, { friend: bens.id });
    await it.feed.open(ben, entry.id);
    await it.feed.react(ben, entry.id, 'fire');
    await it.feed.summary(ben);
    await it.feed.markSeen(ben, entry.id, Date.now());
    await it.feed.summary(ann);
    await it.feed.page(ann);
    await it.feed.markSeen(ann, null, Date.now());
    await it.wants.refreshWants(ben);
    await it.composer.compose(ann);
    await it.history.recordEvents(ann, [{ entry_id: id, card_id: shock.id, event: 'edited', changes: { language: ['English', 'German'] } }]);
    await it.db.run(`UPDATE collection SET language = 'German' WHERE id = ?`, [id]);
    await it.composer.compose(ann);
    await it.composer.waiting(ann);
    await it.composer.discardSitting(ann);
    await it.people.edit(ben, bens.id, { muted: true });
    const profile = await it.profile.profileOf(ann);
    await it.messages.changesSince({ ...profile, seq: 99 }, { id: 1, status: 'friends' }, 1);
    await it.people.remove(ben, bens.id);
  } finally {
    Object.assign(it.db, real);
  }
  assert.deepStrictEqual(pages, [4, 5], 'the first page is five queries, and an empty one four');
  assert.ok(seen.size > 40, 'the statements were collected');
  for (const [sql, params] of seen) {
    if (!/^\s*(SELECT|UPDATE|DELETE|INSERT)/i.test(sql)) continue;
    const plan = (await it.db.all(`EXPLAIN QUERY PLAN ${sql}`, params || [])).map(row => row.detail).join(' | ');
    const where = `${sql.trim().replace(/\s+/g, ' ').slice(0, 110)}: ${plan}`;
    assert.ok(!/SCAN (friend_posts|friend_inbox|friend_post_entries|friend_reactions|collection_events|collection|p|i|e|r)\b/.test(plan), `reads a whole table: ${where}`);
    // Reactions to one page, and the names in a list of friends, are sorted once read.
    if (!/friend_reactions|friend_links|friend_profiles|DISTINCT/.test(sql)) assert.ok(!/TEMP B-TREE/.test(plan), `sorts what it read: ${where}`);
  }
}

// On a server with several members, all of them are there to add without having done anything,
// and each of them, or an admin for everybody, can turn that off.
async function testMembersFindEachOther() {
  const own = await net.server('members', { address: null });
  const members = require('../src/friends/members');   // of the server loaded last
  const { db, people: folk, profile, composer } = own;
  const state = async (id) => { const p = await profile.profileOf(id); return p ? [p.enabled, p.by_server] : null; };
  const admins = (value) => db.run(`UPDATE app_settings SET friends_members = ? WHERE id = 1`, [value]).then(members.meet);

  const [kim] = [await user(own, 'kim')];
  await members.meet();
  assert.strictEqual(await state(kim), null, 'alone, there is nobody to find');
  await add(own, kim, await card(own, 'Before'));
  const [lee, max, off] = [await user(own, 'lee@example.com'), await user(own, 'max'), await user(own, 'off')];
  await turnOn(own, off, 'Off');
  await profile.turnOff(off);
  await members.meet();
  assert.deepStrictEqual([await state(kim), await state(lee), await state(max)], [[1, 1], [1, 1], [1, 1]]);
  assert.deepStrictEqual(await state(off), [0, 0], 'whoever turned it off stays off');
  assert.deepStrictEqual((await folk.directory(kim)).map(p => [p.name, p.open]), [['lee', 1], ['max', 1]], 'no address of anybody\'s is shown');
  assert.strictEqual((await folk.ask(kim, lee)).status, 'friends');
  await composer.compose(kim, { finish: true });
  assert.deepStrictEqual(await reads(own, lee), [], 'nothing from before is posted');
  await add(own, kim, await card(own, 'Early'));
  await composer.compose(kim, { finish: true });
  assert.deepStrictEqual(await reads(own, lee), [], 'nor before they agreed to the terms');
  await profile.agree(kim);
  await add(own, kim, await card(own, 'After'));
  await composer.compose(kim, { finish: true });
  assert.deepStrictEqual(await reads(own, lee), ['kim added 1: After']);

  // The admin's switch: off again for who has not used it, and nobody is listed or added.
  await profile.save(kim, { by_server: 0 });
  await admins(0);
  assert.deepStrictEqual([await state(kim), await state(lee), await state(max)], [[1, 0], [1, 1], [0, 1]], 'a friend made is a friend kept');
  assert.deepStrictEqual(await folk.directory(kim), []);
  await assert.rejects(folk.ask(kim, max), /haven't turned on Friends/);
  const nia = await user(own, 'nia');
  await members.meet();
  assert.strictEqual(await state(nia), null);
  await profile.save(max, { name: 'Maxine' });
  await admins(1);
  assert.deepStrictEqual([await state(max), await state(nia), await state(off)], [[1, 1], [1, 1], [0, 0]]);
  assert.deepStrictEqual((await folk.directory(kim)).map(p => p.name), ['Maxine', 'nia'], 'under the name they had');
  await Promise.all([members.meet(), members.meet()]);

  // Whoever wants no feed has none, had they turned it on or not, until they want it again.
  const oda = await user(own, 'oda');
  for (const id of [oda, max]) {
    await profile.close(id);
    await members.meet();
    assert.deepStrictEqual([await state(id), await own.feed.summary(id)], [[0, 0], { on: false, closed: true }]);
  }
  assert.deepStrictEqual((await folk.directory(kim)).map(p => p.name), ['nia']);
  await profile.reopen(max);
  assert.strictEqual((await own.feed.summary(max)).on, true, 'as it was');
  await profile.reopen(oda);
  assert.deepStrictEqual(await own.feed.summary(oda), { on: false }, 'offered, and to be read first');
}

// Everybody on the server has the same picture of somebody, except who blocked them.
async function testPictures() {
  const { ann, ben, annName } = await friends();
  await it.pictures.set(ann, net.jpeg('ann'));
  const { picture } = await link(ben, annName);
  assert.strictEqual(await it.pictures.imageOf(picture), net.jpeg('ann'));
  await add(it, ann, await card(it, 'Shown'));
  await post(ann);
  assert.strictEqual((await it.feed.page(ben)).posts[0].picture, picture);
  assert.strictEqual((await it.feed.summary(ann)).picture, picture);
  const eve = await user(it, 'evelyn');
  await turnOn(it, eve, 'Evelyn');
  assert.strictEqual((await it.people.directory(eve)).find(p => p.id === ann).picture, picture);
  await it.people.block(ben, (await link(ben, annName)).id);
  assert.strictEqual((await link(ben, annName)).picture, null);
  await it.feed.purge();
  assert.ok(await it.pictures.imageOf(picture), 'in use');
}

// An account that does not have Friends on is never looked at.
async function testNobodyElsePaysForIt() {
  await it.db.run(`UPDATE app_settings SET friends_members = 0 WHERE id = 1`);
  const zoe = await user(it, 'zoe');
  const watch = require('../src/friends/watch');
  let told = 0;
  const real = it.composer.noticed;
  await it.friends.start();
  watch.listen((...args) => { told++; real(...args); });
  const before = await it.db.get(`SELECT COUNT(*) AS n FROM friend_posts`);
  await add(it, zoe, await card(it, 'Shock'), { copies: 3 });
  assert.strictEqual(told, 1, 'one word per write, however many copies');
  await it.composer.compose(zoe);
  assert.deepStrictEqual(await it.db.get(`SELECT COUNT(*) AS n FROM friend_posts`), before);
  it.friends.stop();
}

(async () => {
  it = await net.server('one');
  await net.run('friends', [
    testFriendRequests, testAddedWithoutAsking, testASittingIsOnePost, testAPostSaysNothingPrivate, testWhatIsNeverPosted, testNothingFromBeforeTurningItOn,
    testAPostFollowsItsCopies, testAnUndoneAddTakesThePostBack, testAskingBeforeADearCard, testTheLimitIsInItsOwnCurrency,
    testDraftsAndDeleting, testWishlistMatches, testReactions, testNewReactionsAreNews, testMuteHideReportBlockRemove, testOneAccountCannotTouchAnothers,
    testDeletingAnAccountTakesItsFriendsDataWithIt, testPagesAndPurge, testQueriesUseTheirIndexes, testPictures, testNobodyElsePaysForIt, testMembersFindEachOther,
  ]);
})();
