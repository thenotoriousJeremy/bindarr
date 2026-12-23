// GET /api/stats/waiting, the numbers in the account menu: only what was sent to this
// member and is still open counts, and only their own notes.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-statswaiting-${process.pid}.db`);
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

let server;

async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  remove();
}

async function main() {
  await db.initDb();
  const member = async (name) => (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`, [name, `tok-${name}`])).lastID;
  const me = await member('me');
  const other = await member('other');

  const app = express();
  app.use((req, res, next) => { req.user = { id: me, role: 'member' }; next(); });
  app.use('/api', require('../src/routes/stats'));
  const base = await new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`));
  });
  const waiting = async () => (await fetch(`${base}/stats/waiting`)).json();

  assert.deepStrictEqual(await waiting(), { offers: 0, notes: 0 });

  const offer = (from, to, status) => db.run(
    `INSERT INTO user_transfers (proposer_id, recipient_id, proposer_name, recipient_name, transfer_type, status) VALUES (?, ?, 'a', 'b', 'trade', ?)`, [from, to, status]);
  await offer(other, me, 'pending');
  await offer(other, me, 'rejected');
  await offer(me, other, 'pending');
  const recorded = (from, to, status) => db.run(
    `INSERT INTO historical_trades (creator_id, recipient_id, status, completed_at) VALUES (?, ?, ?, '2026-01-01')`, [from, to, status]);
  await recorded(other, me, 'pending_confirmation');
  await recorded(other, me, 'confirmed');
  await recorded(me, other, 'pending_confirmation');
  for (const user of [me, me, other]) await db.run(`INSERT INTO notes (user_id, title, body) VALUES (?, 'x', '')`, [user]);

  assert.deepStrictEqual(await waiting(), { offers: 2, notes: 2 });
  console.log('PASS: statswaiting.test.js');
}

main()
  .then(cleanup)
  .catch(async (err) => { console.error('FAIL:', err); await cleanup(); process.exit(1); });
