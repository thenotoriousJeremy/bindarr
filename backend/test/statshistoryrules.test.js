// The rules of the value chart's timeline (GET /api/stats/history), and that it
// reads only what the chart draws: the price at each of its points, not every
// price ever recorded.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-statshistoryrules-${process.pid}.db`);
const remove = () => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
  }
};
remove();
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';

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
  app.use((req, res, next) => { req.user = { id: userId, role: 'admin' }; next(); });
  app.use('/api', require('../src/routes/stats'));
  return new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

async function main() {
  await db.initDb();
  const { id: userId } = await db.get(`SELECT id FROM users WHERE username = 'admin'`);
  const card = (id, game, price, currency = 'USD') => db.run(
    `INSERT INTO card_cache (id, name, game, price_trend, price_currency) VALUES (?, ?, ?, ?, ?)`, [id, id, game, price, currency]);
  const own = (id, game, addedDaysAgo, extra = {}) => db.run(
    `INSERT INTO collection (card_id, user_id, quantity, game, added_at, market_value, grader, proxy) VALUES (?, ?, 1, ?, ?, ?, ?, ?)`,
    [id, userId, game, at(addedDaysAgo), extra.market_value ?? null, extra.grader ?? 'Raw', extra.proxy ?? 0]);
  const point = (id, price, daysAgo, currency = 'USD') => db.run(
    `INSERT INTO price_history (card_id, price, currency, recorded_at) VALUES (?, ?, ?, ?)`, [id, price, currency, at(daysAgo)]);

  // Each card is its own game where a figure has to be read alone.
  // carry: one price long before the 7-day window, one inside it.
  await card('carry', 'pokemon', 20); await own('carry', 'pokemon', 500);
  for (let d = 400; d > 10; d--) await point('carry', 1, d);
  await point('carry', 10, 9.5);
  await point('carry', 20, 2.5);
  // late: recording began inside the window, so its first price is carried back.
  await card('late', 'mtg', 50); await own('late', 'mtg', 500);
  await point('late', 30, 3.5);
  await point('late', 50, 1.5);
  // switched: the old points are euros and are not this card's series any more.
  await card('switched', 'lorcana', 8); await own('switched', 'lorcana', 500);
  await point('switched', 999, 20, 'EUR');
  await point('switched', 7, 3.5);
  await point('switched', 8, 1.5);
  // A slab holds its own value and a proxy is worth nothing, whatever the card did.
  await card('slab', 'riftbound', 5); await own('slab', 'riftbound', 500, { market_value: 300, grader: 'PSA' });
  await own('slab', 'riftbound', 500, { proxy: 1 });
  await point('slab', 1, 20);
  await point('slab', 5, 3.5);

  const base = await startApp(userId);
  let rowsRead = 0;
  const all = db.all;
  db.all = async (sql, params) => {
    const rows = await all(sql, params);
    if (/price_history/.test(sql)) rowsRead += rows.length;
    return rows;
  };
  const values = async (game, period = '7d') =>
    (await (await fetch(`${base}/api/stats/history?period=${period}&game=${game}`)).json()).map(p => p.value);

  // Seven points, 6 days ago to now.
  assert.deepStrictEqual(await values('pokemon'), [10, 10, 10, 10, 20, 20, 20]);
  assert.deepStrictEqual(await values('mtg'), [30, 30, 30, 30, 30, 50, 50]);
  assert.deepStrictEqual(await values('lorcana'), [7, 7, 7, 7, 7, 8, 8]);
  assert.deepStrictEqual(await values('riftbound'), [300, 300, 300, 300, 300, 300, 300]);
  assert.ok(rowsRead > 0 && rowsRead <= 4, `one row per card was read, not the history: ${rowsRead}`);

  // A copy added inside the window counts from the day it was added.
  await card('fresh', 'pokemon', 100);
  await own('fresh', 'pokemon', 2.2);
  assert.deepStrictEqual(await values('pokemon'), [10, 10, 10, 10, 120, 120, 120]);

  console.log('statshistoryrules ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
