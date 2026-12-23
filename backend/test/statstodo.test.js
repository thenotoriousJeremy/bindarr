// GET /api/stats/todo, what Home says there is to do: the copies not put away, the offers
// that wait and the cards whose price moved this week. And what /api/stats says beside it:
// the gain over the copies with a price paid, and how far the dearest cards moved.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-statstodo-${process.pid}.db`);
const remove = () => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
  }
};
remove();
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');

const at = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().replace('T', ' ').slice(0, 19);
let server;

async function cleanup() {
  if (server) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  remove();
}

async function main() {
  await db.initDb();
  const member = async (name) => (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`, [name, `tok-${name}`])).lastID;
  const me = await member('me');
  const ana = await member('ana');
  const app = express();
  app.use((req, res, next) => { req.user = { id: me, role: 'member' }; next(); });
  app.use('/api', require('../src/routes/stats'));
  const base = await new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`));
  });
  const get = async (url) => { const res = await fetch(base + url); return { status: res.status, body: await res.json() }; };

  const nothing = (await get('/stats/todo?currency=USD')).body;
  assert.deepStrictEqual(nothing.unsorted, { count: 0, since: null });
  assert.deepStrictEqual(nothing.offers, { count: 0, latest: null });
  assert.deepStrictEqual([nothing.movers.count, nothing.movers.cards], [0, []]);

  const box = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Box', 'Box', ?)`, [me])).lastID;
  const card = async (id, game, price, before, supertype = 'Pokémon') => {
    await db.run(`INSERT INTO card_cache (id, name, game, price_trend, price_currency, supertype, set_id, set_name) VALUES (?, ?, ?, ?, 'USD', ?, ?, ?)`, [id, id, game, price, supertype, `set-${game}`, `Set ${game}`]);
    if (before == null) return;
    await db.run(`INSERT INTO price_history (card_id, price, currency, recorded_at) VALUES (?, ?, 'USD', ?)`, [id, before, at(20)]);
    await db.run(`INSERT INTO price_history (card_id, price, currency, recorded_at) VALUES (?, ?, 'USD', ?)`, [id, price, at(2)]);
  };
  const own = async (id, game, { user = me, quantity = 1, place = box, days = 100, paid = null, worth = null, list = 'collection' } = {}) => (await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, game, added_at, location_id, purchase_price, market_value, list_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, user, quantity, game, at(days), place, paid, worth, list])).lastID;

  await card('up', 'pokemon', 5, 4);
  await card('down', 'pokemon', 6, 10);
  await card('little', 'pokemon', 11, 10);   // a tenth is under a fifth
  await card('cents', 'pokemon', 0.3, 0.1);  // tripled, by twenty cents
  await card('slab', 'pokemon', 50, 20);     // has a value of its own, which did not move
  await card('trainer', 'pokemon', 1, null, 'Trainer');
  await card('magic', 'mtg', 30, 20, 'Creature');
  const ups = [await own('up', 'pokemon', { paid: 2 }), await own('up', 'pokemon', { place: null, days: 9 })];
  await own('down', 'pokemon', { place: null, days: 12, quantity: 2 });
  for (const id of ['little', 'cents', 'trainer']) await own(id, 'pokemon');
  await own('slab', 'pokemon', { worth: 400, paid: 300 });
  await own('magic', 'mtg', { place: null, days: 30 });
  await own('up', 'pokemon', { user: ana, place: null, quantity: 9 });
  await own('down', 'pokemon', { list: 'wishlist', place: null, quantity: 9 });

  let { body } = await get('/stats/todo?currency=USD&game=pokemon');
  assert.strictEqual(body.unsorted.count, 3);
  assert.strictEqual(body.unsorted.since.slice(0, 10), at(12).slice(0, 10), 'since the oldest of them');
  assert.strictEqual(body.movers.count, 2);
  assert.deepStrictEqual(body.movers.cards.map(c => [c.card_id, c.moved, c.percent, c.worth]), [['down', -4, -40, 6], ['up', 1, 25, 5]], 'the largest move first, a card once');
  assert.deepStrictEqual(body.movers.cards[1].entry_ids, ups);
  body = (await get('/stats/todo?currency=USD')).body;
  assert.deepStrictEqual([body.unsorted.count, body.movers.cards[0].card_id], [4, 'magic']);
  assert.strictEqual((await get('/stats/todo?game=nope')).status, 400);

  // An offer: who made it, what they give and what they want. Not one that was answered,
  // nor one made to somebody else.
  const offer = async (from, to, status, items) => {
    const { lastID } = await db.run(`INSERT INTO user_transfers (proposer_id, recipient_id, proposer_name, recipient_name, transfer_type, status) VALUES (?, ?, 'ana', 'me', 'trade', ?)`, [from, to, status]);
    for (const [owner, name] of items) await db.run(`INSERT INTO user_transfer_items (transfer_id, from_user_id, to_user_id, item_type, item_snapshot) VALUES (?, ?, ?, 'card', ?)`, [lastID, owner, owner === me ? ana : me, JSON.stringify({ name })]);
  };
  await offer(ana, me, 'pending', [[ana, 'Charizard'], [ana, 'Charizard'], [me, 'up']]);
  await offer(ana, me, 'rejected', [[ana, 'Mew']]);
  await offer(me, ana, 'pending', [[me, 'down']]);
  assert.deepStrictEqual((await get('/stats/todo')).body.offers, { count: 1, latest: { id: 1, from: 'ana', type: 'trade', gives: ['Charizard'], wants: ['up'] } });

  // Another currency and no rate: each card in its own.
  await card('euro', 'lorcana', 8, 4);
  await db.run(`UPDATE card_cache SET price_currency = 'EUR' WHERE id = 'euro'`);
  await db.run(`UPDATE price_history SET currency = 'EUR' WHERE card_id = 'euro'`);
  await own('euro', 'lorcana');
  const mixed = (await get('/stats/todo?currency=USD')).body.movers.cards.map(c => [c.card_id, c.moved, c.currency]);
  assert.deepStrictEqual(mixed[0], ['magic', 10, 'USD']);
  assert.deepStrictEqual(mixed.filter(c => ['euro', 'down'].includes(c[0])).sort(), [['down', -4, 'USD'], ['euro', 4, 'EUR']]);

  // The gain counts the copies with a price paid only: 5 + 400 now, for 2 + 300.
  const stats = (await get('/stats?currency=USD&game=pokemon')).body;
  assert.deepStrictEqual(stats.summary.paid, { cards: 2, worth: 405, gain: 103 });
  assert.strictEqual(stats.summary.setCount, 1);
  const moved = Object.fromEntries(stats.topValuable.map(c => [c.card_id, c.moved]));
  assert.deepStrictEqual([moved.slab, moved.little, moved.down], [null, 1, -4], 'a value of its own says nothing of a move');
  assert.ok(stats.types.some(x => x.name === 'Trainer' && x.value === 1), 'a trainer is not Colorless');

  assert.strictEqual(new Set(stats.recentAdditions.map(c => c.card_id)).size, stats.recentAdditions.length, 'a card once');
  assert.strictEqual(stats.recentAdditions[0].entry_id, ups[1], 'its newest copy');
  assert.strictEqual(stats.topValuable.filter(c => c.card_id === 'up').length, 1);

  // All time starts with the oldest copy, and a month back at least.
  const line = (await get('/stats/history?detail=1&period=all&currency=USD&game=pokemon')).body.points;
  assert.strictEqual(line[0].at.slice(0, 10), at(100).slice(0, 10));
  assert.strictEqual(line.length, 61);
  console.log('statstodo ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
