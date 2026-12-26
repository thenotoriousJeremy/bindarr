// The deck overview's answer (short, worth, place, pictures, all decks in one
// read), a pasted list's preview, "Make a copy", a partial checkout and listing a
// card that is not owned.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-deck-summary-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';

const db = require('../src/db');
const deckRouter = require('../src/routes/decks');
const { deckSummaries } = require('../src/utils/deckSummary');
const { deckAvailability, checkoutDeck, returnDeck } = require('../src/utils/deckAllocation');

const handler = (method, url) => deckRouter.stack.find(l => l.route?.path === url && l.route.methods[method]).route.stack[0].handle;
async function call(method, url, { params = {}, body = {}, userId = 1 } = {}) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(answer) { this.body = answer; } };
  await handler(method, url)({ params, body, query: {}, user: { id: userId } }, res);
  return res;
}
const list = async (userId) => (await call('get', '/', { userId })).body;
const named = (rows, name) => rows.find(r => r.name === name);

async function card(id, name, price, more = {}) {
  await db.run(`INSERT INTO card_cache (id, name, game, price_trend, price_currency, image_url, supertype, oracle_id)
    VALUES (?, ?, 'mtg', ?, 'USD', ?, ?, ?)`, [id, name, price, `/img/${id}.png`, more.supertype || 'Creature', more.oracle || name]);
}
const own = (cardId, quantity, userId = 1, location = null) => db.run(
  `INSERT INTO collection (card_id, quantity, game, user_id, location_id) VALUES (?, ?, 'mtg', ?, ?)`,
  [cardId, quantity, userId, location]);
async function deck(name, cards, { userId = 1, target = 4, any = 0 } = {}) {
  const made = await db.run(`INSERT INTO decks (name, game, format, user_id, target_size, any_printing) VALUES (?, 'mtg', 'Casual', ?, ?, ?)`,
    [name, userId, target, any]);
  for (const [cardId, quantity, board = 'main'] of cards) {
    await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity, board) VALUES (?, ?, ?, ?)`, [made.lastID, cardId, quantity, board]);
  }
  return made.lastID;
}

async function run() {
  await db.initDb();
  await db.run(`INSERT INTO users (id, username, password_hash, share_token) VALUES (2, 'other', 'x', 'other-token')`);
  const box = await db.run(`INSERT INTO locations (name, type, user_id) VALUES ('Red deck box', 'Deck Box', 1)`);
  await card('bolt', 'Bolt', 2);
  await card('bolt2', 'Bolt', 5);
  await card('guide', 'Guide', 10);
  await card('gone', 'Gone', 1.5);
  await own('bolt', 4, 1, box.lastID);
  await own('guide', 1, 1, box.lastID);
  await own('gone', 9, 2);

  const full = await deck('Full', [['bolt', 2], ['guide', 1, 'side']], { target: 2 });
  const short = await deck('Short', [['gone', 3], ['bolt', 1]]);
  const reprint = await deck('Reprint', [['bolt2', 2]], { any: 1 });
  const exact = await deck('Exact', [['bolt2', 2]]);
  await deck('Empty', []);
  await deck('Theirs', [['gone', 1]], { userId: 2 });

  let rows = await list(1);
  assert.deepStrictEqual(rows.map(r => r.name).sort(), ['Empty', 'Exact', 'Full', 'Reprint', 'Short'], 'only the user’s own decks');
  const f = named(rows, 'Full');
  assert.strictEqual(f.total_cards, 2);
  assert.strictEqual(f.side_cards, 1);
  assert.deepStrictEqual(f.value, { USD: 14 });
  assert.strictEqual(f.short_count, 0);
  assert.strictEqual(f.rule_problems, 0);
  assert.deepStrictEqual({ name: f.place.name, type: f.place.type }, { name: 'Red deck box', type: 'Deck Box' });
  assert.deepStrictEqual(f.pictures.map(p => p.id), ['guide', 'bolt'], 'the main deck’s dearest sits in the middle');
  const s = named(rows, 'Short');
  assert.strictEqual(s.short_count, 3, 'another user’s copies do not count');
  assert.deepStrictEqual(s.short_value, { USD: 4.5 });
  assert.strictEqual(named(rows, 'Reprint').short_count, 0, 'any printing counts');
  assert.strictEqual(named(rows, 'Exact').short_count, 2);
  assert.deepStrictEqual(named(rows, 'Empty').pictures, []);
  assert.strictEqual(named(rows, 'Empty').place, null);
  console.log('PASS: the deck list says what is short, what it is worth and where it is');

  // The list's one read answers as each deck's own page does.
  await checkoutDeck(full, 1);
  rows = await list(1);
  for (const id of [full, short, reprint, exact]) {
    const row = await db.get(`SELECT * FROM decks WHERE id = ?`, [id]);
    const own_ = [...(await deckAvailability(row, 1)).values()].reduce((n, p) => n + p.need, 0);
    assert.strictEqual(rows.find(r => r.id === id).short_count, own_, row.name);
  }
  assert.strictEqual(named(rows, 'Short').short_count, 4, 'a stack a deck is out with is not on hand for another');
  assert.strictEqual(named(rows, 'Full').checked_out, 1);
  console.log('PASS: the list and the deck page agree, copies out included');

  // The list's reads do not grow with the number of decks.
  const reads = [];
  const { all } = db;
  db.all = (...args) => { reads.push(args[0]); return all(...args); };
  const decks = await all(`SELECT * FROM decks WHERE user_id = 1`);
  await deckSummaries(decks, 1);
  db.all = all;
  assert.strictEqual(reads.length, 3, 'the cards, the copies and the deck boxes, once each');
  console.log('PASS: the deck list is read in a fixed number of queries');

  const cover = await call('put', '/:id', { params: { id: short }, body: { name: 'Short', cover_card_id: 'bolt' } });
  assert.strictEqual(cover.statusCode, 200);
  assert.strictEqual(named(await list(1), 'Short').pictures[1].id, 'bolt');
  await call('put', '/:id', { params: { id: short }, body: { name: 'Short' } });
  assert.strictEqual((await db.get(`SELECT cover_card_id FROM decks WHERE id = ?`, [short])).cover_card_id, 'bolt', 'absent keeps it');

  await returnDeck(full, 1);
  const preview = await call('post', '/preview', { body: { game: 'mtg', any_printing: false, decklist_text: '2 Bolt\n3 Gone\n1 Nothing Like It\nSideboard\n2 Guide' } });
  assert.strictEqual(preview.statusCode, 200);
  assert.deepStrictEqual(preview.body.lines.map(l => [l.card_id, l.quantity, l.have, l.board]),
    [['bolt', 2, 2, 'main'], ['gone', 3, 0, 'main'], ['guide', 2, 1, 'side']],
    'a name gets the printing that is owned');
  assert.deepStrictEqual(preview.body.missing_value, { USD: 14.5 });
  assert.deepStrictEqual(preview.body.unmatched, [{ name: 'Nothing Like It', quantity: 1 }]);
  console.log('PASS: a pasted list says what is owned before it is a deck');

  const copy = await call('post', '/', { body: { copy_of: full, name: 'Full (copy)' } });
  assert.strictEqual(copy.statusCode, 201);
  const made = await db.get(`SELECT * FROM decks WHERE id = ?`, [copy.body.id]);
  assert.deepStrictEqual([made.name, made.checked_out, made.game, made.user_id], ['Full (copy)', 0, 'mtg', 1]);
  assert.strictEqual((await db.get(`SELECT SUM(quantity) AS n FROM deck_cards WHERE deck_id = ?`, [copy.body.id])).n, 3);
  assert.strictEqual((await call('post', '/', { userId: 2, body: { copy_of: full } })).statusCode, 404);
  console.log('PASS: a deck can be copied, by its owner only');

  const unowned = { params: { id: short }, body: { card_id: 'bolt2', quantity: 3 } };
  assert.strictEqual((await call('post', '/:id/cards', unowned)).statusCode, 400);
  unowned.body.allow_missing = true;
  assert.strictEqual((await call('post', '/:id/cards', unowned)).statusCode, 200);
  console.log('PASS: a card that is not owned can be listed when asked for');

  assert.strictEqual((await call('put', '/:id/checkout', { params: { id: short } })).statusCode, 400);
  assert.strictEqual((await call('put', '/:id/checkout', { params: { id: short }, body: { partial: true } })).statusCode, 200);
  assert.ok((await db.get(`SELECT checked_out FROM decks WHERE id = ?`, [short])).checked_out);
  console.log('PASS: a short deck can be taken out as far as it goes');
}

async function cleanup() {
  try { db.dbConnection.close(); } catch { /* already closed */ }
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* not present */ }
  }
}

run().then(cleanup, async (error) => { console.error(error); await cleanup(); process.exitCode = 1; });
