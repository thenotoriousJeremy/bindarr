// Cyberpunk TCG is a TCGplayer-catalogue game like Gundam: one registry entry
// (shared/games.json) on TCGplayer category 92, served by tcgcsvGameApi. Pinned
// here: the entry and its deck shape, the category the sync reads once the game
// is activated, the id dispatch, and a Cyberpunk-shaped product (TCGplayer's own
// extendedData names, lowercase as the mirror's bundles write them) through the
// shared normalizer — including the letter rarities ("R", "IS") its cards all
// come with, whose ranking is pinned in cardsortshared.test.js.
//
// Offline and pure: no request, no sync. Run: `node test/cyberpunk.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDb = path.join(os.tmpdir(), `bindarr-cyberpunk-${process.pid}.db`);
process.env.DB_PATH = tmpDb;
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';

const games = require('../src/utils/games');
const tcgcsv = require('../src/tcgcsvApi');
const tcgcsvGames = require('../src/tcgcsvGameApi');
const cardApi = require('../src/utils/cardApi');
const db = require('../src/db');

function cleanup() {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(tmpDb + suffix); } catch { /* not there */ }
  }
}

async function main() {
  // --- the registry entry -----------------------------------------------------
  const g = games.get('cyberpunk');
  assert.ok(g, 'cyberpunk is a registered game');
  assert.strictEqual(g.provider, 'tcgcsv');
  assert.deepStrictEqual(g.tcgplayerCategories, [92]);
  assert.strictEqual(g.defaultEnabled, false, 'off until someone turns it on, like the other catalogue games');
  assert.ok(games.hasFeature('cyberpunk', 'scan') && games.hasFeature('cyberpunk', 'decks') && games.hasFeature('cyberpunk', 'prices'));
  assert.strictEqual(g.scan.publishedIds, null, 'no published snapshot: scans need Bindarr\'s or a local catalog');
  assert.strictEqual(g.features.grading, false, 'no grading service for it: nothing on psacard.com or cardladder.com (checked 2026-12-29)');
  assert.strictEqual(g.psaBrand, null);
  assert.strictEqual(g.playset, 3, 'at most 3 copies of a card with an identical name and subtitle (rules 7.3.3)');
  assert.strictEqual(g.deck.defaultFormat, 'Standard');
  assert.strictEqual(g.deck.defaultSize, 53, 'a finished list: 40-50 main plus exactly 3 Legends');
  assert.deepStrictEqual(g.deck.sideboard, { max: 7 }, 'the sideboard holds up to 7');

  // --- the category and the ids -----------------------------------------------
  assert.strictEqual(tcgcsvGames.categoryOf('cyberpunk'), 92);
  assert.ok(tcgcsvGames.isTcgcsvGame('cyberpunk'));
  assert.ok(tcgcsv.OPTIONAL_SYNC_CATEGORIES.some(o => o.categoryId === 92 && o.game === 'cyberpunk' && o.catalogue),
    'category 92 is synced once the game is activated');
  assert.strictEqual(tcgcsvGames.cardIdFor('cyberpunk', 715043), 'cyberpunk-715043');
  assert.strictEqual(games.gameOfId('cyberpunk-715043'), 'cyberpunk');
  assert.strictEqual(cardApi.gameOf('cyberpunk-715043'), 'cyberpunk');
  assert.strictEqual(await cardApi.apiForGame('cyberpunk', 'English'), tcgcsvGames.forGame('cyberpunk'),
    'searches go to the TCGplayer catalogue, bound to Cyberpunk TCG');

  // --- a product as TCGplayer lists it: a Legend, RAM and all ------------------
  const legend = tcgcsvGames.normalizeProduct('cyberpunk', {
    productId: 715043,
    name: 'Goro Takemura - Vengeful Bodyguard (Rare)',
    number: '071',
    rarity: 'R',
    ext: { number: '071', rarity: 'R', cardtype: 'Legend', color: 'Green', tags: 'Arasaka;Corpo', cost: '0', power: '0', ram: 'x2' },
  }, 'cyberpunk-wtnc', 'Welcome to Night City');
  assert.strictEqual(legend.id, 'cyberpunk-715043');
  assert.strictEqual(legend.number, '71', 'a bare collector number displays unpadded, as in every game');
  assert.strictEqual(legend.supertype, 'Legend', 'what the deck builder counts three of, outside the size');
  assert.deepStrictEqual(legend.types, ['Green']);
  assert.deepStrictEqual(legend.subtypes, ['Arasaka', 'Corpo']);
  assert.strictEqual(legend.rarity, 'R', 'TCGplayer quotes its rarities as letters; they reach the card as they come');
  assert.strictEqual(legend.attributes.ram, 'x2', 'the RAM ceiling the Legend sets survives into the attributes');
  assert.strictEqual(legend.set_id, 'cyberpunk-wtnc');
  assert.strictEqual(legend.tcgplayer_url, 'https://www.tcgplayer.com/product/715043');
  assert.strictEqual(legend.price_source, 'tcgcsv');

  // --- setSymbols: official press-kit images, keyed by group id --------------------
  // TCGCSV groups carry no artwork, so the game entry names the publisher's own
  // product renders. Group ids, not names or codes: the only thing stable across
  // mirror versions, and codes are assigned (see tcgcsvGameApi.setCodes).
  const registry = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'shared', 'games.json'), 'utf8'));
  const entry = registry.find(g => g.value === 'cyberpunk');
  assert.ok(entry.setSymbols && Object.keys(entry.setSymbols).length >= 10, 'the main groups carry a symbol');
  for (const [groupId, url] of Object.entries(entry.setSymbols)) {
    assert.match(groupId, /^\d+$/, 'keyed by TCGcsv group id');
    const u = new URL(url);
    assert.strictEqual(u.protocol, 'https:');
    assert.strictEqual(u.host, 'images.ctfassets.net', 'the publisher CDN, hot-linked like all card art');
    assert.ok(u.searchParams.get('fm') === 'webp' && u.searchParams.get('w'), 'resized by the CDN, not shipped raw');
  }

  // Anyone can put a picture on that CDN: the page loads the publisher's folder only, and
  // a friend's post brings nothing from it.
  const { IMAGE_HOSTS, PAGE_IMAGE_SOURCES } = require('../src/utils/imageHosts');
  for (const url of Object.values(entry.setSymbols)) {
    assert.ok(PAGE_IMAGE_SOURCES.some(source => source.endsWith('/') && url.startsWith(source)), `the page may load ${url}`);
    assert.strictEqual(require('../src/friends/cards').cleanImage(url), null, 'not from a friend');
  }
  assert.ok(!IMAGE_HOSTS.concat(PAGE_IMAGE_SOURCES).includes('https://images.ctfassets.net'), 'never the whole host');

  console.log('cyberpunk.test.js: all assertions passed');
}

// The connection is closed before the files are removed: Windows will not unlink
// a database SQLite still holds open.
const closeDb = () => new Promise(ok => db.dbConnection.close(() => ok()));

main()
  .then(async () => { await closeDb(); cleanup(); process.exit(0); })
  .catch(async (err) => { console.error(err); await closeDb(); cleanup(); process.exit(1); });
