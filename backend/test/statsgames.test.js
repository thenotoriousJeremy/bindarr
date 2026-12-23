// GET /api/stats/games, what the Dashboard shows of each game while the app is in All
// games: the rows add up to what /stats reports for the same games, a game's change is
// how far prices moved it, and ?games= leaves the games out that are switched off.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-statsgames-${process.pid}.db`);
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

const DAY = 24 * 60 * 60 * 1000;
const at = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString().replace('T', ' ').slice(0, 23);
let server;

async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  remove();
}

function startApp(userId) {
  const app = express();
  app.use((req, res, next) => { req.user = { id: userId, role: 'member' }; next(); });
  app.use('/api', require('../src/routes/stats'));
  return new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`));
  });
}

async function main() {
  await db.initDb();
  const member = async (name) => (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`, [name, `tok-${name}`])).lastID;
  const me = await member('me');
  const other = await member('other');
  const base = await startApp(me);
  const get = async (url) => {
    const res = await fetch(base + url);
    return { status: res.status, body: await res.json() };
  };
  const card = (id, game, price, currency = 'USD') => db.run(
    `INSERT INTO card_cache (id, name, game, price_trend, price_currency) VALUES (?, ?, ?, ?, ?)`, [id, id, game, price, currency]);
  const own = (id, game, { user = me, quantity = 1, days = 500, place = null, list = 'collection' } = {}) => db.run(
    `INSERT INTO collection (card_id, user_id, quantity, game, added_at, location_id, list_type) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, user, quantity, game, at(days), place, list]);
  const recorded = (id, price, daysAgo) => db.run(
    `INSERT INTO price_history (card_id, price, currency, recorded_at) VALUES (?, ?, 'USD', ?)`, [id, price, at(daysAgo)]);

  // Nothing owned: nothing to compare.
  assert.deepStrictEqual((await get('/stats/games')).body.games, []);

  const box = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Box', 'Box', ?)`, [me])).lastID;
  await card('poke-a', 'pokemon', 10); await own('poke-a', 'pokemon', { quantity: 3, place: box });
  await card('poke-b', 'pokemon', 5); await own('poke-b', 'pokemon', { quantity: 2 });
  await recorded('poke-a', 8, 60); await recorded('poke-a', 10, 10);
  await card('magic', 'mtg', 100); await own('magic', 'mtg');
  await recorded('magic', 120, 60); await recorded('magic', 100, 5);
  // Bought within the month, and unchanged since: worth something, moved by nothing.
  await card('new', 'mtg', 7); await own('new', 'mtg', { days: 3 });
  await recorded('new', 7, 2);
  await card('ink', 'lorcana', 4); await own('ink', 'lorcana', { quantity: 5 });
  // Neither the wishlist nor anyone else's.
  await own('ink', 'lorcana', { list: 'wishlist', quantity: 9 });
  await own('magic', 'mtg', { user: other, quantity: 50 });

  const all = await get('/stats/games?currency=USD');
  assert.strictEqual(all.status, 200);
  assert.strictEqual(all.body.currency, 'USD');
  assert.deepStrictEqual(all.body.games, [
    { game: 'mtg', cards: 2, value: 107, change: -20, unsorted: 2 },
    // Three copies rose from 8 to 10; the other card has no price recorded and holds.
    { game: 'pokemon', cards: 5, value: 40, change: 6, unsorted: 2 },
    // No price recorded for any of it: nothing is said, rather than "no change".
    { game: 'lorcana', cards: 5, value: 20, change: null, unsorted: 5 },
  ]);
  const { summary } = (await get('/stats?currency=USD')).body;
  const sum = (key) => all.body.games.reduce((n, g) => n + g[key], 0);
  assert.deepStrictEqual([sum('value'), sum('cards'), sum('unsorted')], [summary.totalValue, summary.totalCards, summary.unsortedCount]);

  // The games that are switched on, and the totals of just those beside them.
  const two = '?currency=USD&games=pokemon,lorcana';
  assert.deepStrictEqual((await get(`/stats/games${two}`)).body.games.map(g => g.game), ['pokemon', 'lorcana']);
  assert.strictEqual((await get(`/stats${two}`)).body.summary.totalValue, 60);
  assert.strictEqual((await get(`/stats/networth${two}`)).body.totalValue, 60);
  const line = (await get(`/stats/history${two}&detail=1&period=30d`)).body;
  assert.strictEqual(line.points.at(-1).value, 60);
  assert.strictEqual(line.change.price, 6, 'the line and the table move alike');
  // A game this install does not know has nothing in it: left out beside others, and an
  // error alone, where the answer would read as an empty collection.
  assert.deepStrictEqual((await get('/stats/games?currency=USD&games=pokemon,nope')).body.games.map(g => g.game), ['pokemon']);
  assert.strictEqual((await get('/stats/games?games=nope')).status, 400);
  assert.strictEqual((await get('/stats?games=nope')).status, 400);
  assert.strictEqual((await get('/stats/history?games=nope')).status, 400);

  // Prices in two currencies and no rate between them: the counts stand, no value does.
  await card('euro', 'riftbound', 9, 'EUR'); await own('euro', 'riftbound');
  const mixed = (await get('/stats/games?currency=USD')).body;
  assert.strictEqual(mixed.currency, null);
  assert.ok(mixed.games.length === 4 && mixed.games.every(g => g.value === null && g.change === null && g.cards > 0), JSON.stringify(mixed.games));
  // With a rate they do: 1 EUR = 1.10 USD.
  await db.run(`INSERT INTO fx_rates (rate_date, currency, rate) VALUES ('2026-11-13', 'USD', 1.1)`);
  const converted = (await get('/stats/games?currency=USD')).body;
  assert.deepStrictEqual([converted.currency, converted.converted, converted.fxDate], ['USD', true, '2026-11-13']);
  assert.strictEqual(converted.games.find(g => g.game === 'riftbound').value, 9.9);

  console.log('statsgames ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
