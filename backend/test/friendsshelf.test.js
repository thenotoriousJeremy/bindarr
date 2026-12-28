// Looking at a friend's collection and containers, and sharing a container as a post
// (backend/src/friends/shelf.js, visit.js, share.js), on one server and between several.
const assert = require('assert');
const net = require('./friendsNet');
const { server, user, card, add, turnOn, call } = net;

let alpha, beta, phone;
const ann = {}, ben = {}, cat = {}, dee = {};

const opens = (who, list) => who.it.profile.save(who.id, { opens: JSON.stringify(list) });
const linkOf = async (who, name) => (await who.it.db.get(`SELECT id FROM friend_links WHERE user_id = ? AND name = ?`, [who.id, name])).id;
const look = async (who, name, ask) => who.it.visit(who.id, await linkOf(who, name), ask);
const cardsAsk = (of = 'collection', more = {}) => ({ view: 'cards', of, ...more });
const names = (shown) => shown.cards.map(c => `${c.name}${c.qty ? ` x${c.qty}` : ''}`);
const PRIVATE = /purchase|market_value|price|cert|notes|SECRET|location|tags/i;

async function container(who, name, { type = 'Binder', capacities = [9, 9] } = {}) {
  const { db } = who.it;
  const { lastID: id } = await db.run(`INSERT INTO locations (name, type, user_id) VALUES (?, ?, ?)`, [name, type, who.id]);
  const pages = [];
  for (const [i, capacity] of capacities.entries()) {
    pages.push((await db.run(`INSERT INTO compartments (location_id, idx, label, capacity) VALUES (?, ?, ?, ?)`, [id, i, i ? null : 'First', capacity])).lastID);
  }
  return { id, pages };
}

async function testOneServer() {
  const bolt = await card(alpha, 'Bolt');
  await add(alpha, ann.id, bolt, { copies: 3, purchase_price: 77, notes: 'SECRET' });
  await add(alpha, ann.id, bolt, { condition: 'Damaged', is_trade: 1 });
  await add(alpha, ann.id, await card(alpha, 'Stand-in'), { proxy: 1 });
  await add(alpha, ann.id, await card(alpha, 'Eevee', { game: 'pokemon' }));

  assert.deepStrictEqual(await look(cat, 'Ann', { view: 'shelves' }), { opens: [], boxes: [] }, 'nothing is open to begin with');
  for (const of of ['collection', 'trade', 'wishlist']) assert.deepStrictEqual(await look(cat, 'Ann', cardsAsk(of)), { refused: true });

  await opens(ann, ['trade']);
  const trade = await look(cat, 'Ann', cardsAsk('trade'));
  assert.deepStrictEqual(names(trade), ['Bolt']);
  assert.deepStrictEqual([trade.cards[0].condition, trade.cards[0].trade, trade.total, trade.next], ['Damaged', true, 1, null]);
  assert.deepStrictEqual(await look(cat, 'Ann', cardsAsk()), { refused: true }, 'one thing open opens nothing else');

  await opens(ann, ['collection']);
  const all = await look(cat, 'Ann', cardsAsk());
  assert.deepStrictEqual(names(all), ['Eevee', 'Bolt', 'Bolt x3'], 'the newest first, equal copies together, and no proxy');
  assert.strictEqual(all.total, 5);
  assert.doesNotMatch(JSON.stringify(all), PRIVATE);
  assert.strictEqual((await look(cat, 'Ann', cardsAsk('trade'))).total, 1, 'an open collection shows what in it is for trade');
  assert.deepStrictEqual(names(await look(cat, 'Ann', cardsAsk('collection', { q: 'eev' }))), ['Eevee']);
  assert.deepStrictEqual(names(await look(cat, 'Ann', cardsAsk('collection', { q: '%' }))), [], 'a search is text, not a pattern');
  assert.deepStrictEqual(names(await look(cat, 'Ann', cardsAsk('collection', { sort: 'name' }))).pop(), 'Eevee');
  await alpha.profile.save(ann.id, { games: '["mtg"]' });
  assert.strictEqual((await look(cat, 'Ann', cardsAsk())).total, 4, 'only the games she shares');
  await alpha.profile.save(ann.id, { games: null });

  // What the reader wants is marked for the reader.
  const { lastID: list } = await alpha.db.run(`INSERT INTO card_lists (user_id, name, kind, is_default) VALUES (?, 'Wishlist', 'wishlist', 1)`, [cat.id]);
  await alpha.db.run(`INSERT INTO card_list_items (list_id, card_id, quantity_wanted) VALUES (?, ?, 2)`, [list, bolt.id]);
  assert.deepStrictEqual((await look(cat, 'Ann', cardsAsk())).cards.map(c => !!c.wanted), [false, true, true]);
  await opens(cat, ['wishlist']);
  assert.deepStrictEqual(names(await look(ann, 'Cat', cardsAsk('wishlist'))), ['Bolt x2']);

  await alpha.people.edit(ann.id, await linkOf(ann, 'Cat'), { muted: true });
  assert.strictEqual((await look(cat, 'Ann', cardsAsk())).total, 5, 'muting is about what one reads oneself');
  await alpha.people.edit(ann.id, await linkOf(ann, 'Cat'), { muted: false });
  await alpha.profile.turnOff(ann.id);
  assert.deepStrictEqual(await look(cat, 'Ann', cardsAsk()), { refused: true }, 'off is off');
  await alpha.profile.turnOn(ann.id, 'Ann');
  await assert.rejects(alpha.visit(dee.id, await linkOf(cat, 'Ann'), cardsAsk()), /no longer friends/, "somebody else's friend");
  await assert.rejects(look(cat, 'Ann', { view: 'secrets' }), /nothing like that/);
}

async function testPages() {
  for (let i = 0; i < 130; i++) await add(alpha, dee.id, await card(alpha, `Card ${i}`));
  await opens(dee, ['collection']);
  const own = await alpha.shelf.look(await alpha.profile.profileOf(dee.id), alpha.shelf.cleanAsk(cardsAsk()));
  assert.deepStrictEqual([own.cards.length, own.next, own.total], [120, 120, 130]);
  const rest = await alpha.shelf.look(await alpha.profile.profileOf(dee.id), alpha.shelf.cleanAsk(cardsAsk('collection', { from: '120' })));
  assert.deepStrictEqual([rest.cards.length, rest.next, rest.total], [10, null, undefined]);
}

async function testAFriendElsewhere() {
  net.traffic.length = 0;
  const first = await look(ben, 'Ann', cardsAsk());
  assert.deepStrictEqual(first, { waiting: true, callable: true, problem: null });
  await call(beta, ben.id, 'Ann');
  assert.strictEqual(net.traffic.length, 1, 'asked and answered in one request');
  const shown = await look(ben, 'Ann', cardsAsk());
  assert.strictEqual(shown.waiting, false);
  assert.strictEqual(shown.total, 5);
  assert.doesNotMatch(JSON.stringify(shown), PRIVATE);
  await call(beta, ben.id, 'Ann');
  assert.ok(net.traffic[1].bytes < 1000, 'and not asked again');

  await opens(ann, []);
  await look(ben, 'Ann', cardsAsk('trade'));
  await call(beta, ben.id, 'Ann');
  assert.deepStrictEqual(await look(ben, 'Ann', cardsAsk('trade')), { refused: true, waiting: false });
  await opens(ann, ['collection', 'storage']);
}

async function testSomebodyWhoCanOnlyCallUs() {
  // Ann looks at Fay's, on a phone nobody can call.
  await opens(cat.fay, ['collection']);
  await add(phone, cat.fay.id, await card(phone, 'Pocket Card'));
  assert.deepStrictEqual(await look(ann, 'Fay', cardsAsk()), { waiting: true, callable: false, problem: null });
  net.traffic.length = 0;
  await call(phone, cat.fay.id, 'Ann');
  assert.strictEqual(net.traffic.length, 2, 'the question comes with the answer to its call, and it answers in the same one');
  assert.deepStrictEqual(names(await look(ann, 'Fay', cardsAsk())), ['Pocket Card']);
  assert.ok(Date.now() - phone.contact.of(await linkOf(cat.fay, 'Ann')).lookedAt < 5000, 'it knows somebody is looking, and calls more often');
  // And the phone looks at Ann's in one request.
  await look(cat.fay, 'Ann', cardsAsk());
  net.traffic.length = 0;
  await call(phone, cat.fay.id, 'Ann');
  assert.strictEqual(net.traffic.length, 1);
  assert.strictEqual((await look(cat.fay, 'Ann', cardsAsk())).total, 5);
}

async function testAnAnswerNobodyAskedFor() {
  const link = await linkOf(ben, 'Ann');
  assert.strictEqual(beta.shelf.take(link, [{ id: 'AAAAAAAAAAA', cards: [] }, null, 7]), 0);
  const { isNew } = beta.shelf.peek(link, beta.shelf.cleanAsk({ view: 'box', box: 5 }));
  assert.ok(isNew);
  const [{ id }] = beta.shelf.pending(link);
  beta.shelf.take(link, [{ id, box: { id: 5, name: 'X\u0000Y', type: 'Bomb', columns: 99, pages: [null, { i: 'a', capacity: -4, label: {} }] },
    cards: [null, { id: 'c', name: 'Ok', image: 'javascript:alert(1)', condition: 'Bad', p: 1e99, pos: 'x', evil: 1 }], next: -5 }]);
  const { shown } = beta.shelf.peek(link, beta.shelf.cleanAsk({ view: 'box', box: 5 }));
  assert.strictEqual(shown.box.type, 'Other');
  assert.deepStrictEqual([shown.box.columns, shown.box.pages, shown.next], [12, [{ i: 0, capacity: 1 }], null]);
  assert.deepStrictEqual(Object.keys(shown.cards[0]).sort().filter(k => ['evil', 'image', 'condition'].includes(k)), []);
}

async function testOddQuestions() {
  const profile = await alpha.profile.profileOf(ann.id);
  const link = await alpha.db.get(`SELECT * FROM friend_links WHERE id = ?`, [await linkOf(ann, 'Ben')]);
  const id = 'AAAAAAAAAAA';
  for (const odd of [null, 5, 'x', [null], [5], [{ id: 5, ask: {} }], [{ id: { toString: 1 }, ask: null }]]) {
    assert.deepStrictEqual(await alpha.shelf.answer(profile, link, odd), []);
  }
  for (const ask of [null, {}, { view: 'box', box: { toString: 1 } }, { view: 'cards', of: 'users' }]) {
    assert.deepStrictEqual(await alpha.shelf.answer(profile, link, [{ id, ask }]), [{ id, refused: true }]);
  }
  const odd = await alpha.shelf.answer(profile, link, [{ id, ask: { view: 'cards', of: 'collection', q: { toString: 1 }, from: 'x', sort: 9, game: {} } }]);
  assert.strictEqual(odd[0].total, 5, 'and what is readable of a question is answered');
  assert.deepStrictEqual(await alpha.shelf.answer(profile, { ...link, status: 'asked' }, [{ id, ask: { view: 'shelves' } }]), []);
}

let binder;
async function testSharingAContainer() {
  binder = await container(ann, 'Dragons');
  const shiny = await card(alpha, 'Shiny', { price_trend: 50, price_normal: 50 });
  await add(alpha, ann.id, await card(alpha, 'Plain'), { location_id: binder.id, compartment_id: binder.pages[0], position: 0 });
  await add(alpha, ann.id, shiny, { location_id: binder.id, compartment_id: binder.pages[1], position: 3000, notes: 'SECRET' });
  await add(alpha, ann.id, shiny, { location_id: binder.id, compartment_id: binder.pages[1], position: 4000, proxy: 1 });
  await alpha.profile.save(ann.id, { opens: '[]', ask_over: 10 });

  const { id } = await alpha.share(ann.id, binder.id, '  Look at \u0007these  ');
  for (const who of [ann, cat]) {
    const [post] = (await who.it.feed.page(who.id)).posts;
    assert.deepStrictEqual([post.kind, post.box.name, post.note, post.count, post.box.pages], ['shared', 'Dragons', 'Look at these', 2, undefined]);
    assert.strictEqual(post.cards[0].name, 'Shiny', 'the best card is the picture');
  }
  const whole = await alpha.feed.open(cat.id, id);
  assert.deepStrictEqual(whole.box.pages, [{ i: 0, capacity: 9, label: 'First' }, { i: 1, capacity: 9 }]);
  assert.deepStrictEqual(whole.cards.map(c => [c.name, c.p, c.pos]), [['Shiny', 1, 3000], ['Plain', 0, 0]]);
  assert.doesNotMatch(JSON.stringify(whole), PRIVATE);

  await call(alpha, ann.id, 'Ben');
  const [post] = (await beta.feed.page(ben.id)).posts;
  assert.deepStrictEqual([post.kind, post.name, post.note, post.box.id], ['shared', 'Ann', 'Look at these', binder.id]);
  assert.deepStrictEqual((await beta.feed.open(ben.id, post.id)).box.pages.length, 2);

  // The post opens that container, as it is now, and no other.
  const other = await container(ann, 'Private Box');
  await add(alpha, ann.id, shiny, { location_id: other.id, compartment_id: other.pages[0] });
  const live = await look(cat, 'Ann', { view: 'box', box: binder.id });
  assert.deepStrictEqual(names(live), ['Plain', 'Shiny']);
  assert.deepStrictEqual(await look(cat, 'Ann', { view: 'box', box: other.id }), { refused: true });
  assert.deepStrictEqual((await look(cat, 'Ann', { view: 'shelves' })).boxes, [{ id: binder.id, name: 'Dragons', type: 'Binder', count: 2 }]);
  await opens(ann, ['storage']);
  assert.strictEqual((await look(cat, 'Ann', { view: 'shelves' })).boxes.length, 2);
  assert.strictEqual((await look(cat, 'Ann', { view: 'box', box: other.id })).cards.length, 1);
  await opens(ann, []);

  // Again replaces the post, also elsewhere.
  await alpha.share(ann.id, binder.id, '');
  await call(alpha, ann.id, 'Ben');
  for (const who of [cat, ben]) {
    const shared = (await who.it.feed.page(who.id)).posts.filter(p => p.kind === 'shared');
    assert.deepStrictEqual(shared.map(p => p.note), [undefined]);
  }
  await alpha.composer.compose(ann.id, { finish: true });
  assert.ok((await alpha.feed.page(ann.id)).posts.some(p => p.kind === 'shared'), 'and what happens to the cards leaves it alone');

  await assert.rejects(alpha.share(cat.id, binder.id), /find that binder/, "somebody else's");
  await assert.rejects(alpha.share(ann.id, (await container(ann, 'Empty')).id), /It's empty/);
}

// Posting a container opens it to friends, but only for the games that are shared.
async function testAContainerOfTwoGames() {
  const mixed = await container(ann, 'Mixed');
  await add(alpha, ann.id, await card(alpha, 'Spell'), { location_id: mixed.id, compartment_id: mixed.pages[0] });
  await add(alpha, ann.id, await card(alpha, 'Hidden Monster', { game: 'pokemon' }), { location_id: mixed.id, compartment_id: mixed.pages[1] });
  await alpha.profile.save(ann.id, { games: '["mtg"]' });
  const { id } = await alpha.share(ann.id, mixed.id);
  assert.deepStrictEqual(names(await look(cat, 'Ann', { view: 'box', box: mixed.id })), ['Spell']);
  assert.doesNotMatch(JSON.stringify(await alpha.feed.open(cat.id, id)), /Hidden Monster/);
  await alpha.profile.save(ann.id, { games: null });
  await alpha.composer.remove(ann.id, id);

  // Everything open, but not every game: a container of another game is not there, not
  // even its name for whoever guesses its number.
  const secret = await container(ann, 'Monsters');
  await add(alpha, ann.id, await card(alpha, 'Hidden Monster', { game: 'pokemon' }), { location_id: secret.id, compartment_id: secret.pages[0] });
  await alpha.profile.save(ann.id, { games: '["mtg"]' });
  await opens(ann, ['storage']);
  assert.deepStrictEqual(await look(cat, 'Ann', { view: 'box', box: secret.id }), { refused: true });
  assert.deepStrictEqual(names(await look(cat, 'Ann', { view: 'box', box: mixed.id })), ['Spell']);
  await alpha.profile.save(ann.id, { games: null });
  assert.deepStrictEqual(names(await look(cat, 'Ann', { view: 'box', box: secret.id })), ['Hidden Monster']);
  await opens(ann, []);
}

async function testABigContainer() {
  const big = await container(ann, 'Bulk', { type: 'Box', capacities: [5000] });
  const bulk = await card(alpha, 'Bulk');
  await add(alpha, ann.id, bulk, { copies: 1000, location_id: big.id, compartment_id: big.pages[0] });
  await alpha.share(ann.id, big.id);
  const [post] = (await alpha.feed.page(cat.id)).posts;
  assert.deepStrictEqual([post.count, post.distinct], [1000, 1000]);
  assert.strictEqual((await alpha.feed.open(cat.id, post.id)).cards.length, 250);

  const ask = (from) => ({ view: 'box', box: big.id, from });
  await look(ben, 'Ann', ask(0));
  net.traffic.length = 0;
  await call(beta, ben.id, 'Ann');
  let shown = await look(ben, 'Ann', ask(0));
  let cards = shown.cards.length;
  assert.ok(cards < 1000 && shown.next === cards, 'as much as one message holds');
  while (shown.next) {
    const { next } = shown;
    await look(ben, 'Ann', ask(next));
    await call(beta, ben.id, 'Ann');
    shown = await look(ben, 'Ann', ask(next));
    cards += shown.cards.length;
  }
  assert.strictEqual(cards, 1000);
}

async function testDeletingAndClearing() {
  const gone = async () => assert.deepStrictEqual(await look(cat, 'Ann', { view: 'box', box: binder.id }), { refused: true });
  const [mine] = (await alpha.feed.page(ann.id)).posts.filter(p => p.kind === 'shared' && p.box.name === 'Dragons');
  await alpha.composer.remove(ann.id, mine.id);
  await gone();
  assert.ok((await alpha.feed.page(ann.id)).posts.length > 0);
  await add(alpha, ann.id, await card(alpha, 'Unposted'));
  await alpha.composer.removeAll(ann.id);
  assert.deepStrictEqual((await alpha.feed.page(ann.id)).posts.filter(p => p.mine), []);
  assert.deepStrictEqual(await alpha.composer.waiting(ann.id), []);
  assert.deepStrictEqual((await alpha.feed.page(cat.id)).posts.filter(p => p.name === 'Ann'), []);
  await call(alpha, ann.id, 'Ben');
  assert.deepStrictEqual((await beta.feed.page(ben.id)).posts.filter(p => p.name === 'Ann'), [], 'off servers elsewhere too');

  await add(beta, ben.id, await card(beta, 'From Ben'));
  await beta.composer.compose(ben.id, { finish: true });
  await call(beta, ben.id, 'Ann');
  const read = async () => (await alpha.feed.page(ann.id)).posts.map(p => p.name);
  assert.deepStrictEqual(await read(), ['Ben']);
  await alpha.feed.clear(ann.id);
  await call(beta, ben.id, 'Ann');
  assert.deepStrictEqual(await read(), [], 'an emptied feed stays empty');
  assert.strictEqual((await beta.feed.page(ben.id)).posts.length, 1, "and the friend's own stays theirs");
}

(async () => {
  alpha = await server('alpha');
  beta = await server('beta');
  phone = await server('phone', { address: null });
  for (const [who, it, name] of [[ann, alpha, 'Ann'], [cat, alpha, 'Cat'], [dee, alpha, 'Dee'], [ben, beta, 'Ben']]) {
    Object.assign(who, { it, id: await user(it, name.toLowerCase()) });
    await turnOn(it, who.id, name);
  }
  cat.fay = { it: phone, id: await user(phone, 'fay') };
  await turnOn(phone, cat.fay.id, 'Fay');
  await alpha.people.ask(cat.id, ann.id);
  await alpha.people.ask(ann.id, cat.id);
  for (const who of [ben, cat.fay]) {
    await who.it.people.useCode(who.id, (await alpha.people.invite(ann.id)).code);
    await call(who.it, who.id, 'Ann');
  }
  await net.run('friendsshelf', [
    testOneServer, testPages, testAFriendElsewhere, testSomebodyWhoCanOnlyCallUs, testAnAnswerNobodyAskedFor, testOddQuestions,
    testSharingAContainer, testABigContainer, testAContainerOfTwoGames, testDeletingAndClearing,
  ]);
})();
