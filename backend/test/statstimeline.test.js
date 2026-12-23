// GET /api/stats/history?detail=1, what the Dashboard draws: the last point is
// Net Worth, a foil follows its card's recorded movement, and the change shown
// (price movement plus cards added) is exactly what the line rose.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-statstimeline-${process.pid}.db`);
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
  const base = await startApp(userId);
  const get = async (url) => (await fetch(`${base}/api${url}`)).json();
  const card = (id, game, price, holo = null) => db.run(
    `INSERT INTO card_cache (id, name, game, price_trend, price_holofoil) VALUES (?, ?, ?, ?, ?)`, [id, id, game, price, holo]);
  const own = (id, game, addedDaysAgo, extra = {}) => db.run(
    `INSERT INTO collection (card_id, user_id, quantity, game, added_at, printing, market_value, grader) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, userId, extra.quantity ?? 1, game, at(addedDaysAgo), extra.printing ?? 'Normal', extra.market_value ?? null, extra.grader ?? 'Raw']);
  const point = (id, price, daysAgo) => db.run(
    `INSERT INTO price_history (card_id, price, currency, recorded_at) VALUES (?, ?, 'USD', ?)`, [id, price, at(daysAgo)]);

  // With no history at all: flat, no start date to name.
  await card('quiet', 'lorcana', 4); await own('quiet', 'lorcana', 500);
  let t = await get('/stats/history?detail=1&period=7d&game=lorcana');
  assert.strictEqual(t.recordedSince, null);
  assert.deepStrictEqual(t.change, { price: 0, percent: 0, added: 0, addedCopies: 0 });
  assert.ok(t.points.every(p => p.value === 4));

  // A foil worth 30 whose card's recorded price went from 8 to 10: it was worth 24.
  await card('foil', 'pokemon', 10, 30); await own('foil', 'pokemon', 500, { printing: 'Holofoil' });
  await point('foil', 8, 5.5);
  await point('foil', 10, 2.5);
  // Two copies added inside the window, of a card that then rose from 40 to 50.
  await card('fresh', 'pokemon', 50); await own('fresh', 'pokemon', 3.5, { quantity: 2 });
  await point('fresh', 40, 5.5);
  await point('fresh', 50, 1.5);
  // A slab holds its own value.
  await card('slab', 'pokemon', 2); await own('slab', 'pokemon', 500, { market_value: 100, grader: 'PSA' });
  await point('slab', 1, 5.5);
  await point('slab', 2, 2.5);

  t = await get('/stats/history?detail=1&period=7d&game=pokemon');
  // 8 points, 7 days ago to now.
  assert.deepStrictEqual(t.points.map(p => p.value), [124, 124, 124, 124, 204, 210, 230, 230]);
  assert.strictEqual(Math.round((Date.parse(t.points[7].at) - Date.parse(t.points[0].at)) / DAY), 7);
  const { summary } = await get('/stats?game=pokemon');
  assert.strictEqual(t.points[7].value, summary.totalValue, 'the chart ends on Net Worth');
  // Foil +6, fresh +20 since it was added (80 then 100).
  assert.deepStrictEqual(t.change, { price: 26, percent: 12.7, added: 80, addedCopies: 2 });
  assert.strictEqual(t.change.price + t.change.added, t.points[7].value - t.points[0].value);
  // History began inside the range, so there is a date to say "since".
  assert.ok(Date.parse(t.recordedSince) > Date.parse(t.points[0].at), t.recordedSince);

  // Every period reaches back as far as its name says.
  for (const [period, days] of [['30d', 30], ['1y', 365], ['5y', 1826]]) {
    const { points } = await get(`/stats/history?detail=1&period=${period}`);
    assert.strictEqual(Math.round((Date.parse(points.at(-1).at) - Date.parse(points[0].at)) / DAY), days, period);
    assert.strictEqual(points.at(-1).value, (await get('/stats')).summary.totalValue, period);
  }

  // The bare array other clients read is as it was.
  const bare = await get('/stats/history?period=7d');
  assert.ok(Array.isArray(bare) && bare.length === 7 && 'date' in bare[0]);

  console.log('statstimeline ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
