// Pasting a list into a deck that has cards (POST /api/decks/:id/match): the counts
// are added to what is there, never put over it, and a name means only the card of
// that name (a search's first hit used to go in: "Island" added Island Sanctuary).
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-deckimport-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
delete process.env.DEFAULT_ADMIN_PASSWORD;

const express = require('express');
const db = require('../src/db');

async function main() {
  await db.initDb();
  const userId = (await db.run(`INSERT INTO users (username, password_hash, role, share_token) VALUES ('import', 'x', 'member', 'importtoken')`)).lastID;

  const card = async (id, name, owned, { number = '1', set = 'lea', game = 'mtg', supertype = 'MTG', subtypes = [], printed = null } = {}) => {
    await db.run(
      `INSERT INTO card_cache (id, name, printed_name, game, set_id, number, language, supertype, subtypes) VALUES (?, ?, ?, ?, ?, ?, 'English', ?, ?)`,
      [id, name, printed, game, set, number, supertype, JSON.stringify(subtypes)]
    );
    for (let i = 0; i < owned; i++) await db.run(`INSERT INTO collection (card_id, user_id, quantity, list_type) VALUES (?, ?, 1, 'collection')`, [id, userId]);
  };
  await card('island', 'Island', 25, { subtypes: ['Basic', 'Land', 'Island'] });
  await card('sanctuary', 'Island Sanctuary', 2);
  await card('bolt', 'Lightning Bolt', 10, { number: '161' });
  await card('eowyn', 'Éowyn, Fearless Knight', 1);
  await card('delver', 'Delver of Secrets // Insectile Aberration', 2);
  await card('forest-only-sanctuary', 'Forest Sanctuary', 3);

  const deckId = (await db.run(`INSERT INTO decks (name, game, format, user_id) VALUES ('d', 'mtg', 'Modern', ?)`, [userId])).lastID;
  await db.run(`INSERT INTO deck_cards (deck_id, card_id, board, quantity) VALUES (?, 'island', 'main', 20)`, [deckId]);

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use((req, res, next) => { req.user = { id: userId, role: 'member' }; next(); });
  app.use('/api/decks', require('../src/routes/decks'));
  const server = await new Promise(resolve => { const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s)); });
  const match = async (text, id = deckId) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/decks/${id}/match`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decklist_text: text }),
    });
    return { status: res.status, lines: (await res.json()).lines };
  };
  const brief = (lines) => lines.map(l => [l.card_id, l.board, l.requested, l.in_deck, l.added, l.set]);

  try {
    // 20 Islands in the deck and "2 Island" pasted: 22, or 2 if asked to replace.
    assert.deepStrictEqual(brief((await match('2 Island')).lines), [['island', 'main', 2, 20, 22, 2]]);
    // Two lines for one card are one count, and no more than are owned.
    assert.deepStrictEqual(brief((await match('4 Island\n6 Island (LEA) 1')).lines), [['island', 'main', 10, 20, 25, 10]]);
    // Both boards share the copies owned.
    assert.deepStrictEqual(brief((await match('4 Island\nSideboard\n4 Island')).lines),
      [['island', 'main', 4, 20, 24, 4], ['island', 'side', 4, 0, 1, 4]]);
    // The format's copy limit holds, so that the deck takes what is sent.
    assert.deepStrictEqual(brief((await match('9 Lightning Bolt')).lines), [['bolt', 'main', 9, 0, 4, 4]]);

    // Only the card of that name: not one that contains it, not an unowned one.
    const none = (await match('1 Sanctuary\n1 Forest\n1 Isle')).lines;
    assert.deepStrictEqual(none.map(l => [l.name, l.card_id, l.added]), [['Sanctuary', null, 0], ['Forest', null, 0], ['Isle', null, 0]]);
    // Case, accents, punctuation and a double-faced card's front face are one name.
    const same = (await match('1 eowyn fearless knight\n1 Delver of Secrets\n1 Delver of Secrets / Insectile Aberration')).lines;
    assert.deepStrictEqual(same.map(l => [l.card_id, l.requested]), [['eowyn', 1], ['delver', 2]]);

    // A list far longer than the search limit (300 in 15 minutes) is one request.
    const long = await match(Array.from({ length: 400 }, (_, i) => `1 Nobody ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`).join('\n'));
    assert.strictEqual(long.status, 200);
    assert.strictEqual(long.lines.length, 400);

    assert.strictEqual((await match('1 Island', deckId + 99)).status, 404);
    console.log('PASS: a pasted list adds to the deck, by exact names');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => db.dbConnection.close(() => resolve()));
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(tmpDb + suffix, { force: true });
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
