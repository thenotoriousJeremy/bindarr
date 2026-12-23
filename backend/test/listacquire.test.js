// "Got it" on a list item (POST /api/lists/:id/items/:itemId/acquire, routes/lists.js).
//
// It adds the copies the item still wants through the add every screen uses
// (addCardToCollection: a finish the game lacks is refused, a blank price paid is
// the owner's default), in the item's language and at its minimum condition; on a
// wishlist an item the collection now covers leaves the list, and a client's Undo
// (DELETE /collection/:id?trash=0, then the item posted back) puts it all back.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-listacquire-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
process.env.SCRYFALL_GAP_SCALE = '0';
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';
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
  // Nothing here may reach a provider: every card is cached, and Scryfall, asked
  // for a printing in another language, is refused (the add keeps the card).
  scryfallApi.client.get = async (url) => { throw new Error(`no network in this test (${url})`); };
  await db.initDb();
  const alice = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('alice', 'x', 'admin', 'a')`)).lastID;
  const bob = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('bob', 'x', 'member', 'b')`)).lastID;
  await db.run(`INSERT INTO card_cache (id, name, game, language, rarity, set_id, set_name, number, price_trend, price_normal, price_reverse_holofoil)
                VALUES ('sv1-25', 'Pikachu', 'pokemon', 'English', 'Common', 'sv1', 'Scarlet & Violet', '25', 1, 1, 3)`);
  await db.run(`INSERT INTO card_cache (id, name, game, language, rarity, set_id, set_name, number, price_trend, price_normal, price_holofoil)
                VALUES ('mtg-cmm-1', 'Sol Ring', 'mtg', 'English', 'uncommon', 'cmm', 'Commander Masters', '1', 2, 2, 5)`);

  let as = alice;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: as, role: 'admin' }; next(); });
  app.use('/api', require('../src/routes/lists'));
  app.use('/api', require('../src/routes/collection'));
  const base = await new Promise(resolve => { server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const list = async (name, kind) => (await call('POST', '/api/lists', { name, kind })).body;
  const want = async (listId, cardId, extra = {}) => (await call('POST', `/api/lists/${listId}/items`, { card_id: cardId, ...extra })).body;
  const copies = async (cardId, owner = alice) => db.all(
    `SELECT id, condition, printing, language, purchase_price, location_id FROM collection WHERE user_id = ? AND card_id = ? ORDER BY id`,
    [owner, cardId]
  );
  const items = async (listId) => (await call('GET', `/api/lists/${listId}`)).body.items;

  // --- 1. A wishlist item: the missing copies in, and the item off the list ---------
  const wishes = await list('Wants', 'wishlist');
  await db.run(`INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, game) VALUES ('sv1-25', ?, 1, 'Near Mint', 'Normal', 'English', 'pokemon')`, [alice]);
  const pika = await want(wishes.id, 'sv1-25', { quantity_wanted: 3 });
  let res = await call('POST', `/api/lists/${wishes.id}/items/${pika.id}/acquire`, {});
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  assert.strictEqual(res.body.added, 2, 'wanted 3, owned 1');
  assert.strictEqual(res.body.ids.length, 2);
  assert.strictEqual(res.body.item_removed, true, 'the collection covers it now');
  assert.deepStrictEqual(res.body.removed_item, {
    card_id: 'sv1-25', quantity_wanted: 3, any_printing: 0, condition_min: null, language: null, notes: '', price_max: null, price_max_currency: null,
  });
  const made = (await copies('sv1-25')).filter(c => res.body.ids.includes(c.id));
  assert.deepStrictEqual(made.map(c => [c.condition, c.printing, c.language, c.location_id]),
    [['Near Mint', 'Normal', 'English', null], ['Near Mint', 'Normal', 'English', null]],
    "no minimum condition: Near Mint; no language: the card's own; no container");
  assert.ok(made.every(c => c.purchase_price === 1), 'a blank price paid is what the copy is worth today');
  assert.deepStrictEqual(await items(wishes.id), [], 'off the wishlist');

  // --- 2. The item's language and minimum condition; a finish and a price given ------
  const sol = await want(wishes.id, 'mtg-cmm-1', { quantity_wanted: 2, any_printing: true, condition_min: 'Lightly Played', language: 'Japanese', notes: 'for the cube', price_max: 4.5, price_max_currency: 'EUR' });
  assert.deepStrictEqual([sol.price_max, sol.price_max_currency], [4.5, 'EUR'], 'the most it may cost');
  for (const bad of [{ price_max: 0 }, { price_max: -1 }, { price_max: 'lots' }, { price_max: 5, price_max_currency: 'euro' }]) {
    assert.strictEqual((await call('PUT', `/api/lists/${wishes.id}/items/${sol.id}`, bad)).status, 400, JSON.stringify(bad));
  }
  res = await call('POST', `/api/lists/${wishes.id}/items/${sol.id}/acquire`, { printing: 'Holofoil', purchase_price: 0.5 });
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  assert.strictEqual(res.body.added, 2);
  const sols = await copies('mtg-cmm-1');
  assert.deepStrictEqual(sols.map(c => [c.condition, c.printing, c.language, c.purchase_price]),
    [['Lightly Played', 'Holofoil', 'Japanese', 0.5], ['Lightly Played', 'Holofoil', 'Japanese', 0.5]]);
  assert.strictEqual(res.body.item_removed, true);
  const removedSol = res.body.removed_item;
  assert.deepStrictEqual(removedSol, {
    card_id: 'mtg-cmm-1', quantity_wanted: 2, any_printing: 1, condition_min: 'Lightly Played', language: 'Japanese', notes: 'for the cube',
    price_max: 4.5, price_max_currency: 'EUR',
  });

  // --- 3. Undo, as the client does it: the copies deleted for good, the item back -----
  for (const id of res.body.ids) {
    assert.strictEqual((await call('DELETE', `/api/collection/${id}?trash=0`)).status, 200);
  }
  assert.strictEqual((await call('POST', `/api/lists/${wishes.id}/items`, removedSol)).status, 201);
  assert.deepStrictEqual(await copies('mtg-cmm-1'), []);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM collection_trash WHERE user_id = ?`, [alice])).n, 0, 'nothing in the trash');
  const back = (await items(wishes.id))[0];
  assert.deepStrictEqual(
    [back.card_id, back.quantity_wanted, back.any_printing, back.condition_min, back.language, back.notes, back.price_max, back.price_max_currency],
    ['mtg-cmm-1', 2, 1, 'Lightly Played', 'Japanese', 'for the cube', 4.5, 'EUR'], 'the item as it was');
  await want(wishes.id, 'mtg-cmm-1', { quantity_wanted: 1 });
  assert.strictEqual((await items(wishes.id))[0].price_max, 4.5, 'wanting one more leaves the limit alone');
  await call('PUT', `/api/lists/${wishes.id}/items/${back.id}`, { quantity_wanted: 2, price_max: null });
  assert.deepStrictEqual((await items(wishes.id)).map(i => [i.price_max, i.price_max_currency]), [[null, null]], 'and it can be taken off');

  // --- 4. Copies that do not count toward it leave the item where it is -----------------
  res = await call('POST', `/api/lists/${wishes.id}/items/${back.id}/acquire`, { condition: 'Damaged' });
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  assert.strictEqual(res.body.added, 2);
  assert.strictEqual(res.body.item_removed, false, 'Damaged is below the Lightly Played asked for');
  assert.strictEqual(res.body.removed_item, null);
  assert.strictEqual((await items(wishes.id)).length, 1);

  // --- 5. A buylist keeps its items; "got it" on a covered one is one more ------------
  const buys = await list('Shopping', 'buylist');
  const buy = await want(buys.id, 'sv1-25', { quantity_wanted: 2 });
  const before = (await copies('sv1-25')).length;
  res = await call('POST', `/api/lists/${buys.id}/items/${buy.id}/acquire`, {});
  assert.strictEqual(res.status, 201, JSON.stringify(res.body));
  assert.strictEqual(res.body.added, 1, 'owns 3 of 2 already: at least one');
  assert.strictEqual(res.body.item_removed, false, 'a buylist keeps the item');
  assert.strictEqual((await items(buys.id)).length, 1);
  res = await call('POST', `/api/lists/${buys.id}/items/${buy.id}/acquire`, { quantity: 5, printing: 'Reverse Holofoil' });
  assert.strictEqual(res.body.added, 5, 'a quantity given wins');
  assert.strictEqual((await copies('sv1-25')).length, before + 6);
  assert.strictEqual((await copies('sv1-25')).filter(c => c.printing === 'Reverse Holofoil' && c.purchase_price === 3).length, 5,
    "the default price paid is the finish's own");

  // --- 6. Refusals, with nothing added ------------------------------------------------
  const count = async () => (await db.get(`SELECT COUNT(*) AS n FROM collection WHERE user_id = ?`, [alice])).n;
  const total = await count();
  for (const [body, status, code] of [
    [{ printing: 'Etched' }, 400, 'printing_not_in_game'],
    [{ printing: 'Shiny' }, 400, undefined],
    [{ quantity: 0 }, 400, undefined],
    [{ quantity: 'lots' }, 400, undefined],
    [{ condition: 'Mint' }, 400, undefined],
    [{ purchase_price: -1 }, 400, undefined],
  ]) {
    res = await call('POST', `/api/lists/${buys.id}/items/${buy.id}/acquire`, body);
    assert.strictEqual(res.status, status, JSON.stringify(body));
    if (code) assert.strictEqual(res.body.code, code, JSON.stringify(res.body));
  }
  assert.strictEqual((await call('POST', `/api/lists/${buys.id}/items/999999/acquire`, {})).status, 404);
  assert.strictEqual((await call('POST', `/api/lists/${buys.id}/items/${back.id}/acquire`, {})).status, 404, "another list's item");
  assert.strictEqual((await call('POST', `/api/lists/${buys.id}/items/abc/acquire`, {})).status, 404);
  as = bob;
  assert.strictEqual((await call('POST', `/api/lists/${buys.id}/items/${buy.id}/acquire`, {})).status, 404, "alice's list is not bob's");
  as = alice;
  assert.strictEqual(await count(), total, 'nothing was added by a refused request');
  assert.deepStrictEqual(await copies('sv1-25', bob), []);

  console.log('listacquire ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
