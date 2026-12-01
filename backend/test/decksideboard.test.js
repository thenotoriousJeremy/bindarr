// Deck sideboards (#200), against real temporary SQLite and the real routers:
//   - an existing database's deck_cards is rebuilt with the board in its key, each
//     row a main deck row, with its index, its commander marks and its deck's
//     cascade kept (db/migrations.js);
//   - a decklist's sections, read the same way by deck creation and the
//     collection import (shared/decklist.mjs, through csvMappers);
//   - the deck routes: a card in both boards, moving a copy across, one board's
//     row removed, the totals the deck list shows, a deck made from a pasted list;
//   - a checkout holds the sideboard's copies too, and the missing list wants them;
//   - a backup carries each card's board, and one from before boards restores as
//     the main deck;
//   - a deck exported (writeDecklist) and pasted into a new deck comes back the same.
// The id remap (pokemonMigration.js) merging per board is pokemonmigration.test.js's.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-decksideboard-${process.pid}.db`);
for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(tmpDb + suffix); } catch { /* nothing to remove */ }
}
process.env.DB_PATH = tmpDb;
process.env.BINDARR_SKIP_PRE_MIGRATION_SNAPSHOT = '1';
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');
const scryfallApi = require('../src/scryfallApi');
const { parseDecklist, parseManaboxText } = require('../src/utils/csvMappers');
const { writeDecklist } = require('../../shared/decklist.mjs');

let server;
let userId;

async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* already gone */ }
  }
}

const mkUser = async (name) => (await db.run(
  `INSERT INTO users (username, password_hash, role, share_token) VALUES (?, 'x', 'admin', ?)`, [name, `share-${name}-${process.pid}`]
)).lastID;

// --- 1. The migration ------------------------------------------------------------

async function testMigration() {
  await db.initDb();
  userId = await mkUser('owner');
  // deck_cards put back the way a release before sideboards left it: its CREATE
  // TABLE of then, is_commander added by ALTER TABLE, and its index.
  await db.run(`PRAGMA foreign_keys = OFF`);
  await db.run(`DROP TABLE deck_cards`);
  await db.run(`
    CREATE TABLE deck_cards (
      deck_id INTEGER NOT NULL,
      card_id TEXT NOT NULL,
      quantity INTEGER DEFAULT 1,
      checked_out INTEGER DEFAULT 0,
      PRIMARY KEY(deck_id, card_id),
      FOREIGN KEY(deck_id) REFERENCES decks(id) ON DELETE CASCADE
    )`);
  await db.run(`ALTER TABLE deck_cards ADD COLUMN is_commander INTEGER NOT NULL DEFAULT 0`);
  await db.run(`CREATE INDEX idx_deck_cards_checkout ON deck_cards(deck_id, checked_out)`);
  await db.run(`PRAGMA foreign_keys = ON`);

  for (const [id, name] of [['mtg-old-a', 'Old A'], ['mtg-old-b', 'Old B']]) {
    await db.run(`INSERT INTO card_cache (id, name, game) VALUES (?, ?, 'mtg')`, [id, name]);
  }
  const deckId = (await db.run(`INSERT INTO decks (name, game, format, user_id) VALUES ('Old', 'mtg', 'Commander / EDH', ?)`, [userId])).lastID;
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity, checked_out, is_commander) VALUES (?, 'mtg-old-a', 1, 0, 1), (?, 'mtg-old-b', 7, 1, 0)`,
    [deckId, deckId]);
  await assert.rejects(
    db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity) VALUES (?, 'mtg-old-b', 1)`, [deckId]),
    /UNIQUE|PRIMARY KEY/, 'the old key allows a card once per deck'
  );

  // The upgrade.
  await db.initDb();

  const columns = await db.all(`PRAGMA table_info(deck_cards)`);
  assert.deepStrictEqual(columns.filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => c.name), ['deck_id', 'card_id', 'board'],
    'the board is part of the key');
  assert.deepStrictEqual(
    await db.all(`SELECT card_id, quantity, checked_out, is_commander, board FROM deck_cards WHERE deck_id = ? ORDER BY card_id`, [deckId]),
    [
      { card_id: 'mtg-old-a', quantity: 1, checked_out: 0, is_commander: 1, board: 'main' },
      { card_id: 'mtg-old-b', quantity: 7, checked_out: 1, is_commander: 0, board: 'main' },
    ],
    'every row is a main deck row, as it was'
  );
  const indexes = (await db.all(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'deck_cards'`)).map(r => r.name);
  assert.ok(indexes.includes('idx_deck_cards_checkout'), 'the index is back');
  assert.deepStrictEqual(await db.all(`PRAGMA foreign_key_check`), [], 'no foreign key broke');

  // A card in the deck and its sideboard both; a board the schema does not know refused.
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, quantity, board) VALUES (?, 'mtg-old-b', 2, 'side')`, [deckId]);
  await assert.rejects(db.run(`INSERT INTO deck_cards (deck_id, card_id, board) VALUES (?, 'mtg-old-a', 'maybe')`, [deckId]),
    /CHECK constraint failed/);

  // Booting again changes nothing.
  const before = (await db.get(`SELECT sql FROM sqlite_master WHERE name = 'deck_cards'`)).sql;
  await db.initDb();
  assert.strictEqual((await db.get(`SELECT sql FROM sqlite_master WHERE name = 'deck_cards'`)).sql, before);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM deck_cards WHERE deck_id = ?`, [deckId])).n, 3);

  // Deleting the deck still takes its cards, both boards.
  await db.run(`DELETE FROM decks WHERE id = ?`, [deckId]);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM deck_cards WHERE deck_id = ?`, [deckId])).n, 0);
  console.log('PASS: an existing deck_cards is rebuilt with the board in its key, every row the main deck\'s');
}

// --- 2. Reading a decklist's sections ------------------------------------------------

function testSections() {
  const read = (text) => parseDecklist(text).map(p => [p.quantity, p.name, p.board, p.commander]);
  const deckThenSide = [[4, 'Lightning Bolt', 'main', false], [2, 'Pyroblast', 'side', false]];
  for (const [form, text] of [
    ['//SIDEBOARD', '4 Lightning Bolt\n//SIDEBOARD\n2 Pyroblast'],
    ['// Sideboard', '4 Lightning Bolt\n// Sideboard\n2 Pyroblast'],
    ['[SIDEBOARD]', '4 Lightning Bolt\n[SIDEBOARD]\n2 Pyroblast'],
    ['SIDEBOARD:', '4 Lightning Bolt\nSIDEBOARD:\n2 Pyroblast'],
    ['Arena', 'Deck\n4 Lightning Bolt\n\nSideboard\n2 Pyroblast'],
    ['MTGO heading', '4 Lightning Bolt\nSideboard\n2 Pyroblast'],
    ['SB:', '4 Lightning Bolt\nSB: 2 Pyroblast'],
    ['a count after the heading', '4 Lightning Bolt\nSideboard (2)\n2 Pyroblast'],
    ['Archidekt tag', '4x Lightning Bolt (2x2) 117\n2x Pyroblast (ice) 213 [Sideboard{noDeck}]'],
    ['CRLF', '4 Lightning Bolt\r\n// Sideboard\r\n2 Pyroblast\r\n'],
  ]) {
    assert.deepStrictEqual(read(text), deckThenSide, form);
  }
  assert.deepStrictEqual(read('4 Lightning Bolt\n2 Pyroblast'), [[4, 'Lightning Bolt', 'main', false], [2, 'Pyroblast', 'main', false]],
    'a list without sections is the main deck');
  assert.deepStrictEqual(read('4 Lightning Bolt\n\n2 Pyroblast'), [[4, 'Lightning Bolt', 'main', false], [2, 'Pyroblast', 'main', false]],
    'a blank line alone starts no sideboard');
  assert.deepStrictEqual(read('4 Lightning Bolt\nSideboard\n2 Pyroblast\n// Creatures\n4 Goblin Guide'),
    [[4, 'Lightning Bolt', 'main', false], [2, 'Pyroblast', 'side', false], [4, 'Goblin Guide', 'main', false]],
    'any other heading ends the sideboard');
  // MTG Arena: Commander, Companion (listed again in the Sideboard: one card), Deck.
  assert.deepStrictEqual(read('Companion\n1 Lurrus of the Dream-Den (IKO) 226\n\nCommander\n1 Kenrith, the Returned King (ELD) 303\n\n'
    + 'Deck\n1 Sol Ring (C21) 263\n\nSideboard\n1 Lurrus of the Dream-Den (IKO) 226\n2 Pyroblast (ICE) 213'),
  [[1, 'Kenrith, the Returned King', 'main', true], [1, 'Sol Ring', 'main', false], [1, 'Lurrus of the Dream-Den', 'side', false], [2, 'Pyroblast', 'side', false]]);
  // ManaBox: the commander ends at its blank line; the deck has no heading of its own.
  assert.deepStrictEqual(read('// COMMANDER\n1 Zoraline, Cosmos Caller (BLB) 242\n\n1 Sol Ring (C21) 263\n\n// SIDEBOARD\n1 Pyroblast (ICE) 213\n\n// MAYBEBOARD\n1 Opt (XLN) 65'),
    [[1, 'Zoraline, Cosmos Caller', 'main', true], [1, 'Sol Ring', 'main', false], [1, 'Pyroblast', 'side', false], [1, 'Opt', null, false]]);

  // The collection import reads the same text: a sideboard card is a copy, and is
  // neither dropped (an "SB:" line used to be) nor doubled (Arena's companion).
  const copies = parseManaboxText('Companion\n1 Lurrus of the Dream-Den (IKO) 226\n\nDeck\n3 Lightning Bolt (2X2) 117\n\n'
    + 'Sideboard\n1 Lightning Bolt (2X2) 117\n1 Lurrus of the Dream-Den (IKO) 226\nSB: 2 Pyroblast (ICE) 213', { lines: true });
  assert.deepStrictEqual(copies.map(c => [c.name, c.quantity, c.row]),
    [['Lightning Bolt', 4, 5], ['Lurrus of the Dream-Den', 1, 9], ['Pyroblast', 2, 10]]);
  assert.strictEqual(copies[2].raw.line, 'SB: 2 Pyroblast (ICE) 213');
  const boards = parseManaboxText('3 Lightning Bolt (2X2) 117\n// Sideboard\n1 Lightning Bolt (2X2) 117\n// Maybeboard\n1 Opt (XLN) 65', { boards: true });
  assert.deepStrictEqual(boards.map(c => [c.name, c.quantity, c.board]), [['Lightning Bolt', 3, 'main'], ['Lightning Bolt', 1, 'side']],
    'a deck keeps its boards apart, and no Maybeboard card');
  console.log('PASS: every sideboard section form is read, by deck creation and the collection import alike');
}

// --- 3. The routes -------------------------------------------------------------------

function startApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => { req.user = { id: userId, role: 'admin', tcg_api_key: '' }; next(); });
  app.use('/api/decks', require('../src/routes/decks'));
  app.use('/api', require('../src/routes/lists'));
  app.use('/api', require('../src/routes/backup'));
  return new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`));
  });
}

let base;
async function call(method, url, body) {
  const res = await fetch(base + url, {
    method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const rows = async (deckId) => db.all(
  `SELECT card_id, board, quantity, is_commander FROM deck_cards WHERE deck_id = ? ORDER BY board, card_id`, [deckId]
);

const CARDS = [
  // id, name, set, number, type line
  ['mtg-bolt', 'Lightning Bolt', '2x2', '117', ['Instant']],
  ['mtg-bolt-m10', 'Lightning Bolt', 'm10', '146', ['Instant']],
  ['mtg-pyro', 'Pyroblast', 'ice', '213', ['Instant']],
  ['mtg-krenko', 'Krenko, Mob Boss', 'ddt', '52', ['Legendary', 'Creature', 'Goblin', 'Warrior']],
  ['mtg-mountain', 'Mountain', 'fdn', '279', ['Basic', 'Land', 'Mountain']],
];
async function own(cardId, copies) {
  for (let i = 0; i < copies; i++) {
    await db.run(`INSERT INTO collection (card_id, quantity, game, user_id) VALUES (?, 1, 'mtg', ?)`, [cardId, userId]);
  }
}

async function testRoutes() {
  for (const [id, name, set, number, words] of CARDS) {
    await db.run(`INSERT INTO card_cache (id, name, set_id, number, subtypes, game, language) VALUES (?, ?, ?, ?, ?, 'mtg', 'English')`,
      [id, name, set, number, JSON.stringify(words)]);
  }
  await own('mtg-bolt', 3);
  await own('mtg-pyro', 1);
  await own('mtg-mountain', 20);
  base = await startApp();

  const created = await call('POST', '/decks', { name: 'Burn', game: 'mtg', format: 'Modern' });
  assert.strictEqual(created.status, 201);
  const burn = created.body.id;

  // A card in both boards, each row its own count.
  assert.strictEqual((await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-bolt', quantity: 2 })).status, 200);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-bolt', quantity: 1, board: 'side' })).status, 200);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-pyro', quantity: 2, board: 'side' })).status, 400,
    'one Pyroblast owned');
  const short = await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-bolt', quantity: 2, board: 'side' });
  assert.strictEqual(short.status, 400, 'three Bolts owned: two in the deck leave one for the sideboard');
  assert.match(short.body.error, /only own 3 copies/);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-pyro', quantity: 1, board: 'nowhere' })).status, 400);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-pyro', quantity: 1, board: 'side' })).status, 200);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-mountain', quantity: 18 })).status, 200);
  assert.deepStrictEqual(await rows(burn), [
    { card_id: 'mtg-bolt', board: 'main', quantity: 2, is_commander: 0 },
    { card_id: 'mtg-mountain', board: 'main', quantity: 18, is_commander: 0 },
    { card_id: 'mtg-bolt', board: 'side', quantity: 1, is_commander: 0 },
    { card_id: 'mtg-pyro', board: 'side', quantity: 1, is_commander: 0 },
  ]);

  // What the deck list and the deck page say.
  const list = (await call('GET', '/decks')).body.find(d => d.id === burn);
  assert.deepStrictEqual([list.total_cards, list.side_cards, list.total_card_types], [20, 2, 2], 'the total is the main deck\'s');
  const page = (await call('GET', `/decks/${burn}`)).body;
  assert.deepStrictEqual(page.cards.map(c => [c.id, c.board, c.quantity, c.allocated_qty, c.missing_qty]), [
    ['mtg-bolt', 'main', 2, 2, 0], ['mtg-mountain', 'main', 18, 18, 0], ['mtg-bolt', 'side', 1, 1, 0], ['mtg-pyro', 'side', 1, 1, 0],
  ], 'main deck first; each row has the copies it can use');

  // Moving a copy across, one at a time; nothing is checked but the copies being there.
  assert.strictEqual((await call('POST', `/decks/${burn}/cards/mtg-bolt/move`, { from: 'main', to: 'side' })).status, 200);
  assert.deepStrictEqual((await rows(burn)).filter(r => r.card_id === 'mtg-bolt').map(r => [r.board, r.quantity]), [['main', 1], ['side', 2]]);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards/mtg-bolt/move`, { from: 'side', to: 'main', quantity: 3 })).status, 400,
    'not more copies than the board has');
  assert.strictEqual((await call('POST', `/decks/${burn}/cards/mtg-pyro/move`, { from: 'main', to: 'side' })).status, 404,
    'a card the board does not hold');
  assert.strictEqual((await call('POST', `/decks/${burn}/cards/mtg-bolt/move`, { from: 'side', to: 'side' })).status, 400);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards/mtg-pyro/move`, { from: 'side', to: 'main' })).status, 200);
  assert.deepStrictEqual((await rows(burn)).filter(r => r.card_id === 'mtg-pyro').map(r => [r.board, r.quantity]), [['main', 1]],
    'the last copy moved takes its row along');

  // Removing one board's row leaves the other.
  assert.strictEqual((await call('DELETE', `/decks/${burn}/cards/mtg-bolt?board=side`)).status, 200);
  assert.deepStrictEqual((await rows(burn)).filter(r => r.card_id === 'mtg-bolt').map(r => [r.board, r.quantity]), [['main', 1]]);
  assert.strictEqual((await call('DELETE', `/decks/${burn}/cards/mtg-bolt?board=both`)).status, 400);
  assert.strictEqual((await call('POST', `/decks/${burn}/cards`, { card_id: 'mtg-bolt', quantity: 2, board: 'side' })).status, 200);

  // A commander leads from the main deck only, and stops leading when it moves out whole.
  const edh = (await call('POST', '/decks', { name: 'Krenko', game: 'mtg', format: 'Commander / EDH' })).body.id;
  await own('mtg-krenko', 1);
  await call('POST', `/decks/${edh}/cards`, { card_id: 'mtg-krenko', quantity: 1 });
  assert.strictEqual((await call('PUT', `/decks/${edh}/cards/mtg-krenko/commander`, { commander: true })).status, 200);
  await call('POST', `/decks/${edh}/cards/mtg-krenko/move`, { from: 'main', to: 'side' });
  assert.deepStrictEqual(await rows(edh), [{ card_id: 'mtg-krenko', board: 'side', quantity: 1, is_commander: 0 }]);
  assert.strictEqual((await call('PUT', `/decks/${edh}/cards/mtg-krenko/commander`, { commander: true })).status, 404,
    'a sideboard card cannot lead');
  console.log('PASS: a card in both boards, copies moved across, one board removed, the totals');

  // --- Checkout holds the sideboard's copies too --------------------------------------
  // Burn: 1 Bolt in the deck, 2 in the sideboard, all three owned.
  assert.strictEqual((await call('PUT', `/decks/${burn}/checkout`)).status, 200);
  const held = await db.all(`SELECT card_id, COUNT(*) AS n FROM deck_allocations WHERE deck_id = ? GROUP BY card_id ORDER BY card_id`, [burn]);
  assert.deepStrictEqual(held, [{ card_id: 'mtg-bolt', n: 3 }, { card_id: 'mtg-mountain', n: 18 }, { card_id: 'mtg-pyro', n: 1 }],
    'the sideboard goes to the table with the deck');
  const pulls = (await call('GET', `/decks/${burn}/locations`)).body.find(p => p.card_id === 'mtg-bolt');
  assert.deepStrictEqual([pulls.required, pulls.found, pulls.missing], [3, 3, 0], 'the pull list has every copy of both boards');
  // Another deck finds none of those copies free.
  const second = (await call('POST', '/decks', { name: 'Second', game: 'mtg', format: 'Modern' })).body.id;
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, board, quantity) VALUES (?, 'mtg-bolt', 'side', 1)`, [second]);
  const refused = await call('PUT', `/decks/${second}/checkout`);
  assert.strictEqual(refused.status, 400);
  assert.match(refused.body.details[0], /Missing 1x Lightning Bolt/);
  assert.strictEqual((await call('PUT', `/decks/${burn}/return`)).status, 200);
  assert.strictEqual((await db.get(`SELECT COUNT(*) AS n FROM deck_allocations WHERE deck_id = ?`, [burn])).n, 0);

  // The missing list wants what the sideboard lacks: Second's Bolt is owned (Burn is
  // back), a second sideboard Pyroblast is not.
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, board, quantity) VALUES (?, 'mtg-pyro', 'side', 2)`, [second]);
  const missing = await call('POST', `/decks/${second}/missing-list`);
  assert.strictEqual(missing.status, 201);
  assert.deepStrictEqual(await db.all(`SELECT card_id, quantity_wanted FROM card_list_items WHERE list_id = ?`, [missing.body.list_id]),
    [{ card_id: 'mtg-pyro', quantity_wanted: 1 }]);
  console.log('PASS: a checkout holds the sideboard\'s copies, and the missing list wants them');

  return { burn, edh, second };
}

// --- 4. Export, then import, gives the same deck ------------------------------------------

async function testRoundTrip(burn) {
  // Krenko leads a Commander deck: a Commander section, then the deck, then its sideboard.
  const edh = (await call('POST', '/decks', { name: 'Goblins', game: 'mtg', format: 'Commander / EDH' })).body.id;
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, board, quantity, is_commander) VALUES
    (?, 'mtg-krenko', 'main', 1, 1), (?, 'mtg-mountain', 'main', 20, 0), (?, 'mtg-bolt-m10', 'main', 1, 0), (?, 'mtg-bolt', 'side', 1, 0)`,
  [edh, edh, edh, edh]);
  for (const [deckId, format] of [[burn, 'mtga'], [burn, 'plain'], [edh, 'mtga']]) {
    const deck = (await call('GET', `/decks/${deckId}`)).body;
    const text = writeDecklist(deck.cards, format, { commanders: deck.format === 'Commander / EDH' });
    const made = await call('POST', '/decks', { name: `Again ${deckId} ${format}`, game: 'mtg', format: deck.format, decklist_text: text });
    assert.strictEqual(made.status, 201, JSON.stringify(made.body));
    const want = (await rows(deckId)).map(r => (format === 'plain' ? { ...r, card_id: r.card_id.replace('-m10', '') } : r));
    assert.deepStrictEqual(await rows(made.body.id), want, `${format} of deck ${deckId}:\n${text}`);
  }

  // ManaBox's own export: its commander, the deck without a heading, its sideboard,
  // and a maybeboard that is no part of the deck.
  const realFetch = scryfallApi.bulkFetchByIdentifier;
  const realCache = scryfallApi.cacheCards;
  scryfallApi.bulkFetchByIdentifier = async (items) => {
    const found = [];
    for (const row of items) {
      const hit = await db.get(`SELECT id, name FROM card_cache WHERE set_id = ? AND number = ?`, [String(row.set_id).toLowerCase(), row.number]);
      if (hit) found.push({ row, card: { id: hit.id, name: hit.name, game: 'mtg' } });
    }
    return { cards: found.map(p => p.card), pairs: found, notFound: items.length - found.length };
  };
  scryfallApi.cacheCards = async () => {};
  try {
    const text = '// COMMANDER\n1 Krenko, Mob Boss (DDT) 52\n\n20 Mountain (FDN) 279\n1 Lightning Bolt (M10) 146\n\n'
      + '// SIDEBOARD\n1 Lightning Bolt (2X2) 117\n\n// MAYBEBOARD\n1 Pyroblast (ICE) 213\n';
    const made = await call('POST', '/decks', { name: 'From ManaBox', game: 'mtg', format: 'Commander / EDH', decklist_format: 'manabox', decklist_text: text });
    assert.strictEqual(made.status, 201, JSON.stringify(made.body));
    assert.deepStrictEqual(await rows(made.body.id), await rows(edh), 'the same deck as the one built by hand');
  } finally {
    scryfallApi.bulkFetchByIdentifier = realFetch;
    scryfallApi.cacheCards = realCache;
  }
  console.log('PASS: a deck exported and pasted into a new deck comes back the same, sideboard and commander too');
}

// --- 5. Backup and restore -------------------------------------------------------------

async function testBackup() {
  const decksNow = async () => {
    const out = [];
    for (const d of await db.all(`SELECT id, name FROM decks WHERE user_id = ? ORDER BY name`, [userId])) {
      out.push({ name: d.name, cards: await rows(d.id) });
    }
    return out;
  };
  const before = await decksNow();
  assert.ok(before.some(d => d.cards.some(c => c.board === 'side')), 'there is a sideboard to carry');

  const backup = (await call('GET', '/backup')).body;
  assert.ok(backup.data.deck_cards.every(r => r.board === 'main' || r.board === 'side'), 'each row says its board');
  const restored = await call('POST', '/backup/restore', { backup });
  assert.strictEqual(restored.status, 200, JSON.stringify(restored.body));
  assert.deepStrictEqual(await decksNow(), before, 'the decks come back board for board');

  // A backup from before sideboards names no board: each card is the main deck's.
  // A board this schema does not know is read as the main deck too.
  const old = JSON.parse(JSON.stringify(backup));
  const burnId = old.data.decks.find(d => d.name === 'Burn').id;
  old.data.deck_cards = old.data.deck_cards.filter(r => r.deck_id === burnId && r.board === 'main').map(({ board, ...row }) => row);
  old.data.deck_cards[0].board = 'Mainboard';
  old.data.decks = old.data.decks.filter(d => d.id === burnId);
  const again = await call('POST', '/backup/restore', { backup: old });
  assert.strictEqual(again.status, 200, JSON.stringify(again.body));
  const now = await decksNow();
  assert.deepStrictEqual(now.map(d => d.name), ['Burn']);
  assert.deepStrictEqual(now[0].cards, before.find(d => d.name === 'Burn').cards.filter(c => c.board === 'main'));
  console.log('PASS: a backup carries each card\'s board; an older one restores as the main deck');
}

async function main() {
  await testMigration();
  testSections();
  const { burn } = await testRoutes();
  await testRoundTrip(burn);
  await testBackup();
  console.log('decksideboard.test.js passed');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
