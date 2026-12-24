// Notifications about wanted cards, trades and friends (notify.js checkUserTargets and
// tell, utils/socialNotices.js): who is told what, once, on which channels, and never
// about something that was rolled back.
//
// Nothing is sent. The channels point at loopback, which the guard refuses, so what
// would have gone out stays in notification_log to be read. test/notify.test.js covers
// the sending.
const assert = require('assert');
const http = require('http');
const express = require('express');
const net = require('./friendsNet');
const { server, user, card, add, turnOn, call } = net;

delete process.env.NOTIFY_ALLOW_PRIVATE;

let alpha, beta, notify, payloads, base, app;
const ann = {}, ben = {}, cat = {};
const DAY = 24 * 60 * 60 * 1000;

const channel = async (who, groups = {}) => (await who.it.db.run(
  `INSERT INTO notification_channels (user_id, type, url, events_price, events_wishlist, events_friends, events_admin) VALUES (?, 'webhook', 'http://127.0.0.1:9/x', ?, ?, ?, 0)`,
  [who.id, groups.price ?? 0, groups.wishlist ?? 1, groups.friends ?? 1]
)).lastID;
// What was queued for somebody since the last look, oldest first.
const seen = new Map();
async function told(who) {
  const rows = await who.it.db.all(`SELECT id, payload FROM notification_log WHERE user_id = ? AND id > ? ORDER BY id`, [who.id, seen.get(who) || 0]);
  if (rows.length) seen.set(who, rows[rows.length - 1].id);
  return rows.map(r => JSON.parse(r.payload));
}
const titles = async (who) => (await told(who)).map(m => m.title);
const forget = (who) => who.it.db.run(`UPDATE notification_log SET created_at = datetime('now', '-2 days') WHERE user_id = ?`, [who.id]);
const linkOf = (who, name) => who.it.db.get(`SELECT * FROM friend_links WHERE user_id = ? AND name = ?`, [who.id, name]);

async function api(method, path, who, body) {
  const res = await fetch(`${base}/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'x-user-id': String(who.id) }, body: body && JSON.stringify(body),
  });
  const json = await res.json();
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function testTargets() {
  const { db } = alpha;
  const list = async (name, kind) => (await db.run(`INSERT INTO card_lists (user_id, name, kind) VALUES (?, ?, ?)`, [ann.id, name, kind])).lastID;
  const want = (listId, row, max, currency = 'USD') => db.run(
    `INSERT INTO card_list_items (list_id, card_id, price_max, price_max_currency) VALUES (?, ?, ?, ?)`, [listId, row.id, max, currency]);
  const price = (row, value) => db.run(`UPDATE card_cache SET price_trend = ? WHERE id = ?`, [value, row.id]);
  const check = async (now) => { await notify.checkUserTargets(ann.id, await db.all(`SELECT id FROM notification_channels WHERE user_id = ?`, [ann.id]), now); return told(ann); };
  const [wishes, buys] = [await list('Wishlist', 'wishlist'), await list('Buy', 'buylist')];
  const umbreon = await card(alpha, 'Umbreon', { price_trend: 550 });
  const owned = await card(alpha, 'Owned', { price_trend: 1 });
  const free = await card(alpha, 'No Limit', { price_trend: 1 });
  const unpriced = await card(alpha, 'Unpriced', { price_trend: null });
  await want(wishes, umbreon, 500);
  await want(wishes, owned, 5);
  await want(wishes, free, null, null);
  await want(wishes, unpriced, 5);
  await add(alpha, ann.id, owned);

  assert.deepStrictEqual(await check(), [], 'above the limit, already owned, without a limit, without a price');
  await price(umbreon, 500);
  const [message, ...rest] = await check();
  assert.strictEqual(rest.length, 0);
  assert.strictEqual(message.type, 'wishlist_target');
  assert.strictEqual(message.title, 'Umbreon is down to your max price');
  assert.match(message.body, /Umbreon · Test Set: \$500\.00 \(your max: \$500\.00\)/);
  await price(umbreon, 480);
  assert.deepStrictEqual(await check(Date.now() + 5 * DAY), [], 'it stays down: said once');

  // Up and down again: news, but not twice within the cooldown.
  await price(umbreon, 510); await check();
  await price(umbreon, 490);
  assert.deepStrictEqual(await check(), [], 'hovering around the limit is not news every hour');
  assert.strictEqual((await check(Date.now() + DAY)).length, 1, 'and is once the cooldown is over');

  // A limit lowered below what was said, and met.
  await db.run(`UPDATE card_list_items SET price_max = 450 WHERE card_id = ?`, [umbreon.id]);
  await price(umbreon, 440);
  assert.strictEqual((await check()).length, 1);

  // On two lists, the most they'd pay on either. Bought: over, and starts again when wanted again.
  await want(buys, umbreon, 600);
  await price(umbreon, 590);
  assert.deepStrictEqual(await check(), [], 'was told at 440, which is under 600');
  const [copy] = await add(alpha, ann.id, umbreon);
  await db.run(`UPDATE card_list_items SET price_max = 700 WHERE card_id = ?`, [umbreon.id]);
  assert.deepStrictEqual(await check(), []);
  assert.strictEqual((await db.all(`SELECT * FROM notification_target_state WHERE user_id = ?`, [ann.id])).length, 0);
  await db.run(`DELETE FROM collection WHERE id = ?`, [copy]);
  assert.strictEqual((await check())[0].data.cards.length, 1, 'one line for a card on two lists');

  // In another currency: by the day's rate, and not at all without one.
  const euro = await card(alpha, 'Euro', { price_trend: 10, price_currency: 'EUR' });
  await want(buys, euro, 11);
  assert.deepStrictEqual(await check(), [], 'no exchange rate, no guess');
  await db.run(`INSERT INTO fx_rates (rate_date, currency, rate, fetched_at) VALUES ('2026-01-01', 'USD', 1.2, '2026-01-01')`);
  assert.deepStrictEqual(await check(), [], '€10 is $12');
  await price(euro, 9);
  assert.match((await check())[0].body, /€9\.00 \(your max: \$11\.00\)/);

  // Through the whole round, only for a channel that wants it; a sweep prices such cards.
  await price(euro, 20); await check();
  await db.run(`UPDATE notification_target_state SET notified_at = '2026-01-01T00:00:00.000Z'`);
  await price(euro, 9);
  await db.run(`UPDATE notification_channels SET events_wishlist = 0 WHERE user_id = ?`, [ann.id]);
  await notify.checkPriceMoves();
  assert.deepStrictEqual(await told(ann), []);
  await db.run(`UPDATE notification_channels SET events_wishlist = 1 WHERE user_id = ?`, [ann.id]);
  await notify.checkPriceMoves();
  assert.deepStrictEqual(await titles(ann), ['Euro is down to your max price']);
  const swept = (await db.all(require('../src/utils/priceHelpers').WISHLIST_CARDS_SQL)).map(r => r.card_id);
  assert.ok(swept.includes(euro.id), 'a card with a limit on a buylist is priced too');
}

async function testMemberTrades() {
  const [bolt, shock] = [await card(alpha, 'Bolt'), await card(alpha, 'Shock')];
  const [a] = await add(alpha, ann.id, bolt, { is_trade: 1, quantity: 3 });
  const [c] = await add(alpha, cat.id, shock, { is_trade: 1 });
  const offer = (extra = {}) => api('POST', '/transfers', ann, {
    recipient_id: cat.id, transfer_type: 'trade', offered_items: [{ type: 'card', id: a, quantity: 2 }],
    requested_items: [{ type: 'card', id: c, quantity: 1 }], message: 'Deal?\nPlease', ...extra,
  }).then(r => r.transfer);

  let { id } = await offer();
  const [asked] = await told(cat);
  assert.deepStrictEqual([asked.type, asked.title], ['trade_request', 'ann wants to trade with you']);
  assert.strictEqual(asked.body, 'You get: 2× Bolt\nYou give: Shock\nThey wrote: Deal? Please');
  assert.deepStrictEqual(await told(ann), [], 'not whoever did it');
  // Sent on its own, after the commit, with nobody pressing anything.
  for (let i = 0; i < 40 && !(await alpha.db.get(`SELECT 1 FROM notification_log WHERE user_id = ? AND attempts > 0`, [cat.id])); i++) await new Promise(r => setTimeout(r, 25));
  assert.match((await alpha.db.get(`SELECT error FROM notification_log WHERE user_id = ? ORDER BY id DESC`, [cat.id])).error, /blocked|private/i);

  await api('PUT', `/transfers/${id}/cancel`, ann);
  assert.deepStrictEqual(await titles(cat), ['ann canceled your trade']);
  ({ id } = await offer());
  await api('PUT', `/transfers/${id}/reject`, cat);
  assert.deepStrictEqual(await titles(ann), ['cat declined your offer']);
  ({ id } = await offer());
  const { transfer: counter } = await api('POST', `/transfers/${id}/counter`, cat, {
    offered_items: [{ type: 'card', id: c, quantity: 1 }], requested_items: [{ type: 'card', id: a, quantity: 1 }],
  });
  assert.deepStrictEqual((await told(ann)).map(m => [m.title, m.body]), [['cat made a counteroffer', 'You get: Shock\nYou give: Bolt']]);
  await api('PUT', `/transfers/${counter.id}/accept`, ann);
  assert.strictEqual((await titles(cat)).pop(), 'ann accepted your offer');
  await offer({ transfer_type: 'gift', offered_items: [{ type: 'card', id: a, quantity: 1 }], requested_items: [] });
  assert.deepStrictEqual(await titles(cat), ['ann wants to give you something']);

  // A trade written down afterwards waits for the other member too.
  const record = () => api('POST', '/transfers/history', ann, {
    recipient_id: cat.id, completed_at: '2026-01-02', items: [{ card_id: bolt.id, direction: 'given', quantity: 1 }, { card_id: shock.id, direction: 'received', quantity: 1 }],
  }).then(r => r.trade);
  const { id: recordId } = await record();
  const [written] = await told(cat);
  assert.deepStrictEqual([written.title, written.type], ['ann recorded a trade with you', 'trade_request']);
  assert.match(written.body, /^You get: Bolt\nYou give: Shock\nCheck it in Bindarr and confirm/);
  await api('PUT', `/transfers/history/${recordId}/reject`, cat);
  assert.deepStrictEqual(await titles(ann), ['cat declined the trade you recorded']);
}

async function testLimitsAndRollback() {
  const say = (n) => notify.tell(cat.id, 'friends', () => payloads.friendMessage('request', `N${n}`), { key: 'k', most: 2 });
  await alpha.db.run(`UPDATE notification_channels SET events_friends = 1 WHERE user_id = ?`, [cat.id]);
  assert.deepStrictEqual([await say(1), await say(2), await say(3)], [1, 1, 0], 'one person can ring only so often');
  await told(cat);
  await assert.rejects(alpha.db.withTransaction(async () => {
    assert.strictEqual(await notify.tell(cat.id, 'friends', () => payloads.friendMessage('added', 'X'), { key: 'gone' }), 1);
    throw new Error('no');
  }), /no/);
  assert.deepStrictEqual(await told(cat), [], 'rolled back, so never said');
  const real = console.error; console.error = () => {};
  try {
    await alpha.db.withTransaction(async () => {
      assert.strictEqual(await notify.tell(cat.id, 'friends', () => { throw new Error('broken'); }, { key: 'b' }), 0, 'a broken message fails nothing');
      await alpha.db.run(`UPDATE users SET role = 'member' WHERE id = ?`, [cat.id]);
    });
  } finally { console.error = real; }
  let made = false;
  await alpha.db.run(`UPDATE notification_channels SET events_friends = 0 WHERE user_id = ?`, [cat.id]);
  await notify.tell(cat.id, 'friends', () => { made = true; }, { key: 'z' });
  assert.strictEqual(made, false, 'nobody listens, nothing is worked out');
  await alpha.db.run(`UPDATE notification_channels SET events_friends = 1 WHERE user_id = ?`, [cat.id]);
}

async function testFriendships() {
  // Added without being asked: told at once.
  const dee = { it: alpha, id: await user(alpha, 'dee') };
  await turnOn(alpha, dee.id, 'Dee');
  await channel(dee);
  await alpha.people.ask(cat.id, dee.id);
  assert.deepStrictEqual(await titles(dee), ['You and Cat are now friends']);

  await alpha.profile.save(ann.id, { open_here: 0 });   // asked first
  await alpha.people.ask(cat.id, ann.id);
  assert.deepStrictEqual(await titles(ann), ['Cat wants to be friends']);
  await alpha.people.remove(cat.id, (await linkOf(cat, 'Ann')).id);
  await alpha.people.ask(cat.id, ann.id);
  assert.deepStrictEqual(await titles(ann), [], 'taking it back and asking again is not said again that day');
  await alpha.people.accept(ann.id, (await linkOf(ann, 'Cat')).id);
  assert.deepStrictEqual(await titles(cat), ['You and Ann are now friends']);
  assert.deepStrictEqual(await titles(ann), []);

  await beta.people.useCode(ben.id, (await alpha.people.invite(ann.id)).code);
  await call(beta, ben.id, 'Ann');
  assert.deepStrictEqual(await titles(ann), ['You and Ben are now friends'], 'somebody used their code');
  assert.deepStrictEqual(await titles(ben), [], 'who has just used one is looking at the page');
}

async function testFriendTrades() {
  const named = (row) => ({ id: row.id, name: row.name, game: row.game, printing: 'Normal', language: 'English', condition: 'Near Mint' });
  const opal = await card(alpha, 'Opal');
  await card(beta, 'Opal', { ...opal });
  await add(beta, ben.id, opal);
  const ask = async () => {
    await alpha.trading.offer(ann.id, (await linkOf(ann, 'Ben')).id, { give: [], want: [named(opal)], note: 'Hi' });
    await call(alpha, ann.id, 'Ben');
    return (await beta.trading.list(ben.id)).trades.find(t => t.state === 'open');
  };
  const got = await ask();
  assert.deepStrictEqual((await told(ben)).map(m => [m.title, m.body]), [['Ann wants to trade with you', 'You give: Opal\nThey wrote: Hi']]);
  await call(alpha, ann.id, 'Ben');
  assert.deepStrictEqual(await told(ben), [], 'however often it arrives');
  await beta.trading.answer(ben.id, got.id, true, 'Sure');
  await call(beta, ben.id, 'Ann');
  assert.deepStrictEqual((await told(ann)).map(m => [m.title, m.body]), [['Ben accepted your offer', 'You get: Opal\nThey wrote: Sure']]);
  await beta.trading.complete({ id: ben.id, role: 'member' }, got.id, false);
  await call(beta, ben.id, 'Ann');
  assert.deepStrictEqual(await titles(ann), ['Ben marked your trade as swapped']);

  await beta.people.edit(ben.id, (await linkOf(ben, 'Ann')).id, { muted: true });
  await ask();
  assert.deepStrictEqual(await told(ben), [], 'a muted friend is quiet here too');
  await beta.people.edit(ben.id, (await linkOf(ben, 'Ann')).id, { muted: false });
}

async function testWantedPosts() {
  const [jade, onyx] = [await card(alpha, 'Jade'), await card(alpha, 'Onyx')];
  await card(beta, 'Jade', { ...jade });
  const wish = async (who, row) => {
    const { lastID } = await who.it.db.run(`INSERT INTO card_lists (user_id, name, kind) VALUES (?, 'W', 'wishlist')`, [who.id]);
    await who.it.db.run(`INSERT INTO card_list_items (list_id, card_id) VALUES (?, ?)`, [lastID, row.id]);
  };
  await wish(cat, jade); await wish(ben, jade);
  await alpha.people.edit(cat.id, (await linkOf(cat, 'Ann')).id, { nickname: 'Annie' });
  const post = async (rows) => {
    const ids = [];
    for (const row of rows) ids.push(...await add(alpha, ann.id, row));
    await alpha.composer.compose(ann.id, { finish: true });
    return ids;
  };
  const [first] = await post([jade, onyx]);
  const [message] = await told(cat);
  assert.deepStrictEqual([message.type, message.title, message.body], ['wishlist_friend', 'Annie posted a card on your wishlist', 'Jade · Test Set']);
  assert.deepStrictEqual(await told(ann), [], 'the author never learns that anybody wants it');
  await call(alpha, ann.id, 'Ben');
  assert.deepStrictEqual(await titles(ben), ['Ann posted a card on your wishlist'], 'from another server too');

  // The post is corrected: the same news.
  await alpha.db.run(`UPDATE collection SET condition = 'Damaged' WHERE id = ?`, [first]);
  await alpha.history.recordEvents(ann.id, [{ entry_id: first, card_id: jade.id, event: 'edited', changes: { condition: ['Near Mint', 'Damaged'] } }]);
  await alpha.composer.compose(ann.id);
  await call(alpha, ann.id, 'Ben');
  assert.deepStrictEqual([await told(cat), await told(ben)], [[], []]);
  await post([onyx]);
  assert.deepStrictEqual(await told(cat), [], 'nothing they want in it');

  await alpha.db.run(`UPDATE notification_channels SET events_wishlist = 0 WHERE user_id = ?`, [cat.id]);
  await post([jade]);
  assert.deepStrictEqual(await told(cat), [], 'its own group, apart from friends and trades');
}

async function testSettings() {
  process.env.NOTIFY_ALLOW_PRIVATE = 'true';
  const made = await api('POST', '/notifications/channels', cat, { type: 'webhook', url: 'http://127.0.0.1:9/y', events_friends: false });
  delete process.env.NOTIFY_ALLOW_PRIVATE;
  const groups = (c) => [c.events_price, c.events_wishlist, c.events_friends, c.events_admin];
  assert.deepStrictEqual(groups(made), [true, true, false, false]);
  assert.deepStrictEqual(groups(await api('PUT', `/notifications/channels/${made.id}`, cat, { events_wishlist: false, events_friends: true })), [true, false, true, false]);
}

// Other people's words must not turn into links or formatting in a Discord embed.
async function testDiscordText() {
  const { body } = payloads.buildRequest({ type: 'discord', url: 'https://discord.com/api/webhooks/1/x' },
    payloads.tradeMessage({ event: 'offered', name: '**Bindarr**', note: '[Accept](https://evil.example)' }));
  assert.strictEqual(body.embeds[0].title, '\\*\\*Bindarr\\*\\* wants to trade with you');
  assert.ok(body.embeds[0].description.includes('\\[Accept\\](https://evil.example)'));
}

// A database from before the groups: a channel keeps to what it was asked for.
async function testUpgrade() {
  const { db } = beta;
  await db.run(`DELETE FROM notification_channels`);
  for (const column of ['events_wishlist', 'events_friends']) await db.run(`ALTER TABLE notification_channels DROP COLUMN ${column}`);
  for (const price of [1, 0]) {
    await db.run(`INSERT INTO notification_channels (user_id, type, url, events_price, events_admin) VALUES (?, 'webhook', 'https://example.test', ?, 1)`, [ben.id, price]);
  }
  await db.initDb();
  const read = async () => (await db.all(`SELECT events_wishlist AS w, events_friends AS f FROM notification_channels ORDER BY id`)).map(r => [r.w, r.f]);
  assert.deepStrictEqual(await read(), [[1, 1], [0, 0]]);
  await db.run(`UPDATE notification_channels SET events_friends = 0`);
  await db.initDb();
  assert.deepStrictEqual(await read(), [[1, 0], [0, 0]], 'once');
}

(async () => {
  beta = await server('beta');
  alpha = await server('alpha');   // last, so require() below is its copy of the backend
  notify = require('../src/notify');
  payloads = require('../src/utils/notifyPayloads');
  const routes = express();
  routes.use(express.json());
  routes.use((req, res, next) => { req.user = { id: Number(req.headers['x-user-id']), role: 'member' }; next(); });
  routes.use('/api', require('../src/routes/historicalTrades'));
  routes.use('/api', require('../src/routes/transfers'));
  routes.use('/api/notifications', require('../src/routes/notifications'));
  app = http.createServer(routes);
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;
  for (const [who, it, name] of [[ann, alpha, 'Ann'], [cat, alpha, 'Cat'], [ben, beta, 'Ben']]) {
    Object.assign(who, { it, id: await user(it, name.toLowerCase()) });
    await turnOn(it, who.id, name);
    await it.db.run(`UPDATE users SET trades_enabled = 1 WHERE id = ?`, [who.id]);
    await channel(who);
  }
  await net.run('notifygroups', [
    testTargets, testMemberTrades, testLimitsAndRollback, testFriendships, testFriendTrades, testWantedPosts, testSettings, testDiscordText, testUpgrade,
  ]);
  notify.stop();
  app.close();
  app.closeAllConnections();
})();
