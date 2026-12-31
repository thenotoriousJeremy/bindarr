// A scan in a language that has a catalog of its own beside the English one: the two hold
// the same card, and that must neither make a question of it nor file the English one
// (scanCandidates.settleLanguages).
//
// Offline: the catalogs are made up here, and TCGdex is never asked.
// No framework — plain node + assert. Run: `node test/scanowncatalog.test.js`
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `bindarr-scanowncatalog-${process.pid}.db`);
process.env.BINDARR_DISABLE_TCGCSV_SYNC = '1';

const MODELS = fs.mkdtempSync(path.join(os.tmpdir(), 'bindarr-scanowncatalog-'));
process.env.CV_MODEL_DIR = MODELS;

// The scans below bring their embedding, so no model runs: it only has to be there.
require('onnxruntime-node').InferenceSession.create = async () => ({});

const db = require('../src/db');
const sc = require('../src/scanCandidates');
const { cacheNormalizedCards } = require('../src/utils/cardCache');

const hit = (id, score, name, langFallback) => ({ cardId: id, score, card: { id, name, language: langFallback ? 'English' : 'Portuguese', ...(langFallback && { langFallback }) } });
const ids = (list) => list.map(c => c.cardId);

// The whole way, from the catalogs on disk to what the scanner does with the answer.
async function scans() {
  const DIM = 128;
  let seed = 7;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 - 0.5; };
  const unit = (v) => { const length = Math.hypot(...v); return v.map(x => x / length); };
  const anything = () => unit(Array.from({ length: DIM }, random));
  const near = (v, by) => { const noise = anything(); return unit(v.map((x, i) => x + by * noise[i])); };
  const write = (suffix, lang, rows) => {
    fs.writeFileSync(path.join(MODELS, `milo-pokemon${suffix}-local.bin`), Buffer.from(Float32Array.from(rows.flatMap(r => r.vec)).buffer));
    fs.writeFileSync(path.join(MODELS, `milo-pokemon${suffix}-local.json`), JSON.stringify({ dim: DIM, ids: rows.map(r => r.id), srcs: {}, game: 'pokemon', lang }));
  };
  for (const model of ['cornelius', 'milo']) fs.writeFileSync(path.join(MODELS, `${model}.onnx`), '');
  // Chinese card 0 is English card 0. English card 1 is missing in Chinese, where card 1
  // looks a good deal like it.
  const art = Array.from({ length: 40 }, anything);
  const lookalike = near(art[1], 1.1);
  const chinese = art.map((vec, i) => ({ id: `tcgdex-zh-tw-x-${i}`, vec: i === 1 ? lookalike : i ? anything() : near(vec, 0.3) }));
  write('', 'English', art.map((vec, i) => ({ id: `tcgdex-en-x-${i}`, vec })));
  write('-chinese (traditional)', 'Chinese (Traditional)', chinese);
  await cacheNormalizedCards([
    ...art.map((_, i) => ({ id: `tcgdex-en-x-${i}`, game: 'pokemon', set_id: 'x', set_name: 'X', number: String(i), name: `Card ${i}`, language: 'English', image_url: 'https://pictures/x.jpg' })),
    ...art.map((_, i) => ({ id: `tcgdex-zh-tw-x-${i}`, game: 'pokemon', set_id: 'c', set_name: 'C', number: String(i), name: `卡 ${i}`, language: 'Chinese (Traditional)', image_url: 'https://pictures/c.jpg' })),
  ], 'pokemon');
  const tcgdexApi = require('../src/tcgdexApi');
  tcgdexApi.getPrintingInLang = async () => null;
  const { scanDecision } = await import('../../frontend/src/components/scanner/scanDecision.js');

  const app = require('express')();
  app.use(require('express').json(), (req, res, next) => { req.user = { id: 1, role: 'member' }; next(); });
  require('../src/routes/collection/scan').register(app);
  const server = http.createServer(app);
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const scan = async (vec) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/scan-match`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ game: 'pokemon', lang: 'zh-tw', embedding: vec }),
    });
    assert.strictEqual(res.status, 200);
    return scanDecision(await res.json());
  };
  // Halfway between the two of card 0: neither catalog's is the better match.
  const both = (a, b) => unit(a.map((x, i) => x + b[i]));
  let said = await scan(both(art[0], chinese[0].vec));
  assert.deepStrictEqual([said.top.cardId, said.confidentPick], ['tcgdex-zh-tw-x-0', true], 'the Chinese card, and no question');
  said = await scan(both(art[1], lookalike));
  assert.strictEqual(said.confidentPick, false, 'two pictures it could be are a question');
  said = await scan(near(art[1], 0.3));
  assert.deepStrictEqual([said.top.cardId, said.confidentPick], ['tcgdex-en-x-1', true], 'a card the Chinese catalog lacks is the English one, as before');
  await new Promise(done => server.close(done));
}

async function main() {
  await db.initDb();

  // --- one card found in both catalogs is one candidate, with the better score
  const own = hit('pt-1', 0.83, 'Bruxish');
  const again = { ...hit('pt-1', 0.82, 'Bruxish'), cardId: 'en-1' };
  const other = hit('pt-2', 0.64, 'Chatot');
  assert.deepStrictEqual(sc.settleLanguages([own, again, other]), [own, other]);

  // --- an English card of the same picture goes behind the one of the language ...
  const english = { ...hit('en-9', 0.85, 'Pal Pad', 'Portuguese'), sameArt: ['pt-1'] };
  const settled = sc.settleLanguages([english, own, other]);
  assert.deepStrictEqual(ids(settled), ['pt-1', 'pt-2', 'en-9']);
  assert.ok(settled.every(c => !('sameArt' in c)), 'what it was told by is not sent');
  // ... but not when it is clearly the better match, nor when the picture is another one
  assert.deepStrictEqual(ids(sc.settleLanguages([english, own], { margin: 0.01 })), ['en-9', 'pt-1']);
  assert.deepStrictEqual(ids(sc.settleLanguages([{ ...english, sameArt: [] }, own])), ['en-9', 'pt-1']);

  // --- candidates nothing could name are left as they are
  const bare = [{ productId: 1, score: 0.9 }, { productId: 2, score: 0.8 }];
  assert.deepStrictEqual(sc.settleLanguages(bare), bare);
  assert.deepStrictEqual(sc.settleLanguages(undefined), []);

  // --- nor is the English card another printing to ask about (many share its name)
  const opts = { game: 'pokemon', langName: 'Chinese (Traditional)', userId: null, strongSim: 0.55, strongMargin: 0.04 };
  const machamp = [hit('cht-1', 0.866, 'Machamp VMAX'), { ...hit('en-1', 0.839, 'Machamp VMAX', 'Chinese (Traditional)'), sameArt: ['cht-1'] }];
  assert.strictEqual((await sc.breakPrintingTies(sc.settleLanguages(machamp), opts)).ambiguousPrinting, false);
  const two = [hit('cht-1', 0.866, 'Machamp VMAX'), hit('cht-2', 0.86, 'Machamp VMAX')];
  assert.strictEqual((await sc.breakPrintingTies(two, opts)).ambiguousPrinting, true, 'two of the language still are');
  const twoEnglish = [hit('en-1', 0.866, 'Machamp VMAX', 'Korean'), hit('en-2', 0.86, 'Machamp VMAX', 'Korean')];
  assert.strictEqual((await sc.breakPrintingTies(twoEnglish, opts)).ambiguousPrinting, true, 'and two English ones, where there is nothing else');

  await scans();
  fs.rmSync(MODELS, { recursive: true, force: true });
  console.log('scanowncatalog: ok');
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
