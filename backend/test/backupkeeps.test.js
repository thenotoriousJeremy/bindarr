// What a restore keeps besides the rows: binder page artwork (files included),
// the copies a taken-out deck holds, and nothing in the trash that an Undo could
// add a second time.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-backupkeeps-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');

const express = require('express');
const sharp = require('sharp');
const db = require('../src/db');
const store = require('../src/utils/binderArtStore');
const { trashEntries, restoreBatch } = require('../src/utils/collectionTrash');

let server;
let base;
async function call(user, method, url, body, type) {
  const res = await fetch(base + url, {
    method,
    headers: { 'x-user': String(user), 'Content-Type': type || 'application/json' },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const backupOf = async (user) => (await call(user, 'GET', '/api/backup')).body;
const restore = async (user, backup) => {
  const res = await call(user, 'POST', '/api/backup/restore', { backup });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  return res.body;
};

const layersOf = (user) => db.all(
  `SELECT loc.name AS place, c.idx, a.id AS artwork_id, l.x_mm, l.mask
     FROM binder_art_layers l JOIN binder_artwork a ON a.id = l.artwork_id
     JOIN compartments c ON c.id = l.compartment_id JOIN locations loc ON loc.id = c.location_id
    WHERE l.user_id = ? ORDER BY loc.name, c.idx`, [user]);
const heldBy = (user) => db.all(
  `SELECT d.name, d.checked_out, c.card_id FROM decks d
     LEFT JOIN deck_allocations a ON a.deck_id = d.id LEFT JOIN collection c ON c.id = a.entry_id
    WHERE d.user_id = ? ORDER BY d.name, c.card_id`, [user]);

async function main() {
  await db.initDb();
  const mkUser = async (name) => (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'admin', ?)`, [name, `share-${name}`])).lastID;
  const alice = await mkUser('alice');
  const bob = await mkUser('bob');

  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use((req, res, next) => { req.user = { id: Number(req.headers['x-user']), role: 'admin' }; next(); });
  app.use('/api', require('../src/routes/binderArt'));
  app.use('/api', require('../src/routes/backup'));
  server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.run(`INSERT INTO card_cache (id, name, game) VALUES ('c1', 'One', 'mtg'), ('c2', 'Two', 'mtg')`);
  const binder = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Art binder', 'Binder', ?)`, [alice])).lastID;
  const page = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)`, [binder])).lastID;
  const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c00' } }).png().toBuffer();
  const artId = (await call(alice, 'POST', '/api/binder-art', png, 'image/png')).body.artwork.id;
  const placed = await call(alice, 'PUT', `/api/compartments/${page}/binder-art`,
    { artwork_id: artId, x_mm: 5, y_mm: 6, width_mm: 100, mask: [{ side: 'left', row: 0, col: 0 }] });
  assert.strictEqual(placed.status, 200, JSON.stringify(placed.body));

  const copy = async (cardId) => (await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, game) VALUES (?, ?, 1, 'mtg')`, [cardId, alice])).lastID;
  const one = await copy('c1');
  await copy('c2');
  const deck = (await db.run(
    `INSERT INTO decks (user_id, name, game, checked_out, checked_out_at) VALUES (?, 'Out', 'mtg', 1, CURRENT_TIMESTAMP)`, [alice])).lastID;
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, 'c1', 1)`, [deck]);
  await db.run(`INSERT INTO deck_allocations (entry_id, deck_id, card_id) VALUES (?, ?, 'c1')`, [one, deck]);

  const backup = await backupOf(alice);
  assert.strictEqual(backup.data.binder_art_layers.length, 1);
  assert.ok(backup.data.binder_artwork[0].data, 'the picture itself is in the file');
  const before = await layersOf(alice);

  // --- the same account: the layer comes back on its page, the file is the same one ---
  const spare = await copy('c2');
  const gone = await trashEntries([spare], alice);
  const thing = (await db.run(`INSERT INTO notes (user_id, title, body) VALUES (?, 'n', '')`, [alice])).lastID;
  await require('../src/utils/thingTrash').trashThing('note', thing, alice);
  let answer = await restore(alice, backup);
  assert.strictEqual(answer.art_missing, undefined);
  assert.deepStrictEqual(await layersOf(alice), before);
  assert.deepStrictEqual(await heldBy(alice), [{ name: 'Out', checked_out: 1, card_id: 'c1' }]);
  for (const table of ['collection_trash', 'trash_items']) {
    assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, [alice])).n, 0, `${table} emptied`);
  }
  assert.strictEqual((await restoreBatch(gone.batchId, alice)).found, false);
  console.log('PASS: a restore keeps artwork and taken-out copies, and empties the trash');

  // --- another account (or server): the picture comes out of the file ---
  answer = await restore(bob, backup);
  assert.strictEqual(answer.art_missing, undefined);
  const [moved] = await layersOf(bob);
  assert.notStrictEqual(moved.artwork_id, artId);
  assert.ok(store.resolve(bob, moved.artwork_id), 'written as a file of his own');
  assert.strictEqual((await heldBy(bob))[0].card_id, 'c1');

  // A file's picture and layer are checked as an upload is.
  const bad = JSON.parse(JSON.stringify(backup));
  bad.data.binder_artwork[0] = { ...bad.data.binder_artwork[0], id: 999, data: Buffer.from('not a picture').toString('base64') };
  bad.data.binder_art_layers[0].artwork_id = 999;
  answer = await restore(bob, bad);
  assert.strictEqual(answer.art_missing, 1);
  assert.deepStrictEqual(await layersOf(bob), []);
  console.log('PASS: artwork moves to another account, and a bad picture is left out');

  // --- a backup from before these were in it ---
  const old = JSON.parse(JSON.stringify(backup));
  delete old.data.binder_artwork;
  delete old.data.binder_art_layers;
  // A deck whose copies did not come back is not out, also with its holdings in the file.
  const lost = JSON.parse(JSON.stringify(old));
  lost.data.decks.push({ id: 901, name: 'Lost', game: 'mtg', checked_out: 1 });
  lost.data.deck_allocations.push({ id: 9001, deck_id: 901, entry_id: 987654, card_id: 'c1' });
  await restore(alice, lost);
  assert.deepStrictEqual((await heldBy(alice)).map(d => [d.name, d.checked_out]), [['Lost', 0], ['Out', 1]]);

  delete old.data.deck_allocations;
  old.data.decks.push({ id: 900, name: 'Nothing left', game: 'mtg', checked_out: 1 });
  old.data.deck_cards.push({ deck_id: 900, card_id: 'c1', quantity: 1 });
  answer = await restore(alice, old);
  assert.strictEqual(answer.art_missing, undefined);
  assert.deepStrictEqual(await layersOf(alice), before, 'artwork already here stays on the page of the same name');
  assert.deepStrictEqual(await heldBy(alice), [
    { name: 'Nothing left', checked_out: 0, card_id: null },
    { name: 'Out', checked_out: 1, card_id: 'c1' },
  ], 'a deck takes free copies again, or is returned');

  // No page to go back to: said, not dropped silently.
  old.data.locations[0].name = 'Renamed';
  assert.strictEqual((await restore(alice, old)).art_missing, 1);
  console.log('PASS: an older backup keeps what it can');
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => {
    if (server && server.listening) await new Promise(r => server.close(r));
    await new Promise(r => { try { db.dbConnection.close(() => r()); } catch { r(); } });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* best effort */ }
  });
