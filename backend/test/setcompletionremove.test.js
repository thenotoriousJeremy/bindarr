// The − on the set view (POST /api/set-completion/remove, routes/setCompletion.js).
//
// The view knows cards, not the user's entry ids, so the server picks the copy:
// the card as the view counts it (same set and collector number, any language,
// either provider's id), in the finish named or any, one in no container first,
// then one no deck holds, then the newest. It goes to the trash, and its batch
// is the toast's Undo.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-setcompletionremove-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const { copiesToRemove } = require('../src/utils/setCompletion');

let server;
async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

// --- 1. The order, on plain rows ------------------------------------------------------
function testOrder() {
  const set = { id: 'sv01', name: 'Scarlet & Violet' };
  const row = (id, extra = {}) => ({ id, set_id: 'sv1', set_name: 'Scarlet & Violet', number: '1', printing: 'Normal', location_id: null, compartment_id: null, in_deck: 0, ...extra });
  const rows = [
    row(1, { location_id: 5, compartment_id: 9 }),
    row(2, { in_deck: 1 }),
    row(3),
    row(4),
    row(5, { printing: 'Reverse Holofoil' }),
    row(6, { number: '2' }),
    row(7, { list_type: 'wishlist' }),
    row(8, { set_id: 'sv2', set_name: 'Paldea Evolved' }),
  ];
  const ids = (list) => list.map(r => r.id);
  assert.deepStrictEqual(ids(copiesToRemove(rows, { set, game: 'pokemon', number: '001', printing: 'Normal' })), [4, 3, 2, 1],
    'unsorted first, then not in a deck, then newest; another number, set or a wishlist row never');
  assert.deepStrictEqual(ids(copiesToRemove(rows, { set, game: 'pokemon', number: '001' })), [5, 4, 3, 2, 1], 'any finish');
  assert.deepStrictEqual(ids(copiesToRemove(rows, { set, game: 'pokemon', number: '1', printing: 'Holofoil' })), []);
  console.log('PASS: the copy taken is the one in no container, no deck, newest');
}

async function testRoute() {
  await db.initDb();
  const alice = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('alice', 'x', 'admin', 'a')`)).lastID;
  const bob = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('bob', 'x', 'member', 'b')`)).lastID;
  const card = (id, game, setId, setName, number, language = 'English') => db.run(
    `INSERT INTO card_cache (id, name, game, language, set_id, set_name, number, price_trend) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
    [id, `Card ${id}`, game, language, setId, setName, number]
  );
  await card('mtg-tst-1', 'mtg', 'tst', 'Test Set', '1');
  await card('mtg-tst-1-ja', 'mtg', 'tst', 'Test Set', '1', 'Japanese');
  await card('mtg-tst-2', 'mtg', 'tst', 'Test Set', '2');
  await card('mtg-oth-1', 'mtg', 'oth', 'Other Set', '1');
  await card('sv1-1', 'pokemon', 'sv1', 'Scarlet & Violet', '1');
  await card('tcgdex-en-sv01-001', 'pokemon', 'sv01', 'Scarlet & Violet', '001');

  const binder = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Binder', 'Binder', ?)`, [alice])).lastID;
  const page = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)`, [binder])).lastID;
  const copy = async (cardId, { owner = alice, printing = 'Normal', filed = false } = {}) => (await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, game, location_id, compartment_id, position)
     VALUES (?, ?, 1, 'Near Mint', ?, 'English', ?, ?, ?, ?)`,
    [cardId, owner, printing, cardId.startsWith('mtg') ? 'mtg' : 'pokemon', filed ? binder : null, filed ? page : null, filed ? 1000 : 0]
  )).lastID;
  const filedNormal = await copy('mtg-tst-1', { filed: true });
  const foil = await copy('mtg-tst-1', { printing: 'Holofoil' });
  const japanese = await copy('mtg-tst-1-ja');
  const otherSet = await copy('mtg-oth-1');
  const bobs = await copy('mtg-tst-1', { owner: bob });

  let as = alice;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: as, role: 'admin' }; next(); });
  app.use('/api/collection/trash', require('../src/routes/trash'));
  app.use('/api/set-completion', require('../src/routes/setCompletion'));
  const base = await new Promise(resolve => { server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const remove = (body) => call('POST', '/api/set-completion/remove', body);
  const exists = async (id) => !!(await db.get(`SELECT 1 FROM collection WHERE id = ?`, [id]));

  // A Japanese copy of #1 is #1: the unsorted one goes before the one in the binder.
  let res = await remove({ card_id: 'mtg-tst-1', printing: 'Normal' });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.deepStrictEqual([res.body.entry_id, res.body.card_id, res.body.printing, res.body.removed], [japanese, 'mtg-tst-1-ja', 'Normal', 1]);
  assert.ok(/^[0-9a-f-]{36}$/.test(res.body.trash_batch), 'a trash batch to undo with');
  assert.ok(!(await exists(japanese)));
  assert.strictEqual((await db.get(`SELECT entry_id FROM collection_trash WHERE batch_id = ?`, [res.body.trash_batch])).entry_id, japanese);

  // Undo is the trash's own restore.
  const restored = await call('POST', `/api/collection/trash/${res.body.trash_batch}/restore`);
  assert.strictEqual(restored.body.restored, 1);
  assert.ok(await exists(japanese), 'back under its own id');

  // The finish named, and nothing else: the foil stays while Normal copies go.
  assert.strictEqual((await remove({ card_id: 'mtg-tst-1', printing: 'Normal' })).body.entry_id, japanese);
  res = await remove({ card_id: 'mtg-tst-1', printing: 'Normal' });
  assert.strictEqual(res.body.entry_id, filedNormal, 'the copy in the binder, once no other is left');
  res = await remove({ card_id: 'mtg-tst-1', printing: 'Normal' });
  assert.strictEqual(res.status, 404);
  assert.strictEqual(res.body.code, 'no_copy');
  assert.ok(await exists(foil), 'a foil is not a Normal');

  // No finish named: any copy of the card.
  res = await remove({ card_id: 'mtg-tst-1' });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.deepStrictEqual([res.body.entry_id, res.body.printing], [foil, 'Holofoil']);
  assert.strictEqual((await remove({ card_id: 'mtg-tst-1' })).status, 404);
  assert.ok(await exists(bobs), "bob's copy of the same card is never alice's to remove");
  assert.ok(await exists(otherSet), 'the same number in another set is another card');

  // The newest, and one no deck holds over a newer one a deck does.
  const older = await copy('mtg-tst-2');
  const newer = await copy('mtg-tst-2');
  const held = await copy('mtg-tst-2');
  const deck = (await db.run(`INSERT INTO decks (user_id, name, game, checked_out) VALUES (?, 'Cube', 'mtg', 1)`, [alice])).lastID;
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, 'mtg-tst-2', 1)`, [deck]);
  await db.run(`INSERT INTO deck_allocations (entry_id, deck_id, card_id, quantity) VALUES (?, ?, 'mtg-tst-2', 1)`, [held, deck]);
  assert.strictEqual((await remove({ card_id: 'mtg-tst-2', printing: 'Normal' })).body.entry_id, newer);
  assert.strictEqual((await remove({ card_id: 'mtg-tst-2', printing: 'Normal' })).body.entry_id, older);
  res = await remove({ card_id: 'mtg-tst-2', printing: 'Normal' });
  assert.strictEqual(res.body.entry_id, held, 'the copy in a deck goes last');
  const back = await call('POST', `/api/collection/trash/${res.body.trash_batch}/restore`);
  assert.strictEqual(back.body.restored, 1);
  assert.ok(await db.get(`SELECT 1 FROM deck_allocations WHERE entry_id = ?`, [held]), 'and its deck gets it back with the undo');

  // Pokémon: the other provider's id for the same card of the same set.
  const reverse = await copy('sv1-1', { printing: 'Reverse Holofoil' });
  res = await remove({ card_id: 'tcgdex-en-sv01-001', printing: 'Reverse Holofoil' });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.entry_id, reverse, 'sv01 #001 is sv1 #1');

  // Two quick taps take two different copies.
  const a = await copy('mtg-tst-2');
  const b = await copy('mtg-tst-2');
  const both = await Promise.all([remove({ card_id: 'mtg-tst-2', printing: 'Normal' }), remove({ card_id: 'mtg-tst-2', printing: 'Normal' })]);
  assert.deepStrictEqual(both.map(r => r.body.entry_id).sort((x, y) => x - y), [a, b]);

  // Refusals.
  for (const [body, status] of [
    [{}, 400],
    [{ card_id: 42 }, 400],
    [{ card_id: 'mtg-tst-1', printing: 'Shiny' }, 400],
    [{ card_id: 'mtg-nope-9' }, 404],
  ]) {
    assert.strictEqual((await remove(body)).status, status, JSON.stringify(body));
  }
  as = bob;
  res = await remove({ card_id: 'mtg-tst-1' });
  assert.strictEqual(res.body.entry_id, bobs, "bob's own copy");
  as = alice;
  console.log('PASS: the route takes the right copy into the trash, and the trash gives it back');

  // Cards sharing a number (#222): the − never takes another card's copy, with a
  // stored listing of the set or without one.
  const prize = [
  ['tcgplayer-513798', 'Mimikyu ex - 004', '004'],
  ['tcgplayer-515641', 'Basic Lightning Energy - 004', '004'],
  ['tcgplayer-622938', 'Basic Lightning Energy - 004 (Cosmos Holo)', '004'],
  ['tcgplayer-648328', 'Budew - 004/131', '004/131'],
  ['tcgplayer-703841', 'Budew - 004/131 (Cosmos Holo)', '004/131'],
];
  for (const [id, name, number] of prize) {
    await db.run(`INSERT INTO card_cache (id, name, game, language, set_id, set_name, number) VALUES (?, ?, 'pokemon', 'English', 'tcgp-en-pps', 'Prize Pack Series Cards', ?)`, [id, name, number]);
  }
  const budew = await copy('tcgplayer-648328');
  for (const listed of [false, true]) {
    if (listed) {
      await db.run(`INSERT INTO set_listings (game, language, set_id, source, card_ids) VALUES ('pokemon', 'en', 'tcgp-en-pps', 'tcgplayer', ?)`,
        [JSON.stringify(prize.map(p => p[0]))]);
    }
    res = await remove({ card_id: 'tcgplayer-513798' });
    assert.deepStrictEqual([res.status, res.body.code], [404, 'no_copy'], `listed: ${listed}`);
    assert.ok(await exists(budew), 'Budew stays');
  }
  res = await remove({ card_id: 'tcgplayer-648328' });
  assert.strictEqual(res.body.entry_id, budew);
  console.log('PASS: a shared number never costs another card its copy');
}

async function main() {
  testOrder();
  await testRoute();
  console.log('setcompletionremove ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
