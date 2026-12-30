// The set page and Home's set progress for the games served from TCGplayer's
// catalogue (Yu-Gi-Oh!, One Piece, Digimon...): a set's listing is the cached
// catalogue (setListing.js), several cards of a set can share a number (one per
// rarity or artwork), and a set whose products changed is listed anew.
//
// Offline: the TCGCSV cache is written here and every request fails the test.
// Run: `node test/cataloguesets.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-cataloguesets-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.DEFAULT_ADMIN_PASSWORD = 'test-admin-password';
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';

const db = require('../src/db');
const games = require('../src/utils/games');
const setListing = require('../src/setListing');
const tcgcsv = require('../src/tcgcsvApi');
const tcgcsvGames = require('../src/tcgcsvGameApi');
const completionRouter = require('../src/routes/setCompletion');
const statsRouter = require('../src/routes/stats');

tcgcsv.client.defaults.adapter = async (config) => { throw new Error(`Unexpected TCGCSV request: ${config.url}`); };

const handlerOf = (router, p, method) => router.stack.find(l => l.route?.path === p && l.route.methods[method]).route.stack.at(-1).handle;
async function call(fn, { query = {}, body = {} } = {}) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(b) { this.body = b; return this; } };
  await fn({ query, body, user: { id: 1 } }, res);
  return res;
}
const getSet = (query) => call(handlerOf(completionRouter, '/', 'get'), { query });

// The TCGCSV cache as a sync leaves it, for one version of one category.
async function cache(version, category, groups) {
  await db.run(`UPDATE app_settings SET tcgcsv_data_version = ? WHERE id = 1`, [version]);
  const put = (p, rows) => db.run(
    `INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, ?, ?)`, [p, version, JSON.stringify(rows)]
  );
  await put(`/tcgplayer/${category}/groups`, groups.map(({ products, prices, ...g }) => g));
  for (const g of groups) {
    await put(`/tcgplayer/${category}/${g.groupId}/products`, g.products);
    await put(`/tcgplayer/${category}/${g.groupId}/prices`, g.prices || []);
  }
}

const YGO = 2;
const lob = {
  groupId: 501, name: 'Legend of Blue Eyes White Dragon', abbreviation: 'LOB', publishedOn: '2002-03-08T00:00:00',
  products: [
    { productId: 11, name: 'Tri-Horned Dragon', number: 'LOB-000', rarity: 'Secret Rare' },
    { productId: 12, name: 'Dark Magician (Ultra Rare)', number: 'LOB-005', rarity: 'Ultra Rare' },
    { productId: 13, name: 'Dark Magician (Common)', number: 'LOB-005', rarity: 'Common' },
    { productId: 14, name: 'Hitotsu-Me Giant', number: 'LOB-002', rarity: 'Common' },
  ],
  prices: [
    { productId: 11, subTypeName: 'Unlimited', marketPrice: 40 },
    { productId: 12, subTypeName: 'Unlimited', marketPrice: 30 },
    { productId: 14, subTypeName: 'Unlimited', marketPrice: 0.5 },
  ],
};
// A promo group that reuses the abbreviation, and one whose own has punctuation.
const promo = { groupId: 777, name: 'LOB Promos', abbreviation: 'LOB', publishedOn: '2003-01-01', products: [{ productId: 21, name: 'Kuriboh', number: 'LOB-P1' }] };
const deck = { groupId: 600, name: 'Starter Deck: Yugi', abbreviation: 'SDY-U', publishedOn: '2002-03-29', products: [{ productId: 31, name: 'Mystical Elf', number: 'SDY-001' }] };

async function main() {
  await db.initDb();

  // Every catalogue game has one, whatever is added to shared/games.json.
  for (const g of games.GAMES) assert.ok(setListing.supports(g.value), `${g.value} has a set page`);

  // --- nothing cached yet, and no way to fetch it -------------------------------------
  let res = await getSet({ set: 'digimon-bt1', game: 'digimon' });
  assert.strictEqual(res.statusCode, 502, 'a catalogue nobody could fetch is not "no such set"');

  // --- a set with a number two cards share ----------------------------------------------
  await cache('v1', YGO, [lob, promo, deck]);
  await db.run(`INSERT INTO tcgcsv_catalogues (game) VALUES ('yugioh')`);
  res = await getSet({ set: 'yugioh-lob' });
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.game, 'yugioh', 'the id says which game');
  assert.deepStrictEqual(res.body.cards.map(c => [c.id, c.number]),
    [['yugioh-11', 'LOB-000'], ['yugioh-14', 'LOB-002'], ['yugioh-12', 'LOB-005'], ['yugioh-13', 'LOB-005']]);
  assert.deepStrictEqual(
    [res.body.set.id, res.body.set.name, res.body.set.release_date, res.body.set.total],
    ['yugioh-lob', 'Legend of Blue Eyes White Dragon', '2002-03-08', 4]
  );
  assert.deepStrictEqual(res.body.summary.cards,
    { total: 4, owned: 0, missing: 4, percent: 0, missing_value: { USD: 70.5 }, unpriced_missing: 1 });
  assert.strictEqual(res.body.set.tcgplayer_set_code, undefined, 'two groups are "LOB", so the code names neither for Mass Entry');
  res = await getSet({ set: 'SDYU', game: 'yugioh' });
  assert.strictEqual(res.statusCode, 200, 'the bare code, in any case');
  assert.strictEqual(res.body.set.tcgplayer_set_code, 'SDY-U', "TCGplayer's own spelling");
  res = await getSet({ set: 'yugioh-nope', game: 'yugioh' });
  assert.strictEqual(res.statusCode, 404);
  console.log('PASS: a catalogue set is listed whole, from the cache');

  // --- owned, wanted, taken away: the card, not everything with its number --------------
  await db.run(`INSERT INTO collection (card_id, user_id, quantity, game) VALUES ('yugioh-13', 1, 1, 'yugioh')`);
  await db.run(`INSERT INTO collection (card_id, user_id, quantity, game) VALUES ('yugioh-31', 1, 1, 'yugioh')`);
  res = await getSet({ set: 'yugioh-lob', game: 'yugioh' });
  assert.deepStrictEqual(res.body.cards.filter(c => c.owned).map(c => c.id), ['yugioh-13']);
  const mine = await call(handlerOf(completionRouter, '/sets', 'get'), { query: { game: 'yugioh' } });
  assert.deepStrictEqual(mine.body.map(s => [s.set_id, s.owned]).sort(), [['yugioh-lob', 1], ['yugioh-sdyu', 1]]);

  // Home says what the set page says, listed (LOB) or not (the promos).
  await db.run(`INSERT INTO collection (card_id, user_id, quantity, game) VALUES ('yugioh-12', 1, 1, 'yugioh')`);
  const progress = async () => {
    const { body } = await call(handlerOf(statsRouter, '/stats', 'get'), { query: { game: 'yugioh' } });
    return Object.fromEntries(body.setProgress.map(s => [s.setId, [s.ownedUnique, s.totalCards]]));
  };
  assert.deepStrictEqual(await progress(), { 'yugioh-lob': [2, 4], 'yugioh-sdyu': [1, 1] });
  await db.run(`DELETE FROM set_listings`);
  assert.deepStrictEqual(await progress(), { 'yugioh-lob': [2, 4], 'yugioh-sdyu': [1, 1] }, 'and before anyone opened the set');

  const remove = handlerOf(completionRouter, '/remove', 'post');
  res = await call(remove, { body: { card_id: 'yugioh-12' } });
  assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
  assert.strictEqual(res.body.card_id, 'yugioh-12', 'the Ultra Rare, not the Common with its number');
  res = await call(remove, { body: { card_id: 'yugioh-12' } });
  assert.strictEqual(res.body.code, 'no_copy');
  console.log('PASS: copies count for their own card, on the set page and on Home');

  // --- the next version adds a card to the set --------------------------------------------
  await getSet({ set: 'yugioh-lob', game: 'yugioh' });
  assert.ok(await db.get(`SELECT 1 FROM set_listings WHERE set_id = 'yugioh-lob'`));
  await cache('v2', YGO, [{ ...lob, products: [...lob.products, { productId: 15, name: 'Exodia the Forbidden One', number: 'LOB-124' }] }, promo, deck]);
  assert.strictEqual((await tcgcsvGames.refreshCatalogue('yugioh')).cards, 5, 'only the set that changed is written');
  res = await getSet({ set: 'yugioh-lob', game: 'yugioh' });
  assert.strictEqual(res.body.cards.length, 5, 'the new card is on the set page at once, not when the listing is three days old');
  console.log('PASS: a set that changed is listed anew');

  // --- a registry setSymbols entry reaches the set row -----------------------------
  // Cyberpunk's groups carry no artwork of their own; the game's entry in
  // shared/games.json names the official press-kit image per group instead.
  const wtnc = {
    groupId: 24855, name: 'Welcome to Night City - Retail', abbreviation: '', publishedOn: '2026-11-14T00:00:00',
    products: [{ productId: 101, name: 'Goro Takemura - Vengeful Bodyguard (Rare)', number: '071', rarity: 'R' }],
  };
  await cache('v3', 92, [wtnc]);
  await db.run(`INSERT INTO tcgcsv_catalogues (game) VALUES ('cyberpunk')`);
  assert.strictEqual((await tcgcsvGames.refreshCatalogue('cyberpunk')).cards, 1, 'the category 92 group syncs');
  const row = await db.get(`SELECT symbol_url, logo_url FROM sets WHERE id = 'cyberpunk-g24855'`);
  assert.strictEqual(row.symbol_url, games.get('cyberpunk').setSymbols['24855'], 'the official press-kit image named by the game entry becomes the set symbol');
  assert.strictEqual(row.logo_url, '', 'and only the symbol: the press kit images are not logos');
  console.log('PASS: a setSymbols entry reaches the set row');
}

main()
  .then(() => console.log('Catalogue sets self-check passed'))
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => {
    try { db.dbConnection.close(); } catch { /* already closed */ }
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmpDb + suffix); } catch { /* not present */ }
    }
  });
