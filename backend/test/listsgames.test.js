// The lists page gets a list's sums for each game its cards are of: a list of any game can
// hold several, and the app shows one game at a time.
//
// A list can be scoped to any game in the registry (utils/games), and checking
// the game loads no part of the scan stack. routes/lists.js used to validate
// against the scan catalog's GAMES, which pulled in sharp and onnxruntime just to
// read a list of names (on the phone, the unavailable stand-ins for them), and
// tied which games a list could take to which ones can be scanned.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-lists-games-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';

const db = require('../src/db');
const games = require('../src/utils/games');
const listsRouter = require('../src/routes/lists');

const handler = (method, routePath) => listsRouter.stack
  .find(layer => layer.route?.path === routePath && layer.route.methods[method]).route.stack[0].handle;

async function call(handle, req) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handle({ params: {}, body: {}, user: { id: 1 }, ...req }, res);
  return res;
}

// Whether a backend source file has been required by anything so far.
const loaded = (file) => Object.keys(require.cache).some(k => k.replace(/\\/g, '/').endsWith(`/src/${file}`));

async function main() {
  try {
    await db.initDb();
    const create = handler('post', '/lists');
    const update = handler('put', '/lists/:id');

    for (const game of games.VALUES) {
      const res = await call(create, { body: { name: `${game} wants`, game } });
      assert.strictEqual(res.statusCode, 201, `${game}: ${JSON.stringify(res.body)}`);
      assert.strictEqual(res.body.game, game);
    }
    assert.ok(games.VALUES.includes('riftbound'), 'the registry lists Riftbound');

    const anyGame = await call(create, { body: { name: 'Anything', game: 'any' } });
    assert.strictEqual(anyGame.statusCode, 201);
    assert.strictEqual(anyGame.body.game, null);

    const unknown = await call(create, { body: { name: 'Chess', game: 'chess' } });
    assert.strictEqual(unknown.statusCode, 400);
    assert.strictEqual(unknown.body.error, 'Invalid game');

    const narrowed = await call(update, { params: { id: anyGame.body.id }, body: { game: 'riftbound' } });
    assert.strictEqual(narrowed.statusCode, 200, JSON.stringify(narrowed.body));
    assert.strictEqual(narrowed.body.game, 'riftbound');

    // One list of any game with two Pokémon cards (one of them owned), three copies of a
    // Magic card, and an unpriced one of Lorcana.
    const index = handler('get', '/lists');
    const mixed = (await call(create, { body: { name: 'Mixed', game: 'any' } })).body.id;
    const card = (id, game, price) => db.run(`INSERT INTO card_cache (id, name, game, price_trend) VALUES (?, ?, ?, ?)`, [id, id, game, price]);
    await card('sv1-1', 'pokemon', 2); await card('sv1-2', 'pokemon', 4); await card('mtg-a', 'mtg', 10); await card('lorcana-a', 'lorcana', null);
    await db.run(`INSERT INTO card_list_items (list_id, card_id, quantity_wanted) VALUES (?, 'sv1-1', 1), (?, 'sv1-2', 2), (?, 'mtg-a', 3), (?, 'lorcana-a', 1)`, [mixed, mixed, mixed, mixed]);
    await db.run(`INSERT INTO collection (card_id, user_id, quantity, game) VALUES ('sv1-1', 1, 1, 'pokemon')`);
    const listed = (await call(index, {})).body;
    assert.strictEqual(listed.length, games.VALUES.length + 2);
    const { summary, by_game: byGame } = listed.find(l => l.id === mixed);
    assert.deepStrictEqual(summary, { items: 4, complete: 1, wanted: 7, owned: 1, missing: 6, missing_value: { USD: 38 }, unpriced: 1 });
    assert.deepStrictEqual(byGame, {
      pokemon: { items: 2, complete: 1, wanted: 3, owned: 1, missing: 2, missing_value: { USD: 8 }, unpriced: 0 },
      mtg: { items: 1, complete: 0, wanted: 3, owned: 0, missing: 3, missing_value: { USD: 30 }, unpriced: 0 },
      lorcana: { items: 1, complete: 0, wanted: 1, owned: 0, missing: 1, missing_value: {}, unpriced: 1 },
    });
    assert.deepStrictEqual(listed.find(l => l.name === 'mtg wants').by_game, {});

    assert.ok(!loaded('catalog.js'), 'checking a list game loaded the scan catalog module (src/catalog.js)');
    assert.ok(!loaded('cvScan.js'), 'checking a list game loaded the scanner (src/cvScan.js)');
  } finally {
    try { db.dbConnection.close(); } catch { /* already closed */ }
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* not present */ }
    }
  }
}

main()
  .then(() => console.log('List game validation self-check passed'))
  .catch(error => { console.error(error); process.exitCode = 1; });
