// Trade requests between friends (backend/src/friends/trades.js, trading.js): on one
// server, between two, through a friend of both, and when two answers cross.
const assert = require('assert');
const net = require('./friendsNet');
const { server, user, card, add, turnOn, call } = net;

let alpha, beta;
const ann = {}, ben = {}, cat = {};

const linkOf = async (who, name) => (await who.it.db.get(`SELECT id FROM friend_links WHERE user_id = ? AND name = ?`, [who.id, name])).id;
const trades = async (who) => (await who.it.trading.list(who.id)).trades;
const latest = async (who) => (await trades(who)).sort((a, b) => b.id - a.id)[0];
const news = async (who) => (await who.it.feed.summary(who.id)).trades;
const owned = async (who) => (await who.it.db.all(
  `SELECT cc.name, SUM(c.quantity) AS n FROM collection c JOIN card_cache cc ON cc.id = c.card_id WHERE c.user_id = ? GROUP BY cc.name ORDER BY cc.name`, [who.id]
)).map(row => `${row.name} ${row.n}`);
const named = (row, extra = {}) => ({ id: row.id, name: row.name, game: row.game, printing: 'Normal', language: 'English', condition: 'Near Mint', ...extra });
const member = (who) => ({ id: who.id, role: 'member' });

async function offer(who, name, { give = [], want = [], note = '', insteadOf = null }) {
  await who.it.trading.offer(who.id, await linkOf(who, name), { give, want, note, insteadOf });
  return latest(who);
}

let bolt, shock;

async function testOnOneServer() {
  await add(alpha, ann.id, bolt, { copies: 3 });
  await add(alpha, cat.id, shock);
  const asked = await offer(ann, 'Cat', { give: [named(bolt, { qty: 2 })], want: [named(shock)], note: 'For my\u0007 deck?' });
  assert.deepStrictEqual([asked.mine, asked.state, asked.name, asked.news], [true, 'open', 'Cat', false]);
  assert.strictEqual(await news(cat), 1);
  const got = await latest(cat);
  assert.deepStrictEqual([got.mine, got.note, got.want[0].qty, got.give[0].name], [false, 'For my deck?', 2, 'Shock'], 'each side reads it as its own');

  await assert.rejects(alpha.trading.answer(ann.id, asked.id, true), /changed/, 'nobody answers their own request');
  await assert.rejects(alpha.trading.answer(ann.id, got.id, true), /trade is gone/, "or somebody else's");
  await alpha.trading.answer(cat.id, got.id, true, 'Sure');
  assert.strictEqual(await news(cat), 0, 'answering is having seen it');
  assert.deepStrictEqual([(await latest(ann)).state, (await latest(ann)).answer, await news(ann)], ['accepted', 'Sure', 1]);
  assert.deepStrictEqual(await owned(ann), ['Bolt 3'], 'a yes moves nothing');

  const { trash_batch: batch } = await alpha.trading.complete(member(ann), asked.id, true);
  assert.ok(batch);
  assert.deepStrictEqual(await owned(ann), ['Bolt 1', 'Shock 1']);
  assert.deepStrictEqual(await owned(cat), ['Shock 1'], 'her half is hers to record');
  assert.ok((await latest(cat)).their_done);
  await assert.rejects(alpha.trading.complete(member(ann), asked.id, true), /changed/, 'once');
  await assert.rejects(alpha.trading.cancel(cat.id, got.id), /changed/, 'too late to call it off');
  await alpha.trading.complete(member(cat), got.id, true);
  assert.deepStrictEqual(await owned(cat), ['Bolt 2']);
  const deal = await alpha.db.get(`SELECT * FROM external_transactions WHERE user_id = ?`, [cat.id]);
  assert.deepStrictEqual([deal.contact_name_snapshot, deal.transaction_type, deal.message], ['Ann', 'trade', 'For my deck?']);
  await alpha.trading.clear(cat.id);
  assert.deepStrictEqual(await trades(cat), []);
}

async function testBetweenServers() {
  await add(beta, ben.id, shock);
  const asked = await offer(ann, 'Ben', { give: [named(bolt)], want: [named(shock)], note: 'Hi' });
  await call(alpha, ann.id, 'Ben');
  const got = await latest(ben);
  assert.deepStrictEqual([got.note, got.state, got.give[0].name, await news(ben)], ['Hi', 'open', 'Shock', 1]);
  await call(alpha, ann.id, 'Ben');
  assert.strictEqual((await trades(ben)).length, 1, 'however often it is sent');
  await beta.trading.markSeen(ben.id, got.changed_at);
  assert.strictEqual(await news(ben), 0);

  await beta.trading.answer(ben.id, got.id, true, 'Deal');
  await call(beta, ben.id, 'Ann');
  assert.deepStrictEqual([(await latest(ann)).state, (await latest(ann)).answer], ['accepted', 'Deal']);
  await alpha.trading.complete(member(ann), asked.id, false);
  assert.deepStrictEqual(await owned(ann), ['Bolt 1', 'Shock 1'], 'only marked as finished');
  await call(alpha, ann.id, 'Ben');
  assert.ok((await latest(ben)).their_done);
  await beta.trading.complete(member(ben), got.id, true);
  assert.deepStrictEqual(await owned(ben), ['Bolt 1']);
}

async function testWordsThatCross() {
  await add(beta, ben.id, shock);
  const round = async (mine, theirs) => {
    const asked = await offer(ann, 'Ben', { want: [named(shock)] });
    await call(alpha, ann.id, 'Ben');
    const got = await latest(ben);
    await mine(asked.id);
    await theirs(got.id);
    for (let i = 0; i < 2; i++) { await call(alpha, ann.id, 'Ben'); await call(beta, ben.id, 'Ann'); }
    return [(await latest(ann)).state, (await latest(ben)).state];
  };
  const cancel = (id) => alpha.trading.cancel(ann.id, id);
  assert.deepStrictEqual(await round(cancel, id => beta.trading.answer(ben.id, id, true)), ['cancelled', 'cancelled'], 'taken back beats a yes');
  assert.deepStrictEqual(await round(cancel, async (id) => {
    await beta.trading.answer(ben.id, id, true);
    await beta.trading.complete(member(ben), id, false);
  }), ['accepted', 'accepted'], 'but not a swap that has happened');
  assert.deepStrictEqual(await round(() => {}, id => beta.trading.answer(ben.id, id, false)), ['declined', 'declined']);
  assert.deepStrictEqual(await round(() => {}, async (id) => {
    await beta.trading.answer(ben.id, id, true);
    await beta.trading.cancel(ben.id, id);
  }), ['cancelled', 'cancelled'], 'a yes taken back before the other side read it');
}

async function testWhatCannotBeOffered() {
  await assert.rejects(offer(ann, 'Ben', {}), /at least one/);
  await assert.rejects(offer(ann, 'Ben', { give: [named(bolt, { qty: 5 })] }), /don't have that copy of Bolt/);
  await assert.rejects(offer(ann, 'Ben', { give: [named(bolt, { condition: 'Damaged' })] }), /don't have that copy of Bolt/);
  await assert.rejects(offer(ann, 'Ben', { want: Array(41).fill(named(shock)) }), /40 different/);
  const { lastID: deck } = await alpha.db.run(`INSERT INTO decks (user_id, name, checked_out) VALUES (?, 'Red', 1)`, [ann.id]);
  const { id } = await alpha.db.get(`SELECT id FROM collection WHERE user_id = ? AND card_id = ?`, [ann.id, bolt.id]);
  await alpha.db.run(`INSERT INTO deck_allocations (deck_id, entry_id, card_id, quantity) VALUES (?, ?, ?, 1)`, [deck, id, bolt.id]);
  await assert.rejects(offer(ann, 'Ben', { give: [named(bolt)] }), /deck/);
  await alpha.db.run(`DELETE FROM decks WHERE id = ?`, [deck]);

  // Sold in between: refused, and nothing half done.
  const asked = await offer(ann, 'Cat', { give: [named(bolt)], want: [named(shock)] });
  await alpha.trading.answer(cat.id, (await latest(cat)).id, true);
  await alpha.trash.trashEntries([id], ann.id, { event: 'sold' });
  await assert.rejects(alpha.trading.complete(member(ann), asked.id, true), /don't have that copy of Bolt/);
  assert.strictEqual((await latest(ann)).done, false);
  await alpha.trading.cancel(ann.id, asked.id);
  assert.strictEqual((await latest(cat)).state, 'cancelled');
}

async function testACounterOffer() {
  await offer(cat, 'Ann', { want: [named(shock)] });
  const got = await latest(ann);
  await offer(ann, 'Cat', { give: [named(shock)], want: [named(bolt)], insteadOf: got.id });
  const [counter, first] = (await trades(cat)).sort((a, b) => b.id - a.id);
  assert.deepStrictEqual([first.state, counter.state, counter.mine], ['declined', 'open', false]);
  await assert.rejects(offer(ann, 'Cat', { want: [named(bolt)], insteadOf: got.id }), /changed/);
  await alpha.trading.cancel(ann.id, (await latest(ann)).id);
}

async function testAGradedCard() {
  await alpha.db.run(`DELETE FROM collection WHERE user_id = ?`, [cat.id]);
  await add(alpha, cat.id, bolt);
  await add(alpha, cat.id, bolt, { grader: 'PSA', grade: '9', cert_number: '123' });
  await assert.rejects(offer(cat, 'Ann', { give: [named(bolt, { grade: 'PSA 10' })] }), /don't have/);
  const asked = await offer(cat, 'Ann', { give: [named(bolt, { grade: 'PSA 9' })] });
  await alpha.trading.answer(ann.id, (await latest(ann)).id, true);
  await alpha.trading.complete(member(cat), asked.id, true);
  assert.deepStrictEqual(await alpha.db.all(`SELECT grader FROM collection WHERE user_id = ?`, [cat.id]), [{ grader: 'Raw' }], 'the slab went, the raw copy stayed');
  await alpha.trading.complete(member(ann), (await latest(ann)).id, true);
  assert.deepStrictEqual(
    await alpha.db.get(`SELECT grader, grade, cert_number FROM collection WHERE user_id = ? AND card_id = ?`, [ann.id, bolt.id]),
    { grader: 'PSA', grade: 9, cert_number: null }
  );
}

async function testNobodyIsBothered() {
  const link = await linkOf(ben, 'Ann');
  await beta.people.edit(ben.id, link, { muted: true });
  for (let i = 0; i < 20; i++) await offer(ann, 'Ben', { want: [named(shock)], note: `${i}` });
  await assert.rejects(offer(ann, 'Ben', { want: [named(shock)] }), /Wait for an answer/);
  await call(alpha, ann.id, 'Ben');
  assert.strictEqual(await news(ben), 0, 'not from somebody muted');
  await beta.people.edit(ben.id, link, { muted: false });

  const profile = await beta.profile.profileOf(ben.id);
  const from = await beta.db.get(`SELECT * FROM friend_links WHERE id = ?`, [link]);
  const item = { k: 'trade', id: 'AAAAAAAAAAAAAAAAAAAAAA', at: Date.now(), state: 'open', give: [named(bolt)] };
  await beta.db.withTransaction(() => beta.messages.applyItems(profile, from, [item]));
  assert.ok(!(await trades(ben)).some(t => t.give.length === 0 && t.want[0].name === 'Bolt' && t.state === 'open'), 'a server that ignores the limit meets it here');
  const before = (await trades(ben)).length;
  for (const odd of [{ id: { toString: 1 } }, { id: 5 }, { id: 'BBBBBBBBBBBBBBBBBBBBBB', state: 'open', give: { length: 1 }, want: 'x', at: {} }]) {
    await beta.db.withTransaction(() => beta.messages.applyItems(profile, from, [{ k: 'trade', ...odd }]));
  }
  assert.strictEqual((await trades(ben)).length, before);

  const bad = await latest(ben);
  await beta.trading.report(ben.id, bad.id, 'Rude');
  const [report] = await beta.feed.reports();
  assert.deepStrictEqual([report.post.kind, report.post.note, report.reason], ['trade', '19', 'Rude']);
  await call(beta, ben.id, 'Ann');
  assert.strictEqual((await trades(ann)).find(t => t.note === '19').state, 'declined', 'they are told no, and nothing of a report');
  await beta.people.remove(ben.id, link);
  assert.deepStrictEqual(await trades(ben), []);
}

async function testOldAndFinishedOnes() {
  await add(alpha, ann.id, bolt, { copies: 3 });
  // Clearing the list leaves what still waits for an answer.
  const standing = async (who) => (await trades(who)).filter(t => t.note === 'Still open').length;
  const waits = await offer(ann, 'Cat', { give: [named(bolt)], note: 'Still open' });
  await alpha.trading.clear(ann.id);
  await alpha.trading.clear(cat.id);
  assert.deepStrictEqual([await standing(ann), await standing(cat)], [1, 1]);
  assert.ok((await trades(ann)).every(t => t.state === 'open' || (t.state === 'accepted' && !t.done)), 'and nothing that is over');
  await alpha.trading.cancel(ann.id, waits.id);

  // One from long ago still arrives, however late, and stays.
  const YEAR = 365 * 24 * 60 * 60 * 1000;
  const old = await offer(ann, 'Ben', { give: [named(bolt)], note: 'Long ago' });
  await alpha.db.run(`UPDATE friend_trades SET at = ?, changed_at = ? WHERE id = ?`, [Date.now() - YEAR, Date.now() - YEAR, old.id]);
  await call(beta, ben.id, 'Ann');
  assert.strictEqual((await latest(ben)).note, 'Long ago');
  const today = await offer(ann, 'Ben', { give: [named(bolt)], note: 'Today' });
  await call(beta, ben.id, 'Ann');
  assert.strictEqual((await latest(ben)).note, 'Today');
  for (const { id } of [old, today]) await alpha.trading.cancel(ann.id, id);
  await call(beta, ben.id, 'Ann');
  const kept = [(await trades(ann)).length, (await trades(ben)).length];
  for (const it of [alpha, beta]) await it.feed.purge(Date.now() + 10 * YEAR);
  assert.deepStrictEqual([(await trades(ann)).length, (await trades(ben)).length], kept, 'ten years on, still there');

  // Cleared ones go, except where the other side still has its half to record.
  const half = await offer(ann, 'Cat', { give: [named(bolt)], note: 'Half done' });
  await alpha.trading.answer(cat.id, (await latest(cat)).id, true);
  await alpha.trading.complete(member(ann), half.id, false);
  await alpha.trading.clear(ann.id);
  await alpha.feed.purge(Date.now() + YEAR);
  const rows = await alpha.db.all(`SELECT note, hidden FROM friend_trades WHERE user_id = ? AND hidden = 1`, [ann.id]);
  assert.deepStrictEqual(rows, [{ note: 'Half done', hidden: 1 }]);
  await alpha.trading.complete(member(cat), (await latest(cat)).id, false);
  await alpha.trading.clear(ann.id);
  await alpha.trading.clear(cat.id);

  // More than a page of finished ones: what is still open is never pushed out.
  const { link_id: link } = await alpha.db.get(`SELECT link_id FROM friend_trades WHERE id = ?`, [half.id]);
  const waiting = await offer(ann, 'Cat', { give: [named(bolt)], note: 'Waiting' });
  await alpha.db.run(`UPDATE friend_trades SET changed_at = 5 WHERE id = ?`, [waiting.id]);
  const others = (await trades(ann)).length;
  for (let i = 0; i < 60; i++) {
    await alpha.db.run(`INSERT INTO friend_trades (user_id, link_id, trade_id, mine, state, at, changed_at, give, want) VALUES (?, ?, ?, 1, 'declined', 1, ?, '[]', '[]')`, [ann.id, link, `filler${i}`, 1000 + i]);
  }
  const first = await alpha.trading.list(ann.id);
  assert.deepStrictEqual([first.trades.length, first.more, first.trades.some(t => t.note === 'Waiting')], [others + 50, true, true]);
  const all = await alpha.trading.list(ann.id, '100');
  assert.deepStrictEqual([all.trades.length, all.more], [others + 60, false]);
  await alpha.db.run(`DELETE FROM friend_trades WHERE trade_id LIKE 'filler%'`);
  await alpha.trading.cancel(ann.id, waiting.id);
}

// Every question about trades and shared containers finds its rows by an index.
// What a friend's server sends is only its word (friends/trades.js). Ann reads it here as
// it would arrive from Cat.
async function testWhatTheirServerSays() {
  const link = () => alpha.db.get(`SELECT * FROM friend_links WHERE user_id = ? AND name = 'Cat'`, [ann.id]);
  const said = async (...items) => alpha.messages.applyItems(await alpha.profile.profileOf(ann.id), await link(), items, Date.now());
  const rowOf = (tradeId) => alpha.db.get(`SELECT * FROM friend_trades WHERE link_id = (SELECT id FROM friend_links WHERE user_id = ? AND name = 'Cat') AND trade_id = ?`, [ann.id, tradeId]);
  const short = (id) => rowOf(`trade-number-${id}`);
  const stateOf = async (tradeId) => { const row = await rowOf(tradeId.length > 9 ? tradeId : `trade-number-${tradeId}`); return row && `${row.state}${row.their_done ? ' done' : ''}`; };
  const clear = () => alpha.db.run(`DELETE FROM friend_trades WHERE user_id = ?`, [ann.id]);
  const theirs = (id, state, more = {}) => ({ k: 'trade', id: `trade-number-${id}`, at: Date.now() - 1000, state, want: [named(bolt)], give: [named(shock)], ...more });
  await clear();

  // A request of theirs stays unanswered, whatever follows it.
  await said(theirs('t1', 'open'));
  await said(theirs('t1', 'open', { done: true }));
  assert.strictEqual(await stateOf('t1'), 'open done');
  await said(theirs('t2', 'open'));
  await said(theirs('t2', 'cancelled'));
  await said(theirs('t2', 'cancelled', { done: true }));
  assert.strictEqual(await stateOf('t2'), 'cancelled done');
  await said(theirs('t3', 'accepted', { done: true }));
  assert.strictEqual(await stateOf('t3'), 'open done', 'first heard of as agreed: still to be answered');
  await assert.rejects(alpha.trading.complete(member(ann), (await short('t3')).id, true), /changed/);

  // An honest server sends that after this side lost its row: a yes brings it back.
  await alpha.trading.answer(ann.id, (await short('t3')).id, true);
  assert.strictEqual(await stateOf('t3'), 'accepted done');
  // We said yes and took it back, and their swap crossed that on the way: it happened.
  await said(theirs('t4', 'open'));
  await alpha.trading.answer(ann.id, (await short('t4')).id, true);
  await alpha.trading.cancel(ann.id, (await short('t4')).id);
  await said(theirs('t4', 'accepted', { done: true }));
  assert.strictEqual(await stateOf('t4'), 'accepted done');

  // However many arrive agreed, they are requests, and the limit on those holds.
  await clear();
  await said(...Array.from({ length: 60 }, (_, i) => theirs(`many${i}`, 'accepted', { done: true })));
  const { n, open } = await alpha.db.get(`SELECT COUNT(*) AS n, SUM(state = 'open') AS open FROM friend_trades WHERE user_id = ?`, [ann.id]);
  assert.deepStrictEqual([n, open], [20, 20]);
  await clear();

  // Our own request: their answers, including a no after they lost their yes.
  await offer(ann, 'Cat', { want: [named(shock)] });
  const { trade_id: id } = await alpha.db.get(`SELECT trade_id FROM friend_trades WHERE user_id = ? AND mine = 1`, [ann.id]);
  await said({ k: 'trade', id, at: Date.now(), state: 'accepted', answer: 'Yes' });
  assert.strictEqual(await stateOf(id), 'accepted');
  await said({ k: 'trade', id, at: Date.now(), state: 'declined' });
  assert.strictEqual(await stateOf(id), 'declined');
  await alpha.db.run(`UPDATE friend_trades SET state = 'accepted' WHERE trade_id = ? AND user_id = ?`, [id, ann.id]);
  await said({ k: 'trade', id, at: Date.now(), state: 'accepted', done: true });
  await said({ k: 'trade', id, at: Date.now(), state: 'declined' });
  assert.strictEqual(await stateOf(id), 'accepted done', 'but not once they have swapped');
  await clear();
  await alpha.db.run(`DELETE FROM friend_trades WHERE user_id = ?`, [cat.id]);
}

async function testQueriesUseTheirIndexes() {
  const { db } = alpha;
  const seen = new Map();
  const real = { all: db.all, get: db.get, run: db.run };
  for (const how of Object.keys(real)) db[how] = (sql, params) => { seen.set(sql, params); return real[how](sql, params); };
  try {
    await add(alpha, ann.id, bolt);
    const asked = await offer(ann, 'Cat', { give: [named(bolt)] });
    await alpha.trading.markSeen(cat.id, Date.now());
    await alpha.trading.answer(cat.id, (await latest(cat)).id, true);
    await alpha.trading.complete(member(ann), asked.id, false);
    await alpha.trading.clear(ann.id);
    const { lastID: box } = await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Box', 'Box', ?)`, [ann.id]);
    const { lastID: row } = await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)`, [box]);
    await add(alpha, ann.id, bolt, { location_id: box, compartment_id: row, position: 1000 });
    await alpha.share(ann.id, box, '');
    await alpha.share(ann.id, box, 'Again');
    await alpha.profile.save(ann.id, { opens: '["collection","storage","wishlist"]' });
    for (const ask of [{ view: 'shelves' }, { view: 'cards', of: 'collection', q: 'bo' }, { view: 'cards', of: 'trade' }, { view: 'cards', of: 'wishlist' }, { view: 'box', box }]) {
      await alpha.visit(cat.id, await linkOf(cat, 'Ann'), ask);
    }
  } finally { Object.assign(db, real); }
  const plans = [];
  for (const [sql, params] of seen) {
    if (!/^\s*(SELECT|UPDATE|DELETE)/i.test(sql) || !/friend_|collection|locations|compartments|list/.test(sql)) continue;
    const plan = (await db.all(`EXPLAIN QUERY PLAN ${sql}`, params || [])).map(step => step.detail).join(' | ');
    plans.push(sql);
    assert.ok(!/SCAN (friend_\w+|collection|locations|compartments|list_items|t|c|p|l|li)\b/.test(plan), `reads a whole table: ${sql.trim().replace(/\s+/g, ' ').slice(0, 160)}: ${plan}`);
  }
  assert.ok(plans.length > 15, 'the statements were collected');
}

(async () => {
  alpha = await server('alpha');
  beta = await server('beta');
  for (const [who, it, name] of [[ann, alpha, 'Ann'], [cat, alpha, 'Cat'], [ben, beta, 'Ben']]) {
    Object.assign(who, { it, id: await user(it, name.toLowerCase()) });
    await turnOn(it, who.id, name);
  }
  bolt = await card(alpha, 'Bolt');
  shock = await card(alpha, 'Shock');
  await card(beta, 'Bolt', { ...bolt });
  await card(beta, 'Shock', { ...shock });
  await alpha.people.ask(cat.id, ann.id);
  await alpha.people.ask(ann.id, cat.id);
  await beta.people.useCode(ben.id, (await alpha.people.invite(ann.id)).code);
  await call(beta, ben.id, 'Ann');
  await net.run('friendstrades', [
    testOnOneServer, testBetweenServers, testWordsThatCross, testWhatCannotBeOffered, testACounterOffer, testAGradedCard, testOldAndFinishedOnes, testNobodyIsBothered, testWhatTheirServerSays, testQueriesUseTheirIndexes,
  ]);
})();
