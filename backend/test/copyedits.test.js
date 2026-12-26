// Editing copies (routes/collection/edit.js) and undoing it (utils/collectionHistory).
//
// The question that started it: "how do I make only one card in a stack foil?"
// A stack is several rows, one per copy, and an edit now names which: all of
// them, or `count` of them. Every edit is one history batch an Undo puts back,
// except where a copy has been changed again since, which keeps the newer change.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-copyedits-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const scryfallApi = require('../src/scryfallApi');

let server;
async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

async function main() {
  scryfallApi.client.get = async (url) => { throw new Error(`no network in this test (${url})`); };
  await db.initDb();
  const alice = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('alice', 'x', 'admin', 'a')`)).lastID;
  const bob = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('bob', 'x', 'member', 'b')`)).lastID;
  await db.run(`INSERT INTO card_cache (id, name, game, language, price_trend, price_normal, price_holofoil) VALUES ('mtg-a', 'Sol Ring', 'mtg', 'English', 2, 2, 5)`);
  await db.run(`INSERT INTO card_cache (id, name, game, language, price_trend, price_normal) VALUES ('mtg-a2', 'Sol Ring', 'mtg', 'English', 3, 3)`);
  await db.run(`INSERT INTO card_cache (id, name, game, language, price_trend) VALUES ('mtg-b', 'Lightning Bolt', 'mtg', 'English', 1)`);
  await db.run(`INSERT INTO card_cache (id, name, game, language, price_trend, price_normal, price_reverse_holofoil) VALUES ('pk-1', 'Pikachu', 'pokemon', 'English', 1, 1, 3)`);

  let as = alice;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: as, role: 'admin' }; next(); });
  app.use('/api', require('../src/routes/collection'));
  app.use('/api/tags', require('../src/routes/tags'));
  const base = await new Promise(resolve => { server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const copy = async (cardId, extra = {}, owner = alice) => (await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, game, location_id, compartment_id, position, is_trade)
     VALUES (?, ?, 1, ?, ?, 'English', ?, ?, ?, ?, ?)`,
    [cardId, owner, extra.condition || 'Near Mint', extra.printing || 'Normal', cardId.startsWith('pk') ? 'pokemon' : 'mtg',
      extra.location_id || null, extra.compartment_id || null, extra.position || 0, extra.is_trade || 0]
  )).lastID;
  const printings = async (ids) => (await db.all(`SELECT id, printing FROM collection WHERE id IN (${ids.join(',')}) ORDER BY id`)).map(r => r.printing);

  // --- 1. One of four foil: count picks one copy, the rest stay as they were ------
  const binder = (await db.run(`INSERT INTO locations (name, type, user_id, sort_order) VALUES ('Binder', 'Binder', ?, '[{"by":"name","dir":"asc"}]')`, [alice])).lastID;
  const page = (await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 9)`, [binder])).lastID;
  const filed = await copy('mtg-a', { location_id: binder, compartment_id: page, position: 1000 });
  const stack = [filed, await copy('mtg-a'), await copy('mtg-a'), await copy('mtg-a')];
  let res = await call('POST', '/api/collection/edit', { entry_ids: stack, count: 1, changes: { printing: 'Holofoil' } });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.affected, 1);
  assert.deepStrictEqual((await printings(stack)).sort(), ['Holofoil', 'Normal', 'Normal', 'Normal'], 'one of the four is foil');
  assert.strictEqual((await db.get(`SELECT printing FROM collection WHERE id = ?`, [filed])).printing, 'Normal',
    'the copy filed in the binder is the last one picked');
  const split = res.body.batch_id;

  // Undo puts it back.
  res = await call('POST', `/api/collection/history/${split}/undo`);
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.restored, 1);
  assert.deepStrictEqual(await printings(stack), ['Normal', 'Normal', 'Normal', 'Normal']);
  assert.strictEqual((await call('POST', `/api/collection/history/${split}/undo`)).status, 404, 'a batch is undone once');

  // --- 2. All four, with a finish the game lacks skipped per copy ------------------
  const pika = await copy('pk-1');
  res = await call('POST', '/api/collection/edit', { entry_ids: [...stack, pika], changes: { printing: 'Reverse Holofoil', condition: 'Lightly Played' } });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.skipped.printing_not_in_game, 4, 'a Magic card is never a Reverse Holofoil');
  assert.strictEqual((await db.get(`SELECT printing FROM collection WHERE id = ?`, [pika])).printing, 'Reverse Holofoil');
  assert.strictEqual((await db.get(`SELECT condition FROM collection WHERE id = ?`, [stack[1]])).condition, 'Lightly Played',
    'the condition still applies where the finish could not');
  const lpBatch = res.body.batch_id;

  // A copy changed again since keeps its newer value through an undo.
  await call('POST', '/api/collection/edit', { entry_ids: [stack[2]], changes: { condition: 'Damaged' } });
  res = await call('POST', `/api/collection/history/${lpBatch}/undo`);
  assert.strictEqual(res.body.kept, 1, 'one copy was changed since');
  assert.strictEqual((await db.get(`SELECT condition FROM collection WHERE id = ?`, [stack[2]])).condition, 'Damaged');
  assert.strictEqual((await db.get(`SELECT condition FROM collection WHERE id = ?`, [stack[1]])).condition, 'Near Mint');
  assert.strictEqual((await db.get(`SELECT printing FROM collection WHERE id = ?`, [pika])).printing, 'Normal');

  // --- 3. Only the caller's own copies -------------------------------------------
  const bobs = await copy('mtg-a', {}, bob);
  res = await call('POST', '/api/collection/edit', { entry_ids: [bobs, stack[0]], changes: { is_trade: true } });
  assert.strictEqual(res.body.affected, 1);
  assert.strictEqual((await db.get(`SELECT is_trade FROM collection WHERE id = ?`, [bobs])).is_trade, 0, "bob's copy is not alice's to change");

  // --- 4. Version: another printing of the same card, never another card ---------
  const bolt = await copy('mtg-b');
  res = await call('POST', '/api/collection/edit', { entry_ids: [stack[3], bolt], changes: { card_id: 'mtg-a2' } });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.skipped.other_card, 1, 'a Lightning Bolt does not become a Sol Ring');
  assert.strictEqual((await db.get(`SELECT card_id FROM collection WHERE id = ?`, [stack[3]])).card_id, 'mtg-a2');
  assert.strictEqual((await db.get(`SELECT card_id FROM collection WHERE id = ?`, [bolt])).card_id, 'mtg-b');

  // --- 5. Tags on and off, undone exactly -----------------------------------------
  const tag = (await call('POST', '/api/tags', { name: 'Trade box', color: '#22C55E' })).body.tag;
  const other = (await call('POST', '/api/tags', { name: 'Cube' })).body.tag;
  assert.strictEqual((await call('POST', '/api/tags', { name: ' Trade  box ' })).status, 409, 'a name is trimmed before it is compared');
  res = await call('POST', '/api/collection/edit', { entry_ids: [stack[0], stack[1]], changes: { tags_add: [tag.id, other.id] } });
  assert.strictEqual(res.body.affected, 2);
  res = await call('POST', '/api/collection/edit', { entry_ids: [stack[0]], changes: { tags_remove: [other.id] } });
  const tagsOf = async (id) => (await db.all(`SELECT tag_id FROM collection_tags WHERE collection_id = ? ORDER BY tag_id`, [id])).map(r => r.tag_id);
  assert.deepStrictEqual(await tagsOf(stack[0]), [tag.id]);
  await call('POST', `/api/collection/history/${res.body.batch_id}/undo`);
  assert.deepStrictEqual(await tagsOf(stack[0]), [tag.id, other.id].sort((a, b) => a - b), 'the removed tag is back');
  const listed = (await call('GET', '/api/tags')).body.tags;
  assert.strictEqual(listed.find(t => t.id === tag.id).count, 2);
  as = bob;
  assert.strictEqual((await call('POST', '/api/collection/edit', { entry_ids: [bobs], changes: { tags_add: [tag.id] } })).status, 404,
    "alice's tag is not bob's to use");
  as = alice;

  // --- 6. A move with its history, undone back into the pocket ---------------------
  const box = (await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Box', 'Box', ?)`, [alice])).lastID;
  await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, 100)`, [box]);
  res = await call('POST', '/api/collection/edit', { entry_ids: [filed], changes: { location_id: box } });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.strictEqual((await db.get(`SELECT location_id FROM collection WHERE id = ?`, [filed])).location_id, box);
  await call('POST', `/api/collection/history/${res.body.batch_id}/undo`);
  const back = await db.get(`SELECT location_id, compartment_id FROM collection WHERE id = ?`, [filed]);
  assert.deepStrictEqual(back, { location_id: binder, compartment_id: page }, 'undo files it back where it was');

  // --- 7. The older bulk actions go through the same engine ------------------------
  res = await call('POST', '/api/collection/bulk', { entry_ids: [stack[0], stack[1], pika], action: 'printing', value: 'Holofoil' });
  assert.strictEqual(res.status, 200);
  assert.ok(res.body.history_batch, 'a bulk printing change can be undone');
  assert.strictEqual((await db.get(`SELECT printing FROM collection WHERE id = ?`, [pika])).printing, 'Holofoil');

  // --- 8. The single edit records its change too ------------------------------------
  res = await call('PUT', `/api/collection/${stack[1]}`, { notes: 'from the 2019 box', signed: true });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.history_batch);
  const history = (await call('GET', `/api/collection/${stack[1]}/history`)).body.events;
  assert.strictEqual(history[0].event, 'edited');
  assert.deepStrictEqual(history[0].changes.notes, ['', 'from the 2019 box']);
  assert.deepStrictEqual(history[0].changes.signed, [0, 1]);
  assert.strictEqual((await call('PUT', `/api/collection/${pika}`, { printing: 'Etched' })).status, 400, 'no etched Pokémon');

  // --- 9. Lower a stack's quantity: the copies go to the trash, not away ------------
  // stack[3] is another printing since step 4, so the tile is the other three.
  res = await call('PUT', `/api/collection/${stack[0]}`, { quantity: 1, stack_entry_ids: stack });
  assert.strictEqual(res.status, 200, JSON.stringify(res.body));
  assert.ok(res.body.trash_batch, 'the trimmed copies can be restored');
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM collection_trash WHERE batch_id = ?`, [res.body.trash_batch])).n, 2);
  assert.ok(await db.get(`SELECT 1 FROM collection WHERE id = ?`, [stack[3]]), 'a copy outside the tile is never trimmed');
  // And raised again: the new copies are the edited one, tags included, undoable.
  res = await call('PUT', `/api/collection/${stack[0]}`, { quantity: 2, stack_entry_ids: [stack[0]] });
  assert.ok(res.body.added_batch);
  const made = res.body.stack_entry_ids.find(id => id !== stack[0]);
  assert.deepStrictEqual(await tagsOf(made), await tagsOf(stack[0]), 'a new copy carries the tags');
  await call('POST', `/api/collection/history/${res.body.added_batch}/undo`);
  assert.ok(!(await db.get(`SELECT 1 FROM collection WHERE id = ?`, [made])), 'undo takes the new copy away again');

  // --- 10. lookup: the user's rows, in the order asked --------------------------------
  res = await call('POST', '/api/collection/lookup', { entry_ids: [pika, bobs, stack[0]] });
  assert.deepStrictEqual(res.body.map(r => r.entry_id), [pika, stack[0]]);
  assert.ok(Array.isArray(res.body[1].tag_ids) && 'market_price' in res.body[1]);

  // --- A checked-out deck's copy --------------------------------------------------
  {
    const deck = (await db.run(`INSERT INTO decks (user_id, name, game, format, checked_out) VALUES (?, 'D', 'mtg', 'Casual', 1)`, [alice])).lastID;
    await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, 'mtg-b', 1)`, [deck]);
    await db.run(`DELETE FROM collection WHERE card_id = 'mtg-b'`);
    // Held: the newest and unfiled, the one a lower quantity used to trim first.
    const kept = await copy('mtg-b');
    const free = await copy('mtg-b');
    const held = await copy('mtg-b');
    const hold = () => db.all(`SELECT entry_id FROM deck_allocations WHERE deck_id = ?`, [deck]).then(r => r.map(x => x.entry_id));
    await db.run(`INSERT INTO deck_allocations (entry_id, deck_id, card_id, quantity) VALUES (?, ?, 'mtg-b', 1)`, [held, deck]);
    res = await call('PUT', `/api/collection/${kept}`, { quantity: 2, stack_entry_ids: [kept, free, held] });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.ok(await db.get(`SELECT 1 FROM collection WHERE id = ?`, [held]), 'the held copy stays');
    assert.ok(!(await db.get(`SELECT 1 FROM collection WHERE id = ?`, [free])), 'a free one goes');

    // A held copy that becomes another printing is let go, for a free one.
    await db.run(`INSERT INTO card_cache (id, name, game, language, price_trend) VALUES ('mtg-b2', 'Lightning Bolt', 'mtg', 'English', 1)`);
    res = await call('POST', '/api/collection/edit', { entry_ids: [held], changes: { card_id: 'mtg-b2' } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(await hold(), [kept], 'the deck takes the copy still of its printing');
    await call('PUT', `/api/collection/${kept}`, { card_id: 'mtg-b2' });
    assert.deepStrictEqual(await hold(), [], 'none left of it');
    await call('POST', `/api/collection/history/${res.body.batch_id}/undo`);
    assert.deepStrictEqual(await hold(), [held], 'back with its printing, and held again');
    await db.run(`DELETE FROM decks WHERE id = ?`, [deck]);
  }

  // What they cost together, shared out in the same edit and taken back with it.
  {
    const three = [await copy('mtg-a'), await copy('mtg-a2'), await copy('mtg-b')];
    const paid = async () => (await db.all(`SELECT purchase_price FROM collection WHERE id IN (${three.join(',')}) ORDER BY id`)).map(r => r.purchase_price);
    res = await call('POST', '/api/collection/edit', { entry_ids: three, changes: { purchase_split: { total: 12 }, condition: 'Lightly Played' } });
    assert.strictEqual(res.body.affected, 3, JSON.stringify(res.body));
    assert.deepStrictEqual(await paid(), [4, 6, 2], 'by what each is worth: 2, 3 and 1');
    await call('POST', `/api/collection/history/${res.body.batch_id}/undo`);
    assert.deepStrictEqual(await paid(), [null, null, null]);
    await call('POST', '/api/collection/edit', { entry_ids: three, changes: { purchase_split: { total: 1, method: 'equal' } } });
    assert.strictEqual((await paid()).reduce((sum, p) => sum + Math.round(p * 100), 0), 100, 'to the cent');
  }

  // --- 11. Refusals ----------------------------------------------------------------
  for (const [body, code] of [
    [{ entry_ids: [], changes: { condition: 'Near Mint' } }, 'no_entries'],
    [{ entry_ids: [pika], changes: {} }, 'nothing_to_change'],
    [{ entry_ids: [pika], changes: { condition: 'Mint' } }, 'invalid_condition'],
    [{ entry_ids: [stack[0], stack[1]], changes: { grader: 'PSA', grade: 10, cert_number: '123' } }, 'cert_one_copy'],
    [{ entry_ids: [pika], changes: { purchase_split: { total: -1 } } }, 'invalid_price'],
    [{ entry_ids: [pika], changes: { purchase_split: {} } }, 'invalid_price'],
    [{ entry_ids: [pika], changes: { purchase_price: 1, purchase_split: { total: 2 } } }, 'invalid_price'],
    [{ entry_ids: [pika], count: 0, changes: { favorite: true } }, 'invalid_count'],
  ]) {
    res = await call('POST', '/api/collection/edit', body);
    assert.strictEqual(res.status, 400, JSON.stringify(body));
    assert.strictEqual(res.body.code, code);
  }

  console.log('copyedits ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
