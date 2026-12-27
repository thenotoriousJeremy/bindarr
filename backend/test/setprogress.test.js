// The Dashboard's set completion must measure every game's sets, Magic included.
//
// card_cache stores a Magic set as Scryfall's bare code ("mh3") and the `sets`
// table as "mtg-mh3", so the size lookup never matched and no Magic set ever
// appeared in the panel, however many of its cards were owned. Pokémon and
// Lorcana spell the id the same way in both tables and must keep working. The
// Magic sets arrive the way a real install gets them, through
// scryfallApi.fetchAndCacheSets, with Scryfall's /sets answered by an axios
// adapter. Run: `node test/setprogress.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-setprogress-test-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';
process.env.SCRYFALL_GAP_SCALE = '0';

const db = require('../src/db');
const scryfallApi = require('../src/scryfallApi');
const statsRouter = require('../src/routes/stats');
const completionRouter = require('../src/routes/setCompletion');

// Modern Horizons 3 prints "/303" on its cards and has 560 entries counting its
// showcase and borderless variants; Alpha prints no total at all.
scryfallApi.client.defaults.adapter = async (config) => {
  if (config.url !== '/sets') throw new Error(`Unexpected Scryfall request: ${config.url}`);
  return {
    data: { object: 'list', data: [
      { code: 'mh3', name: 'Modern Horizons 3', set_type: 'draft_innovation', card_count: 560, printed_size: 303, released_at: '2024-06-14' },
      { code: 'lea', name: 'Limited Edition Alpha', set_type: 'core', card_count: 295, released_at: '1993-08-05' },
    ] },
    status: 200, statusText: 'OK', headers: {}, config,
  };
};

const handler = statsRouter.stack.find(layer => layer.route?.path === '/stats').route.stack.at(-1).handle;
async function stats(query = {}) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ query, user: { id: 1 } }, res);
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  return res.body.setProgress;
}

async function main() {
  await db.initDb();
  await scryfallApi.fetchAndCacheSets(true);
  const mh3 = await db.get(`SELECT printed_total, total FROM sets WHERE id = 'mtg-mh3'`);
  assert.deepStrictEqual({ ...mh3 }, { printed_total: 303, total: 560 }, 'completion counts to the printed size');

  await db.run(`INSERT INTO sets (id, name, printed_total, total, game) VALUES ('sv1', 'Scarlet & Violet', 198, 258, 'pokemon')`);
  await db.run(`INSERT INTO sets (id, name, printed_total, total, game) VALUES ('lorcana-1', 'The First Chapter', 204, 204, 'lorcana')`);

  const cards = [
    ['sv1-1', 'Sprigatito', 'sv1', 'Scarlet & Violet', '1', 'pokemon', 'English'],
    ['sv1-2', 'Floragato', 'sv1', 'Scarlet & Violet', '2', 'pokemon', 'English'],
    ['mtg-breaker-en', 'Breaker of Creation', 'mh3', 'Modern Horizons 3', '1', 'mtg', 'English'],
    ['mtg-breaker-ja', 'Breaker of Creation', 'mh3', 'Modern Horizons 3', '1', 'mtg', 'Japanese'],
    ['mtg-emrakul', 'Emrakul, the World Anew', 'mh3', 'Modern Horizons 3', '6', 'mtg', 'English'],
    ['mtg-bolt', 'Lightning Bolt', 'lea', 'Limited Edition Alpha', '161', 'mtg', 'English'],
    ['lorcana-ariel', 'Ariel - On Human Legs', 'lorcana-1', 'The First Chapter', '1', 'lorcana', 'English'],
  ];
  for (const [id, name, setId, setName, number, game, language] of cards) {
    await db.run(`INSERT INTO card_cache (id, name, set_id, set_name, number, game, language) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, name, setId, setName, number, game, language]);
  }
  // One row per copy, as the app stores them: two English Breakers, one Japanese.
  for (const id of ['sv1-1', 'sv1-2', 'mtg-breaker-en', 'mtg-breaker-en', 'mtg-breaker-ja', 'mtg-emrakul', 'mtg-bolt', 'lorcana-ariel']) {
    await db.run(`INSERT INTO collection (card_id, user_id, quantity, condition, printing, language, list_type, game)
      VALUES (?, 1, 1, 'Near Mint', 'Normal', 'English', 'collection', ?)`, [id, cards.find(c => c[0] === id)[5]]);
  }

  const bySet = (rows) => Object.fromEntries(rows.map(r => [r.setId, [r.setName, r.ownedUnique, r.totalCards]]));
  assert.deepStrictEqual(bySet(await stats()), {
    sv1: ['Scarlet & Violet', 2, 198],
    // The Japanese Breaker is the same card of the set as the English one.
    mh3: ['Modern Horizons 3', 2, 303],
    lea: ['Limited Edition Alpha', 1, 295],
    'lorcana-1': ['The First Chapter', 1, 204],
  });

  // Four, the fullest first, and one with nothing missing last: Home shows what is in
  // progress.
  await db.run(`INSERT INTO sets (id, name, printed_total, total, game) VALUES ('lorcana-p', 'Promo', 1, 1, 'lorcana')`);
  await db.run(`INSERT INTO card_cache (id, name, set_id, set_name, number, game, language) VALUES ('lorcana-promo', 'Mickey Mouse', 'lorcana-p', 'Promo', '1', 'lorcana', 'English')`);
  await db.run(`INSERT INTO collection (card_id, user_id, quantity, list_type, game) VALUES ('lorcana-promo', 1, 1, 'collection', 'lorcana')`);
  assert.deepStrictEqual((await stats({ game: 'lorcana' })).map(s => [s.setId, s.percent]), [['lorcana-1', 0.5], ['lorcana-p', 100]]);
  assert.deepStrictEqual((await stats()).map(s => s.setId), ['sv1', 'mh3', 'lorcana-1', 'lea']);
  await db.run(`DELETE FROM collection WHERE card_id = 'lorcana-promo'`);

  // The per-game view keeps to its game.
  assert.deepStrictEqual(Object.keys(bySet(await stats({ game: 'mtg' }))).sort(), ['lea', 'mh3']);
  assert.deepStrictEqual(Object.keys(bySet(await stats({ game: 'lorcana' }))), ['lorcana-1']);

  // The Sets page: the same counts, the furthest first, with pictures, and what is
  // missing priced where the set's list is stored.
  const started = async (query) => {
    const page = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await completionRouter.stack.find(l => l.route?.path === '/started').route.stack.at(-1).handle({ query, user: { id: 1 } }, page);
    return page;
  };
  assert.strictEqual((await started({ game: 'chess' })).statusCode, 400);
  await db.run(`UPDATE card_cache SET image_url = id || '.png', price_trend = 5, price_currency = 'USD' WHERE id LIKE 'mtg-breaker%'`);
  await db.run(`INSERT INTO card_cache (id, name, set_id, set_name, number, game, language, price_trend, price_currency) VALUES ('mtg-other', 'Other', 'mh3', 'Modern Horizons 3', '7', 'mtg', 'English', 2.5, 'USD')`);
  await db.run(`INSERT INTO set_listings (game, language, set_id, card_ids) VALUES ('mtg', 'en', 'mh3', '["mtg-breaker-en","mtg-emrakul","mtg-other"]')`);
  const { sets } = (await started({ game: 'mtg' })).body;
  assert.deepStrictEqual(sets.map(s => [s.setId, s.game, s.lang, s.ownedUnique, s.totalCards]), [['mh3', 'mtg', 'en', 2, 3], ['lea', 'mtg', 'en', 1, 295]]);
  assert.deepStrictEqual([sets[0].pictures.sort(), sets[0].missing_value, sets[0].unpriced_missing], [['mtg-breaker-en.png', 'mtg-breaker-ja.png'], { USD: 2.5 }, 0]);
  assert.strictEqual(sets[1].missing_value, undefined, 'a set never opened has no list to price');
  // A card with no image_url is offered by id, for art added here (custom cards).
  assert.deepStrictEqual(sets[0].artless, ['mtg-emrakul'], 'the owned card with no image goes by id');
  assert.ok(sets[1].artless.length > 0 && sets[1].pictures.length === 0, 'and so do all of a set with none');
  assert.deepStrictEqual((await started({ games: 'pokemon,lorcana' })).body.sets.map(s => s.game).sort(), ['lorcana', 'pokemon']);

  // Cards sharing a number (#222): two owned are two, and the dashboard agrees with
  // the set page before the set was ever listed and after.
  const prize = [
  ['tcgplayer-513798', 'Mimikyu ex - 004', '004'],
  ['tcgplayer-515641', 'Basic Lightning Energy - 004', '004'],
  ['tcgplayer-622938', 'Basic Lightning Energy - 004 (Cosmos Holo)', '004'],
  ['tcgplayer-648328', 'Budew - 004/131', '004/131'],
  ['tcgplayer-703841', 'Budew - 004/131 (Cosmos Holo)', '004/131'],
];
  await db.run(`INSERT INTO sets (id, name, printed_total, total, game) VALUES ('tcgp-en-pps', 'Prize Pack Series Cards', 5, 5, 'pokemon')`);
  await db.run(`INSERT INTO card_cache (id, name, set_id, set_name, number, game) VALUES ('tcgdex-en-sv02-097', 'Mimikyu', 'sv02', 'Paldea Evolved', '097', 'pokemon')`);
  for (const [id, name, number] of prize) {
    await db.run(`INSERT INTO card_cache (id, name, set_id, set_name, number, game, language) VALUES (?, ?, 'tcgp-en-pps', 'Prize Pack Series Cards', ?, 'pokemon', 'English')`, [id, name, number]);
  }
  const add = (id) => db.run(`INSERT INTO collection (card_id, user_id, quantity, list_type, game) VALUES (?, 1, 1, 'collection', 'pokemon')`, [id]);
  await add('tcgdex-en-sv02-097');
  assert.strictEqual(bySet(await stats())['tcgp-en-pps'], undefined, 'nothing of the Prize Pack is owned');
  await add('tcgplayer-648328');
  await add('tcgplayer-513798');
  const expected = ['Prize Pack Series Cards', 2, 5];
  assert.deepStrictEqual(bySet(await stats())['tcgp-en-pps'], expected, 'before a listing');

  const getCompletion = completionRouter.stack.find(l => l.route?.path === '/' && l.route.methods.get).route.stack.at(-1).handle;
  const page = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await getCompletion({ query: { set: 'tcgp-en-pps', game: 'pokemon' }, user: { id: 1 } }, page);
  assert.strictEqual(page.statusCode, 200, JSON.stringify(page.body));
  assert.deepStrictEqual([page.body.summary.cards.owned, page.body.summary.cards.total], [2, 5]);
  assert.deepStrictEqual(bySet(await stats())['tcgp-en-pps'], expected, 'after a listing');
}

main()
  .then(() => console.log('Set progress self-check passed'))
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(() => {
    try { db.dbConnection.close(); } catch { /* already closed */ }
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* not present */ }
    }
  });
