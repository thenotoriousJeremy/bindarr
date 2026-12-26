// Custom cards can be scanned: their catalog is built from the cards here and
// their art, with nothing to fetch upstream.
//
// A custom card's picture is usually art added on this install (cardArt), not an
// image_url, and the build used to read image_url only, so a custom card could
// never reach a catalog. Now the build embeds added art first (the picture the
// app shows), then image_url, data: urls included; the cache phase has nothing to
// walk; and the scanner names a match from card_cache without asking for an
// image_url.
//
// The embedder is stubbed through start()'s `embedder` option: no model, no
// network. Run: `node test/customcardscan.test.js`
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// A directory of its own: cardArt keeps added art beside the database.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-customscan-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.CV_MODEL_DIR = path.join(dir, 'models');

const db = require('../src/db');
const games = require('../src/utils/games');
const cardArt = require('../src/cardArt');
const catalog = require('../src/catalog');
const cvScan = require('../src/cvScan');
const cardSets = require('../src/cardSets');
const { resolveCandidates } = require('../src/scanCandidates');

const DIM = 4;
const SET = 'custom-startrek1epremiere-0123abcd';
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const artDir = path.join(dir, 'card-art');

function embedder() {
  const seen = [];
  return {
    seen,
    // What the real one does with these two kinds of url, without the network.
    async fetch(u) {
      seen.push(u);
      if (u.startsWith('card-art:')) return fs.readFileSync(cardArt.resolve(u.slice(9)));
      if (u.startsWith('data:')) return Buffer.from(u.split(',')[1], 'base64');
      throw new Error(`no network in this test: ${u}`);
    },
    async embed() { return new Float32Array(DIM).fill(1); },
  };
}

async function build(opts = {}) {
  catalog.start('custom', 'English', opts);
  for (let i = 0; i < 2000 && catalog.state(); i++) await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(catalog.state(), null, 'the build finished');
  return catalog.lastResult();
}
const readMeta = () => JSON.parse(fs.readFileSync(catalog.metaPath('custom', 'English'), 'utf8'));

async function main() {
  await db.initDb();
  const card = (id, name, imageUrl) => db.run(
    `INSERT INTO card_cache (id, name, set_id, set_name, number, game, language, image_url)
     VALUES (?, ?, ?, 'Star Trek 1E: Premiere', ?, 'custom', 'English', ?)`,
    [id, name, SET, id.slice(-3), imageUrl]
  );
  await card('custom-st-001', 'Android Nightmares', '');
  await card('custom-st-002', 'Yellow Alert', PIXEL);
  await card('custom-st-003', 'No Picture', '');
  await card('custom-st-004', 'Both', 'https://img.test/004.jpg');
  fs.mkdirSync(artDir, { recursive: true });
  fs.writeFileSync(path.join(artDir, 'custom-st-001.png'), Buffer.from(PIXEL.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(artDir, 'custom-st-004.png'), Buffer.from(PIXEL.split(',')[1], 'base64'));
  cardArt.invalidate();

  const quiet = console.log;
  console.log = () => {};
  try {
    // --- 1. Custom cards are a scannable game whose sets are the ones made here. ---
    assert.ok(games.hasFeature('custom', 'scan'), 'custom cards can be scanned');
    assert.ok(games.scansLocally('custom'), 'and their catalog is built locally');
    assert.ok(!games.scansLocally('mtg'), 'no other game is');
    assert.deepStrictEqual(await cardSets.listAllSets('custom', 'English'), [SET], 'the sets are the cached ones');
    const behind = await catalog.setsBehind('custom', 'English');
    assert.deepStrictEqual(behind.pending, [], 'nothing is ever waiting to be fetched');

    // --- 2. A build embeds added art first, then image_url (data: too), never nothing.
    const e = embedder();
    const r = await build({ embedder: e });
    assert.strictEqual(r.phase, 'done', r.message);
    const meta = readMeta();
    assert.deepStrictEqual([...meta.ids].sort(), ['custom-st-001', 'custom-st-002', 'custom-st-004']);
    assert.deepStrictEqual([...e.seen].sort(), ['card-art:custom-st-001', 'card-art:custom-st-004', PIXEL].sort(),
      'added art wins over image_url, and nothing is downloaded');
    assert.match(meta.srcs['custom-st-001'], /^card-art:custom-st-001\?\d+-\d+$/, 'added art is recorded by time and size');
    assert.match(meta.srcs['custom-st-002'], /^data:sha256:[0-9a-f]{64}$/, 'a data: url is recorded by its hash');

    // --- 3. A rebuild reuses all of it, until a picture is replaced. ---------------
    const again = embedder();
    await build({ embedder: again });
    assert.deepStrictEqual(again.seen, [], 'nothing changed, nothing embedded');
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(artDir, 'custom-st-001.png'), later, later);
    const replaced = embedder();
    await build({ embedder: replaced });
    assert.deepStrictEqual(replaced.seen, ['card-art:custom-st-001'], 'a replaced picture is embedded again');

    // --- 4. What the panel counts includes cards whose only picture is added art. --
    const row = (await catalog.list()).find(c => c.game === 'custom' && c.lang === 'English');
    assert.strictEqual(row.withArt, 3, 'three of the four cards have a picture');
    const counts = await catalog.setCounts('custom', 'English');
    assert.deepStrictEqual(counts.sets[SET], { cached: 3, embedded: 3 });

    // --- 5. The scanner names a match even though its row has no image_url. --------
    const [named] = await resolveCandidates([{ cardId: 'custom-st-001', score: 0.9 }], { game: 'custom', langName: 'English' });
    assert.ok(named.card, 'the match resolves to the card');
    assert.strictEqual(named.card.name, 'Android Nightmares');
    assert.strictEqual(named.set, SET);

    // --- 6. One catalog, of every language; an address is never fetched. -----------
    const GERMAN = 'custom-deutsch-0123abcd';
    await db.run(
      `INSERT INTO card_cache (id, name, set_id, set_name, number, game, language, image_url)
       VALUES ('custom-de-001', 'Alarmstufe Gelb', ?, 'Deutsch', '1', 'custom', 'German', ?)`, [GERMAN, PIXEL]
    );
    await card('custom-st-005', 'Only An Address', 'http://192.0.2.1/005.jpg');
    assert.ok((await cardSets.listAllSets('custom', 'English')).includes(GERMAN), 'sets of every language');
    assert.deepStrictEqual((await catalog.setsBehind('custom', 'English')).pending, []);
    const all = embedder();
    catalog.start('custom', 'German', { embedder: all });
    await catalog.whenIdle();
    assert.strictEqual(catalog.lastResult().lang, 'English');
    assert.ok(readMeta().ids.includes('custom-de-001'), 'a German card is in it');
    assert.ok(!readMeta().ids.includes('custom-st-005'), 'an http picture is not downloaded');
    assert.ok(!all.seen.some(u => u.startsWith('http')));
    const rows = (await catalog.list()).filter(c => c.game === 'custom');
    assert.deepStrictEqual(rows.map(c => [c.lang, c.cached]), [['English', 6]], 'one row for the game');
    assert.deepStrictEqual((await catalog.setCounts('custom', 'German')).sets[GERMAN], { cached: 1, embedded: 1 });

    // --- 7. A replaced picture marks its set for the weekly update. -----------------
    assert.deepStrictEqual(await catalog.grownSets('custom', 'English'), []);
    const evenLater = new Date(Date.now() + 120000);
    fs.utimesSync(path.join(artDir, 'custom-st-001.png'), evenLater, evenLater);
    const setKey = games.bareSetId(SET);
    assert.deepStrictEqual(await catalog.grownSets('custom', 'English'), [setKey]);

    // --- 8. A deleted card and a removed picture leave the catalog, --------------
    //        also in a build of another set, and a deleted card is never offered.
    await db.run(`DELETE FROM card_cache WHERE id = 'custom-st-002'`);
    fs.rmSync(path.join(artDir, 'custom-st-001.png'));
    cardArt.invalidate();
    assert.deepStrictEqual(
      await resolveCandidates([{ cardId: 'custom-st-002', score: 0.9 }], { game: 'custom', langName: 'English' }), []);
    await build({ embedder: embedder(), sets: [GERMAN] });
    assert.deepStrictEqual([...readMeta().ids].sort(), ['custom-de-001', 'custom-st-004']);

    // --- 9. A photo of a card on a table gets a second row, of the card alone. ----
    const table = path.join(artDir, 'custom-st-004.png');
    const photo = embedder();
    photo.card = async () => Buffer.from('cut');
    const touch = (min) => { const t = new Date(Date.now() + min * 60000); fs.utimesSync(table, t, t); };
    touch(3);
    await build({ embedder: photo });
    assert.ok(readMeta().ids.includes('custom-st-004_back'), 'the cut-out is a row of the card');
    const cards = async () => (await catalog.list()).find(c => c.game === 'custom').built.rows;
    assert.strictEqual(await cards(), readMeta().ids.filter(id => !id.endsWith('_back')).length, 'counted once');
    await build({ embedder: embedder() });
    assert.ok(readMeta().ids.includes('custom-st-004_back'), 'reused with its card');
    touch(4);
    await build({ embedder: embedder() });
    assert.ok(!readMeta().ids.includes('custom-st-004_back'), 'no cut-out of the old picture stays');

    // A card inside a picture: card-shaped, upright, and not the whole of it.
    const box = (w, h) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
    assert.ok(cvScan.isCardInside(box(360, 500), 720, 960));
    assert.ok(!cvScan.isCardInside(box(400, 300), 420, 588), 'an art window');
    assert.ok(!cvScan.isCardInside(box(415, 580), 420, 588), 'the card is the picture');

    // --- 10. With no picture left, there is no catalog. ------------------------------
    await db.run(`UPDATE card_cache SET image_url = '' WHERE game = 'custom'`);
    fs.rmSync(path.join(artDir, 'custom-st-004.png'));
    cardArt.invalidate();
    await build({ embedder: embedder() });
    assert.ok(!fs.existsSync(catalog.metaPath('custom', 'English')), 'the old catalog is gone');
  } finally {
    console.log = quiet;
  }
  console.log('customcardscan: all assertions passed');
}

main().then(() => {
  db.close?.();
  // Windows keeps the database file open until the process is gone.
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* left in the temp dir */ }
  process.exit(0);
}, (err) => {
  console.error(err);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* left in the temp dir */ }
  process.exit(1);
});
