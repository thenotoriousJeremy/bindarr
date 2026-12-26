// What a copy was when it left in a deal, kept on its line (utils/saleEntry.js):
//
//   - a sold card's line keeps its whole row (the copies that left, not the ones
//     that stayed), its tags by name and the sealed purchase (the lot) it was
//     opened from, and keeps them after the trash is emptied and the tag deleted;
//   - a sold sealed unit's line keeps the purchase it came from;
//   - a gift or trade out keeps the same, and a received line has none;
//   - the backfill fills a line recorded without it from the copy still in the
//     trash, leaves alone a line that has one or whose copy is gone for good, and
//     never takes a received line;
//   - an account backup carries it across a restore.
//
// The real routers behind the real session gate, over a throwaway database.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-sale-entry-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const { authenticateToken } = require('../src/middleware/auth');
const { hashSessionToken } = require('../src/utils/authHelpers');
const { backfillFromTrash } = require('../src/utils/saleEntry');

let server;

async function cleanup() {
  if (server) {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

function startApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', authenticateToken);
  app.use('/api/collection/trash', require('../src/routes/trash'));
  app.use('/api', require('../src/routes/collection'));
  app.use('/api', require('../src/routes/sealed'));
  app.use('/api', require('../src/routes/externalTransfers'));
  app.use('/api', require('../src/routes/backup'));
  return new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

const tokens = new Map();
async function addUser(name) {
  const id = (await db.run(
    `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'member', ?)`,
    [name, `share-${name}-${process.pid}`]
  )).lastID;
  const token = `session-${name}-${process.pid}`;
  await db.run(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, DATETIME('now', '+1 day'))`, [hashSessionToken(token), id]);
  tokens.set(id, token);
  return id;
}

let base;
async function request(userId, method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.get(userId)}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}

async function expect(promise, status, label) {
  const res = await promise;
  assert.strictEqual(res.status, status, `${label}: ${res.status} ${res.text}`);
  return res.body;
}

let cardCount = 0;
async function addCopy(userId, { paid = null, quantity = 1, notes = '', sealedUnitId = null, price = 5 } = {}) {
  const cardId = `entry-card-${++cardCount}-${process.pid}`;
  await db.run(
    `INSERT INTO card_cache (id, name, printed_name, set_name, number, image_url, game, price_trend, price_currency, language)
     VALUES (?, ?, ?, 'Entry Set', ?, 'card.png', 'pokemon', ?, 'USD', 'English')`,
    [cardId, `Card ${cardCount}`, `Card ${cardCount}`, String(cardCount), price]
  );
  return (await db.run(
    `INSERT INTO collection (card_id, user_id, quantity, purchase_price, notes, sealed_unit_id, game)
     VALUES (?, ?, ?, ?, ?, ?, 'pokemon')`,
    [cardId, userId, quantity, paid, notes, sealedUnitId]
  )).lastID;
}

async function addTag(userId, name, entryIds) {
  const tagId = (await db.run(`INSERT INTO tags (user_id, name) VALUES (?, ?)`, [userId, name])).lastID;
  for (const id of entryIds) await db.run(`INSERT INTO collection_tags (collection_id, tag_id) VALUES (?, ?)`, [id, tagId]);
  return tagId;
}

async function addLot(userId, name, { units = 1, opened = true, store = 'FB Marketplace', date = '2026-12-01', price = 50 } = {}) {
  const purchaseId = (await db.run(
    `INSERT INTO sealed_purchases (user_id, product_name, sealed_type, game, quantity, unit_price, store, purchase_date)
     VALUES (?, ?, 'Custom', 'pokemon', ?, ?, ?, ?)`,
    [userId, name, units, price, store, date]
  )).lastID;
  const unitIds = [];
  for (let i = 0; i < units; i++) {
    unitIds.push((await db.run(
      `INSERT INTO sealed_units (purchase_id, opened_at) VALUES (?, ${opened ? 'CURRENT_TIMESTAMP' : 'NULL'})`,
      [purchaseId]
    )).lastID);
  }
  return { purchaseId, unitIds };
}

const linesOf = (transactionId) => db.all(
  `SELECT id, direction, item_type, entry_json FROM external_transaction_items WHERE transaction_id = ? ORDER BY id`,
  [transactionId]
);
const parsed = (line) => (line.entry_json == null ? null : JSON.parse(line.entry_json));

async function main() {
  await db.initDb();
  const owner = await addUser('reseller');
  const other = await addUser('restorer');
  base = await startApp();
  const deal = (body) => request(owner, 'POST', '/api/transfers/external', body);

  try {
    // --- a sold card keeps its copy, tags and lot ------------------------------------
    const lot = await addLot(owner, 'Turtles Bulk Lot');
    const stack = await addCopy(owner, { paid: 1.25, quantity: 3, notes: 'binder 2', sealedUnitId: lot.unitIds[0] });
    const listedTag = await addTag(owner, 'listed', [stack]);
    await addTag(owner, 'autozone-lot', [stack]);
    const sale = await expect(deal({
      transaction_type: 'sale',
      given_items: [{ type: 'card', id: stack, quantity: 2, sale_price: 4 }],
    }), 201, 'a sale of two of three copies');
    const saleLines = await linesOf(sale.transaction.id);
    assert.strictEqual(saleLines.length, 2, 'one line per copy');
    for (const line of saleLines) {
      const entry = parsed(line);
      assert.ok(entry, 'each line keeps the copy');
      assert.strictEqual(entry.version, 1);
      assert.strictEqual(entry.entry.quantity, 2, 'the copies that left, not the ones that stayed');
      assert.notStrictEqual(entry.entry.id, stack, 'split off the entry');
      assert.strictEqual(entry.entry.notes, 'binder 2');
      assert.strictEqual(entry.entry.purchase_price, 1.25);
      assert.deepStrictEqual(entry.tags, ['autozone-lot', 'listed'], 'its tags, by name');
      assert.deepStrictEqual(entry.lot, {
        sealed_unit_id: lot.unitIds[0], sealed_purchase_id: lot.purchaseId, product_name: 'Turtles Bulk Lot',
        set_name: null, sealed_type: 'Custom', store: 'FB Marketplace', purchase_date: '2026-12-01', unit_price: 50,
      }, 'and the lot it was opened from');
    }
    await expect(request(owner, 'DELETE', '/api/collection/trash'), 200, 'empty the trash');
    await db.run(`DELETE FROM tags WHERE id = ?`, [listedTag]);
    assert.deepStrictEqual((await linesOf(sale.transaction.id)).map(line => parsed(line).tags), [['autozone-lot', 'listed'], ['autozone-lot', 'listed']],
      'kept after the trash is emptied and the tag deleted');
    console.log('PASS: a sold card\'s line keeps its copy, its tags by name and its lot, past the trash');

    // --- a sold sealed unit keeps its purchase --------------------------------------
    const box = await addLot(owner, 'Booster Box', { opened: false, store: 'Target', date: '2026-11-20', price: 90 });
    const sealedSale = await expect(deal({
      transaction_type: 'sale',
      given_items: [{ type: 'sealed', id: box.unitIds[0], sale_price: 120 }],
    }), 201, 'a sale of a sealed unit');
    const [sealedLine] = await linesOf(sealedSale.transaction.id);
    assert.deepStrictEqual(parsed(sealedLine), {
      version: 1, unit_id: box.unitIds[0],
      purchase: { sealed_purchase_id: box.purchaseId, product_name: 'Booster Box', set_name: null, sealed_type: 'Custom',
        store: 'Target', purchase_date: '2026-11-20', unit_price: 90 },
    }, 'the purchase the unit came from');
    console.log('PASS: a sold sealed unit\'s line keeps the purchase it came from');

    // --- a gift out keeps it too; a received line has none ---------------------------
    const contact = (await expect(request(owner, 'POST', '/api/transfers/external/contacts', { name: 'Friend' }), 201, 'a contact')).contact.id;
    const giftCopy = await addCopy(owner, { paid: 2 });
    const gifted = await expect(deal({ transaction_type: 'gift', contact_id: contact, given_items: [{ type: 'card', id: giftCopy }] }), 201, 'a gift out');
    assert.ok(parsed((await linesOf(gifted.transaction.id))[0]).entry, 'a gift out keeps the copy');
    const tradeCopy = await addCopy(owner, { paid: 3 });
    const receivedCard = `entry-received-${process.pid}`;
    await db.run(
      `INSERT INTO card_cache (id, name, set_name, number, game, price_trend, price_currency) VALUES (?, 'Received', 'Entry Set', '99', 'pokemon', 1, 'USD')`,
      [receivedCard]
    );
    const trade = await expect(deal({
      transaction_type: 'trade', contact_id: contact,
      given_items: [{ type: 'card', id: tradeCopy }],
      received_items: [{ type: 'card', card_id: receivedCard, quantity: 1 }],
    }), 201, 'a trade');
    const tradeLines = await linesOf(trade.transaction.id);
    assert.ok(parsed(tradeLines.find(line => line.direction === 'given')).entry, 'a trade out keeps the copy');
    assert.strictEqual(tradeLines.find(line => line.direction === 'received').entry_json, null, 'a received line has none');
    console.log('PASS: gifts and trades out keep the copy; received lines have none');

    // --- the backfill ---------------------------------------------------------------
    const lot2 = await addLot(owner, 'Autozone Bulk');
    const legacy = await addCopy(owner, { paid: 0.5, sealedUnitId: lot2.unitIds[0], notes: 'old sale' });
    await addTag(owner, 'shane', [legacy]);
    const purged = await addCopy(owner, { paid: 0.5 });
    const legacySale = await expect(deal({
      transaction_type: 'sale', given_items: [{ type: 'card', id: legacy, sale_price: 3 }, { type: 'card', id: purged, sale_price: 2 }],
    }), 201, 'a sale to backfill');
    const [legacyLine, purgedLine] = await linesOf(legacySale.transaction.id);
    // As a line recorded before entry_json: none, and one copy already purged.
    await db.run(`UPDATE external_transaction_items SET entry_json = NULL WHERE transaction_id = ?`, [legacySale.transaction.id]);
    await db.run(`DELETE FROM collection_trash WHERE entry_id = ?`, [purged]);
    // A received copy deleted later: its trash row names its received line.
    const receivedEntry = (await db.get(`SELECT id FROM collection WHERE card_id = ? AND user_id = ?`, [receivedCard, owner])).id;
    await expect(request(owner, 'DELETE', `/api/collection/${receivedEntry}`), 200, 'delete the received copy');
    const keptBefore = (await linesOf(sale.transaction.id)).map(line => line.entry_json);

    const filled = await backfillFromTrash();
    assert.strictEqual(filled, 1, 'only the line whose copy is still in the trash');
    const after = await linesOf(legacySale.transaction.id);
    const entry = parsed(after.find(line => line.id === legacyLine.id));
    assert.strictEqual(entry.entry.id, legacy);
    assert.strictEqual(entry.entry.notes, 'old sale');
    assert.deepStrictEqual(entry.tags, ['shane'], 'the tags the trash kept');
    assert.strictEqual(entry.lot.product_name, 'Autozone Bulk');
    assert.strictEqual(after.find(line => line.id === purgedLine.id).entry_json, null, 'a copy gone for good leaves it NULL');
    assert.strictEqual((await linesOf(trade.transaction.id)).find(line => line.direction === 'received').entry_json, null,
      'a received line is never filled');
    assert.deepStrictEqual((await linesOf(sale.transaction.id)).map(line => line.entry_json), keptBefore, 'a line that has one is left alone');
    assert.strictEqual(await backfillFromTrash(), 0, 'a second run fills nothing');
    console.log('PASS: the backfill fills a line from the copy still in the trash, and nothing else');

    // --- an account backup carries it -----------------------------------------------
    const file = await expect(request(owner, 'GET', '/api/backup'), 200, 'the account backup');
    await expect(request(other, 'POST', '/api/backup/restore', { backup: file }), 200, 'restored into another account');
    const restored = await db.all(
      `SELECT i.entry_json FROM external_transaction_items i JOIN external_transactions t ON t.id = i.transaction_id
        WHERE t.user_id = ? AND i.direction = 'given' ORDER BY i.id`,
      [other]
    );
    const original = await db.all(
      `SELECT i.entry_json FROM external_transaction_items i JOIN external_transactions t ON t.id = i.transaction_id
        WHERE t.user_id = ? AND i.direction = 'given' ORDER BY i.id`,
      [owner]
    );
    // The restore renumbers purchases and units; the lot's ids follow them.
    const purchases = new Map((await db.all(`SELECT id, product_name, user_id FROM sealed_purchases`)).map(p => [p.id, p]));
    const idFree = (rows) => rows.map(row => JSON.parse(row.entry_json, (key, value) =>
      (['sealed_unit_id', 'sealed_purchase_id', 'unit_id'].includes(key) ? undefined : value)));
    assert.deepStrictEqual(idFree(restored), idFree(original), 'each line\'s copy survives a restore');
    for (const row of restored) {
      const entry = JSON.parse(row.entry_json) || {};
      for (const link of [entry.lot, entry.purchase]) {
        if (!link || link.sealed_purchase_id == null) continue;
        const purchase = purchases.get(link.sealed_purchase_id);
        assert.strictEqual(purchase.user_id, other, 'the lot is the restorer\'s own purchase');
        assert.strictEqual(purchase.product_name, link.product_name);
      }
    }
    assert.ok(restored.some(row => JSON.parse(row.entry_json)?.lot?.sealed_purchase_id), 'and it is still linked');
    console.log('PASS: an account backup carries each line\'s copy across a restore');

    // --- a lot that isn't the seller's is not copied ---------------------------------
    // A copy can still name a unit of someone else's (handed over between members);
    // the card list hides that purchase, so the sale must not record it.
    const theirs = await addLot(other, 'Their Box', { store: 'Their Store' });
    const handedOver = await addCopy(owner, { sealedUnitId: theirs.unitIds[0] });
    const handedSale = await expect(deal({
      transaction_type: 'sale', given_items: [{ type: 'card', id: handedOver, sale_price: 1 }],
    }), 201, 'a sale of a copy linked to another member\'s unit');
    assert.strictEqual(parsed((await linesOf(handedSale.transaction.id))[0]).lot, null, 'nothing of their purchase');
    console.log('PASS: another member\'s purchase is not copied onto a sale');
  } finally {
    await cleanup();
  }
}

main().catch(async (error) => {
  console.error(error);
  await cleanup();
  process.exitCode = 1;
});
