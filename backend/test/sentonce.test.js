// A change sent twice under one key is made once (src/middleware/sentOnce.js), and the
// second gets the first's answer: what lets the app send again what it made without a
// connection when it cannot know whether it arrived.
const path = require('path');
const os = require('os');
const fs = require('fs');

const DB_FILE = path.join(os.tmpdir(), `bindarr-sentonce-${process.pid}.db`);
process.env.DB_PATH = DB_FILE;
process.env.SENT_ONCE_GIVE_UP_MS = '150';

const assert = require('assert');
const express = require('express');
const db = require('../src/db');
const { sentOnce, purgeSentChanges, HEADER, BACK } = require('../src/middleware/sentOnce');

async function main() {
  await db.initDb();
  const users = [];
  for (const name of ['ana', 'ben']) users.push((await db.run(`INSERT INTO users (username, password_hash, share_token) VALUES (?, 'x', ?)`, [name, name])).lastID);

  let made = 0;
  let refuse = false;
  let hold = null;
  const app = express();
  app.use((req, res, next) => { req.user = { id: users[Number(req.get('x-user') || 0)] }; next(); });
  app.use(sentOnce);
  app.post('/make', async (req, res) => {
    if (refuse) return res.status(400).json({ error: 'no' });
    made++;
    if (hold) await hold;
    return res.status(201).json({ made });
  });
  app.post('/drop', (req) => { made++; req.socket.destroy(); });
  let late = null;
  app.post('/slow', async (req, res) => { made++; req.socket.destroy(); await late; res.status(201).json({ made }); });
  const server = await new Promise(done => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
  const post = async (key, { user = 0, to = '/make', back = false } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${to}`, { method: 'POST', headers: { 'x-user': String(user), ...(key ? { [HEADER]: key } : {}), ...(back ? { [BACK]: '1' } : {}) } });
    return [res.status, await res.json()];
  };

  try {
    assert.deepStrictEqual(await post('key-0001'), [201, { made: 1 }]);
    assert.deepStrictEqual(await post('key-0001'), [201, { made: 1 }], 'the same key gets the same answer');
    assert.strictEqual(made, 1);
    assert.deepStrictEqual(await post('key-0001', { user: 1 }), [201, { made: 2 }], "a key is one account's own");
    await post(null);
    await post(null);
    assert.strictEqual(made, 4, 'without a key every request counts');
    assert.strictEqual((await post('no spaces!'))[0], 400);

    refuse = true;
    assert.strictEqual((await post('key-0002'))[0], 400);
    refuse = false;
    assert.deepStrictEqual(await post('key-0002'), [201, { made: 5 }], 'one that was refused may go again');

    let release;
    hold = new Promise(done => { release = done; });
    const first = post('key-0003');
    while (made < 6) await new Promise(r => setTimeout(r, 5));
    const [status, body] = await post('key-0003');
    assert.deepStrictEqual([status, body.code], [409, 'change_running']);
    release();
    hold = null;
    assert.deepStrictEqual(await first, [201, { made: 6 }]);

    await assert.rejects(post('key-0004', { to: '/drop' }));
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual((await post('key-0004'))[1].code, 'change_running', 'it may still be answered');
    await new Promise(r => setTimeout(r, 200));
    const [again, said] = await post('key-0004');
    assert.deepStrictEqual([again, said.code], [409, 'change_unsure'], 'one that broke off half way is not made again');
    assert.strictEqual(made, 7);

    // Taken back: one that never arrived is never made, one that did is told of.
    assert.deepStrictEqual(await post('key-0005', { back: true }), [200, { made: false }]);
    assert.strictEqual((await post('key-0005'))[0], 410);
    assert.deepStrictEqual(await post('key-0005', { back: true }), [200, { made: false }]);
    assert.deepStrictEqual(await post('key-0001', { back: true }), [200, { made: true, answer: { made: 1 } }]);
    assert.strictEqual(made, 7);

    await db.run(`UPDATE sent_changes SET created_at = DATETIME('now', '-91 days') WHERE change_key = 'key-0001'`);
    // The connection drops while the change is being made: wait, it is not lost.
    let finish;
    late = new Promise(resolve => { finish = resolve; });
    await assert.rejects(post('key-slow', { to: '/slow' }));
    await new Promise(resolve => setTimeout(resolve, 30));
    const busy = await post('key-slow', { to: '/slow' });
    assert.deepStrictEqual([busy[0], busy[1].code], [409, 'change_running'], 'it is still being made');
    finish();
    await new Promise(resolve => setTimeout(resolve, 60));
    const [code, { made: once }] = await post('key-slow', { to: '/slow' });
    assert.deepStrictEqual([code, once], [201, made], 'and then its answer is there');

    await purgeSentChanges();
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM sent_changes WHERE change_key = 'key-0001'`)).n, 0);
    assert.ok((await db.get(`SELECT COUNT(*) AS n FROM sent_changes`)).n >= 3);
    console.log('sentonce.test.js OK');
  } finally {
    server.closeAllConnections();
    server.close();
    await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
    for (const end of ['', '-wal', '-shm']) fs.rmSync(DB_FILE + end, { force: true });
  }
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
