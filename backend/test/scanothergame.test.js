// The scanner is told when a card looks like one of another game (POST /scan-match
// `others` -> `looksLike`, cvScan.lookElsewhere): only when its own game's catalog is
// not sure of the card, only for a game that was asked about and has a catalog, and never
// at the price of a long wait. The catalogs here are made up, so no model is needed.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const assert = require('assert');

const tmpDb = path.join(os.tmpdir(), `bindarr-scanothergame-${process.pid}.db`);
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
const cvScan = require('../src/cvScan');

const DIM = 128;
const ROWS = 200;
// The same "random" numbers on every run.
let seed = 7;
const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 - 0.5; };
const unit = (v) => { const length = Math.hypot(...v); return v.map(x => x / length); };
const anything = () => unit(Array.from({ length: DIM }, random));
// A photo of a card: its row, and as much noise as a middling picture has (cosine ~0.8).
const photo = (row) => { const noise = anything(); return unit(row.map((x, i) => x + 0.75 * noise[i])); };

const catalogs = {};
for (const game of ['pokemon', 'mtg', 'lorcana', 'riftbound']) {
  const rows = Array.from({ length: ROWS }, anything);
  catalogs[game] = { rows, ids: rows.map((_, i) => `${game}-t-${i}`), cat: Float32Array.from(rows.flat()) };
}

let server;
async function cleanup() {
  if (server && server.listening) await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => { try { db.dbConnection.close(() => resolve()); } catch { resolve(); } });
  remove();
}

async function main() {
  await db.initDb();
  for (const [game, { ids }] of Object.entries(catalogs)) {
    await db.run(
      `INSERT INTO card_cache (id, name, game, language, set_id, number, image_url)
       SELECT value, 'Card ' || value, ?, 'English', 'set', CAST(key AS TEXT), 'https://example.test/a.jpg' FROM json_each(?)`, [game, JSON.stringify(ids)]);
  }

  // What each game's catalog does when it is read: answer, take its time or fail.
  let loaded = [];
  let slow = {};
  const startAfresh = (behaviour = {}, present = ['pokemon', 'mtg', 'lorcana']) => {
    loaded = [];
    slow = behaviour;
    cvScan.setSource({
      hasModels: () => true,
      hasCatalog: (game) => present.includes(game),
      loadCatalog: async (game) => {
        loaded.push(game);
        if (slow[game] === 'broken') throw new Error('unreadable');
        if (slow[game]) await new Promise(resolve => setTimeout(resolve, slow[game]));
        const { ids, cat } = catalogs[game];
        return { cat, ids, n: ids.length, dim: DIM, local: true };
      },
    });
  };

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.user = { id: 1, role: 'member' }; next(); });
  const router = express.Router();
  require('../src/routes/collection/scan').register(router);
  app.use('/api', router);
  const base = await new Promise(resolve => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/api`));
  });
  const scan = async (game, embedding, others) => {
    const res = await fetch(`${base}/scan-match`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game, embedding, others }),
    });
    assert.strictEqual(res.status, 200);
    return res.json();
  };
  const log = console.log;
  console.log = () => {};   // cvScan says what it loads and finds

  try {
    // A Magic card under the Pokémon scanner.
    startAfresh();
    let answer = await scan('pokemon', photo(catalogs.mtg.rows[12]), ['mtg', 'lorcana']);
    assert.strictEqual(answer.notInCatalog, true);
    assert.strictEqual(answer.looksLike, 'mtg');
    assert.strictEqual(answer.game, 'pokemon', 'the answer itself stays about the game that was scanned');
    assert.ok(answer.candidates.length > 0 && answer.candidates.every(c => c.card.game === 'pokemon'), 'its closest cards are still there');

    // A card its own game knows: nothing is said, and no other catalog is even read.
    startAfresh();
    answer = await scan('pokemon', photo(catalogs.pokemon.rows[3]), ['mtg', 'lorcana']);
    assert.deepStrictEqual([answer.notInCatalog, answer.looksLike, answer.candidates[0].cardId], [false, undefined, 'pokemon-t-3']);
    assert.deepStrictEqual(loaded, ['pokemon']);

    // A card nobody knows.
    answer = await scan('pokemon', anything(), ['mtg', 'lorcana']);
    assert.deepStrictEqual([answer.notInCatalog, answer.looksLike], [true, undefined]);

    // Only the games that were asked about, that exist and that can be compared: Riftbound
    // has no catalog here, and the scanned game is not its own other.
    const rift = photo(catalogs.riftbound.rows[5]);
    assert.strictEqual((await scan('pokemon', rift, ['riftbound', 'pokemon', 'chess', 7, null])).looksLike, undefined);
    const magic = photo(catalogs.mtg.rows[40]);
    assert.strictEqual((await scan('pokemon', magic, ['lorcana'])).looksLike, undefined, 'a game that is switched off is not named');
    assert.strictEqual((await scan('pokemon', magic)).looksLike, undefined, 'an older app asks about none');
    assert.strictEqual((await scan('pokemon', magic, 'mtg')).looksLike, undefined);
    assert.strictEqual((await scan('lorcana', magic, ['pokemon', 'mtg'])).looksLike, 'mtg');
    assert.ok(!loaded.includes('riftbound'));

    // A catalog that cannot be read leaves the scan as it is.
    startAfresh({ mtg: 'broken' });
    answer = await scan('pokemon', magic, ['mtg', 'lorcana']);
    assert.deepStrictEqual([answer.notInCatalog, answer.looksLike], [true, undefined]);

    // One that takes long is not waited for; the next scan finds it in memory.
    startAfresh({ mtg: 2500 });
    const start = Date.now();
    assert.strictEqual((await scan('pokemon', magic, ['mtg'])).looksLike, undefined);
    assert.ok(Date.now() - start < 2300, `answered after ${Date.now() - start} ms`);
    await cvScan.load('mtg');
    assert.strictEqual((await scan('pokemon', magic, ['mtg'])).looksLike, 'mtg');
    assert.strictEqual(loaded.filter(game => game === 'mtg').length, 1);
  } finally {
    console.log = log;
    cvScan.setSource(null);
  }
  console.log('scanothergame ok');
}

main()
  .then(cleanup, async (err) => { await cleanup(); throw err; })
  .catch(err => { console.error(err); process.exitCode = 1; });
