// CollectorVision scan pipeline: cornelius (corners) -> dewarp -> milo (embed)
// -> cosine over a prebuilt catalog.
//
// This replaces the ORB/BoVW/dHash stack for MTG. Measured on the same 100-card
// noisy sample as scripts/eval-global-index.mjs:
//
//   hash 250 + BoVW 10 + ORB verify   78.0% exact / 88.0% right card / 1187 ms
//   cornelius + milo (this)           76.0% exact / 90.0% right card /  310 ms
//
// It also replaces ~2.6 GB of per-set ORB indexes and whole-game rollups with
// two ONNX files and one 56 MB catalog, so there is no index build at all.
//
// LICENSING: both models are AGPL-3.0 (https://huggingface.co/HanClinto/milo,
// https://huggingface.co/HanClinto/cornelius). Bindarr is MIT. Shipping this
// enabled is a licensing decision, not just a technical one — see docs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { MAX_INPUT_PIXELS, FORMATS } = require('./utils/photoLimits');
const ort = require('onnxruntime-node');
const { loadNpz } = require('./utils/npz');
const games = require('./utils/games');
const { markSameArt } = require('./utils/sameArt');
// Where the models and catalogs live (CV_MODEL_DIR): defined once, in modelAssets.
const { MODEL_DIR } = require('./utils/modelAssets');
// What the models take (input sizes, ImageNet normalisation, the corner gate) and
// the dewarp geometry are shared with the browser and the phone, in one copy each.
// require() of an ES module: Node 22.12+, the documented floor.
const {
  CORN_SIZE, EMBED_SIZE, DEWARP_SOURCE_WIDTH, SHARPNESS_GATE, imagenetChw, dewarpTransform,
} = require('../../shared/scanModel.mjs');
const { warpPerspectiveRgb } = require('../../shared/imgproc.mjs');

// Cosine at which a match is confident enough to auto-fill. Correct matches on
// the eval sample sat at 0.55-0.95; the one confident wrong answer sat at 0.88,
// so the margin below does the work this number cannot.
//
// The scan route uses both to break ties between printings of one artwork
// (scanCandidates.breakPrintingTies): above STRONG_SIM the CARD is known, and
// same-art candidates within STRONG_MARGIN of the top are the printing in doubt.
const STRONG_SIM = 0.55;
const STRONG_MARGIN = 0.04;
// "Nothing here is your card." A sweep always returns its nearest row, so a card
// the catalog has never heard of comes back looking exactly like one it has —
// which is how Japanese Pokemon scans returned wrong cards for sets TCGdex has no
// data for.
//
// The gate is how far the winner stands above its own neighbourhood (ranks 2-11),
// NOT its absolute cosine, because absolute cosine tracks photo quality and the
// gap does not. Measured by scripts/measure-scan-floor.js over 60 cards per
// catalog, each searched with its own row masked out so it IS a missing card:
//
//   strangers accepted        reference-quality input   blurred/tilted/dim input
//     absolute cosine >= 0.65   31-41 of 60               15-19 of 60
//     gap >= 0.10               12 of 60                  11-12 of 60
//
// One threshold, same behaviour on a good photo and a bad one, over both the 3,296
// row Japanese catalog and the 21,771 row English one — and no correct answer was
// rejected in any of the four runs (worst genuine gap 0.105, in English/harsh).
// The strangers that do pass are cards whose ARTWORK is reprinted elsewhere in the
// catalog: right art, wrong printing, which no similarity gate can separate and
// which the client's same-name check already routes to the picker.
//
// Erring low is deliberate. A rejected correct answer still shows its candidate
// list with the right card on top and only loses the auto-add; an accepted
// stranger files the wrong card.
const GAP_FLOOR = Number(process.env.CV_SCAN_GAP || 0.10);
// Ranks 2..GAP_K define "the neighbourhood". Wider than the 8 candidates a scan
// returns so the measure does not move when topK does.
const GAP_K = 11;
// How long a scan waits for the catalogs of other games (lookElsewhere). Each is read
// from disk once, on first use, and Magic's is 56 MB: a scan that would wait longer is
// answered without them, and the next one finds them in memory.
const OTHERS_WAIT_MS = 1500;
// Test-time augmentation used to live here: two extra dewarps of the same card
// at 0.92x/1.08x crop tightness, averaged as unit vectors. It bought 76 -> 81%
// exact printing on the 100-card sample (right-card was unmoved at 90%) and cost
// two extra milo forward passes — ~100 ms of a ~255 ms scan. Removed for latency;
// the git history has the implementation if that accuracy is wanted back.

// Two threads, where there are two cores. A scan is mostly milo's one run, which holds up the
// whole server while it lasts, and a second thread nearly halves it: 195 ms to 104 on a
// dual-core Pentium, for the same embedding to the last bit. With four it needs 99.
//
// Not spinning, which is ORT's default and no faster: the second thread would keep a core
// busy waiting for more work, for up to 390 ms after every scan.
//
// A function, because `os` cannot be called on a phone (embedded/aliases.js).
const sessionOptions = () => ({
  intraOpNumThreads: Math.min(2, os.availableParallelism()),
  interOpNumThreads: 1,
  executionMode: 'sequential',
  extra: { session: { intra_op: { allow_spinning: '0' } } },
});

// The two models are game-independent — a card is a card to the corner detector
// and the embedder. Only the catalog differs, so sessions load once and catalogs
// load per game, on first use of that game.
let models = null;
const catalogs = {};   // game -> { cat, ids, n, dim } (or an in-flight promise)

// Device mode (embedded/index.js): no catalog files and no native ONNX runtime. The
// phone app downloads the published catalogs itself, runs milo in its WebView and
// sends the embedding, so all this module does there is the sweep. setSource()
// hands it those catalogs:
//   { hasModels(), hasCatalog(game), loadCatalog(game) -> { cat, ids, n, dim } }
// A server never calls it, and every path below behaves as it always has.
let source = null;
function setSource(s) {
  source = s;
  models = null;
  for (const key of Object.keys(catalogs)) delete catalogs[key];
}

// English keeps the bare filename so existing builds stay valid; other languages
// get their own catalog, because a language whose card text AND set structure
// differ (Japanese Pokemon) cannot be reached from the English one.
const suffix = (lang) => (!lang || lang === 'en' || lang === 'English' ? '' : `-${String(lang).toLowerCase()}`);
const localBin = (game, lang) => path.join(MODEL_DIR, `milo-${game}${suffix(lang)}-local.bin`);
const localMeta = (game, lang) => path.join(MODEL_DIR, `milo-${game}${suffix(lang)}-local.json`);

function catalogPath(game) {
  return path.join(MODEL_DIR, `milo-${game}.npz`);
}

// How a PUBLISHED catalog keys its rows: TCGplayer product ids (Pokémon,
// Lorcana) or the provider's own card id, unprefixed (Magic). From the registry;
// a locally built catalog is always keyed by card_cache.id whatever this says.
const publishedIds = (game) => games.get(game)?.scan?.publishedIds || 'cardId';
// A card id with its game prefix stripped, which is how a published catalog
// that keys by provider id writes it.
const ID_PREFIX_RE = new RegExp(`^(?:${games.VALUES.map(g => g.replace(/[^a-z0-9]/gi, '')).join('|')})-`);

// A locally built catalog wins when present. Its ids are card_cache primary keys,
// so every hit resolves by construction — which the published Pokemon catalog
// cannot promise, being keyed by TCGplayer product ids of which only ~24% map to
// a card this install has ever cached.
function hasLocal(game, lang) {
  if (source) return false;   // local builds need sharp and a disk; a phone has neither
  return fs.existsSync(localBin(game, lang)) && fs.existsSync(localMeta(game, lang));
}

// A catalog downloaded from Bindarr's own release (catalogReleases.js). Keyed by
// card ids like a local build, so it counts as one everywhere below.
function hasBindarr(game, lang) {
  if (source) return false;
  return require('./catalogReleases').isInstalled(game, lang || 'English');
}
const hasOwn = (game, lang) => hasLocal(game, lang) || hasBindarr(game, lang);

const modelsPresent = () => (source ? source.hasModels()
  : fs.existsSync(path.join(MODEL_DIR, 'cornelius.onnx')) && fs.existsSync(path.join(MODEL_DIR, 'milo.onnx')));
const publishedPresent = (game) => (source ? source.hasCatalog(game) : fs.existsSync(catalogPath(game)));

function isBuilt(game = 'mtg', lang) {
  if (!modelsPresent()) return false;
  if (hasOwn(game, lang)) return true;
  // No catalog in that language. English can still answer WHICH card it is —
  // the artwork is the same in every language — so the caller may still want
  // this pipeline and re-express the answer afterwards. Only report unbuilt
  // when even English is missing.
  return hasOwn(game) || publishedPresent(game);
}

// The languages this game has a catalog OF ITS OWN in.
//
// isBuilt() answers a different question — "can a scan work at all" — and it is
// true for every language, because English is the fallback for all of them. That
// is the right answer for the scan route and the wrong one for the language
// picker, which was offering fifteen languages with no hint that fourteen of them
// would be answered by the English catalog and filed as English printings.
function builtLangs(game = 'mtg') {
  const names = require('./utils/languages').LANGUAGES.map(l => l.name);
  const out = names.filter(l => hasOwn(game, l));
  // English also answers from a published .npz, which is not a local build.
  if (!out.includes('English') && publishedPresent(game)) out.unshift('English');
  return out;
}

function loadModels() {
  if (!models) {
    models = Promise.all([
      ort.InferenceSession.create(path.join(MODEL_DIR, 'cornelius.onnx'), sessionOptions()),
      ort.InferenceSession.create(path.join(MODEL_DIR, 'milo.onnx'), sessionOptions()),
    ]).then(([corn, milo]) => ({ corn, milo }))
      .catch((err) => { models = null; throw err; });
  }
  return models;
}

// The catalog is a flat Float32Array; at 110k x 128 that is 56 MB resident and a
// brute-force sweep costs ~25 ms, so there is no ANN index here on purpose —
// building one would cost more than it saves.
async function load(game = 'mtg', lang) {
  // Fall back to the English catalog when the requested language has none: the
  // art is identical, so it still identifies the card, and the route re-expresses
  // the answer into the requested language by name.
  const useLang = hasOwn(game, lang) ? lang : undefined;
  const key = `${game}${suffix(useLang)}`;
  if (!catalogs[key]) {
    catalogs[key] = (async () => {
      const t0 = Date.now();
      if (source) {
        // `local`: the phone's catalog came from Bindarr's release, keyed by card
        // ids like a local build, rather than the snapshot's provider ids.
        const { cat, ids, n, dim, local = false } = await source.loadCatalog(game);
        console.log(`cvScan: ${key} device catalog ${n} x ${dim}d loaded in ${Date.now() - t0} ms`);
        return { cat, ids, n, dim, local, lang: 'English' };
      }
      const m = await loadModels();
      const parts = [];
      if (hasLocal(game, useLang)) {
        const meta = JSON.parse(fs.readFileSync(localMeta(game, useLang), 'utf8'));
        const buf = fs.readFileSync(localBin(game, useLang));
        const dim = meta.dim;
        const n = meta.ids.length;
        if (buf.length !== n * dim * 4) {
          throw new Error(`local ${game} catalog is ${buf.length} bytes, expected ${n * dim * 4}`);
        }
        parts.push({ from: 'built here', cat: new Float32Array(buf.buffer, buf.byteOffset, n * dim), ids: meta.ids, n, dim });
      }
      if (hasBindarr(game, useLang)) {
        // A segment that went missing or bad on disk must not take the scanner
        // down with it, nor a catalog built here: it is left out, and the next
        // update (catalogReleases.sync) downloads it again.
        try {
          const got = require('./catalogReleases').load(game, useLang || 'English');
          if (got) parts.push({ from: `downloaded, generation ${got.generation}`, ...got });
        } catch (e) {
          console.warn(`cvScan: the downloaded ${key} catalog could not be read (${e.message}); left out until it is repaired`);
        }
      }
      if (parts.length) {
        const { cat, ids, n, dim } = mergeTables(parts);
        console.log(`cvScan: ${key} catalog ${n} x ${dim}d (${parts.map(p => `${p.n} ${p.from}`).join(', ')}) loaded in ${Date.now() - t0} ms`);
        return { ...m, cat, ids, n, dim, local: true, lang: useLang || 'English' };
      }
      const npz = loadNpz(catalogPath(game));
      const [n, dim] = npz.embeddings.shape;
      console.log(`cvScan: ${key} catalog ${n} x ${dim}d loaded in ${Date.now() - t0} ms`);
      return { ...m, cat: npz.embeddings.data, ids: npz.card_ids.data, n, dim, local: false, lang: "English" };
    })().catch((err) => { delete catalogs[key]; throw err; });
  }
  return catalogs[key];
}

// One table from a catalog built here and the one downloaded from Bindarr's
// release, when an install has both. Both are keyed by card ids; on an id they
// share, the row built here wins (it was embedded from this install's own image).
// A single table is returned as it is.
function mergeTables(parts) {
  if (parts.length === 1) return parts[0];
  const dim = parts[0].dim;
  const seen = new Set();
  const rows = [];   // flat pairs: table, row index
  for (const p of parts) {
    if (p.dim !== dim) {
      console.warn(`cvScan: ignoring a ${p.dim}d catalog (${p.from}) beside a ${dim}d one`);
      continue;
    }
    for (let i = 0; i < p.ids.length; i++) {
      if (seen.has(p.ids[i])) continue;
      seen.add(p.ids[i]);
      rows.push(p, i);
    }
  }
  const n = rows.length / 2;
  const cat = new Float32Array(n * dim);
  const ids = new Array(n);
  for (let r = 0; r < n; r++) {
    const p = rows[r * 2], i = rows[r * 2 + 1];
    ids[r] = p.ids[i];
    cat.set(p.cat.subarray(i * dim, (i + 1) * dim), r * dim);
  }
  return { cat, ids, n, dim };
}

// Every catalog one scan should search, best language first.
//
// A non-English catalog is only ever as complete as its provider. TCGdex serves
// card records for 28 of the 177 Japanese Pokemon sets it LISTS, so a Japanese
// catalog holds ~3.3k of 20k+ cards — and a cosine sweep never returns nothing,
// so every one of the missing cards was answered with the nearest of the wrong
// 3.3k, often at a similarity high enough to auto-fill. That is the whole reason
// Japanese scans came back wrong.
//
// The artwork is identical across languages, so the English catalog holds a row
// for every card that also released in English, which is most of what the
// Japanese one is missing. Sweeping both turns those misses into the right card
// — sometimes in the wrong language, which the route re-expresses by set and
// number, and failing that shows as the English printing. The right card in the
// wrong language beats a wrong card in the right one.
async function loadAll(game, lang) {
  const native = await load(game, lang);
  // load() already falls back to English when the language has no catalog; there
  // is then nothing to add.
  if (native.lang === 'English') return [native];
  const english = await load(game).catch(() => null);
  return english ? [native, english] : [native];
}

// ImageNet-normalised NCHW float from raw interleaved RGB. Both models' input, at
// scan time here and at build time in catalog.js, so a catalog row and the scan
// matched against it are normalised by the same arithmetic.
function toTensor(rgb, size) {
  return new ort.Tensor('float32', imagenetChw(rgb, size, 3), [1, 3, size, size]);
}

// A photo somebody sent, the way up it was taken: a phone writes the pixels as the sensor
// lies and says in the file how to turn them. The page turns them itself, so this is for
// whoever sends a file to the API. No larger than a camera makes them.
const photo = (imageBuffer) => sharp(imageBuffer, { limitInputPixels: MAX_INPUT_PIXELS }).rotate();

// The picture is one, and not a drawing program (utils/photoLimits).
async function checkPhoto(imageBuffer) {
  const { format } = await sharp(imageBuffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  if (!FORMATS.has(format)) throw new Error(`not a photo: ${format}`);
}

// Detect the card and return a dewarped EMBED_SIZE square of raw RGB.
// An already-rectified crop from the browser. Resized rather than trusted to
// be exact: JPEG round-trips and older clients can hand over something a few
// pixels off, and milo's input dimensions are not negotiable.
async function useClientCrop(imageBuffer) {
  await checkPhoto(imageBuffer);
  const { data } = await photo(imageBuffer).resize(EMBED_SIZE, EMBED_SIZE, { fit: 'fill' })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { rgb: data, detected: true, sharpness: 1, clientCrop: true };
}

async function detectAndDewarp(session, imageBuffer) {
  await checkPhoto(imageBuffer);
  // One decode, downscaled once (DEWARP_SOURCE_WIDTH, 1200px).
  const { data: rgb, info } = await photo(imageBuffer)
    .resize({ width: DEWARP_SOURCE_WIDTH, withoutEnlargement: true })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });

  const { data: small } = await photo(imageBuffer)
    .resize(CORN_SIZE, CORN_SIZE, { fit: 'fill' })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });

  const out = await session.run({ image: toTensor(small, CORN_SIZE) });
  const corners = out.corners.data;
  const sharpness = out.sharpness ? out.sharpness.data[0] : 1;

  // Not a card in view. Matching the raw frame anyway is what the previous
  // detector did on a miss, and it still recovers most of them.
  if (!(sharpness > SHARPNESS_GATE)) {
    const { data } = await photo(imageBuffer).resize(EMBED_SIZE, EMBED_SIZE, { fit: 'fill' })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return { rgb: data, detected: false, sharpness };
  }

  // The corners in [TL, TR, BR, BL] order (sorted around their centroid, so the
  // quad never crosses itself) and the homography onto milo's square. Null when
  // they do not span a plane: then the raw frame is matched too.
  const { quad: src, M } = dewarpTransform(corners, info.width, info.height, { nullIfSingular: true });
  if (!M) {
    const { data } = await photo(imageBuffer).resize(EMBED_SIZE, EMBED_SIZE, { fit: 'fill' })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return { rgb: data, detected: false, sharpness };
  }
  return {
    rgb: warpPerspectiveRgb(rgb, info.width, info.height, M, EMBED_SIZE, EMBED_SIZE),
    detected: true, sharpness, corners: src,
  };
}

// Which set each catalog row belongs to, as far as card_cache says, aligned with
// `ids`; `rowIds` are the same rows' card ids.
//
// Built only when a set filter is first used, and a user who never scopes a scan
// does not pay for it. After that only the rows card_cache has gained since are
// read, so a card looked up a minute ago is in its set.
async function rowSets(s, game) {
  const db = require('./db');
  const top = (await db.get(`SELECT MAX(rowid) AS top FROM card_cache`))?.top || 0;
  if (s.setOf && top === s.setTop) return s.setOf;
  const grown = s.setOf && top > s.setTop;
  const rows = await db.all(`SELECT id, set_id FROM card_cache WHERE game = ? AND rowid > ?`, [game, grown ? s.setTop : 0]);
  if (!grown) s.setById = new Map();
  for (const r of rows) s.setById.set(r.id, (r.set_id || '').toLowerCase());
  if (!s.rowIds) {
    s.rowIds = s.ids.map((raw) => {
      const id = String(raw).replace(/_back$/, '');
      return s.local ? id : `${game}-${id}`;
    });
  }
  if (!s.setOf || rows.length) s.setOf = s.rowIds.map(id => s.setById.get(id) ?? null);
  s.setTop = top;
  return s.setOf;
}

// Set listings being fetched for a scan, and those the provider had nothing for.
const listing = new Set();
const noListing = new Set();

function fetchListing(game, set, lang, key) {
  if (listing.has(key)) return;
  listing.add(key);
  require('./utils/backgroundWork').start(`set list for a scan (${game} ${set})`, () => require('./setListing').getListing(game, set, lang))
    .then((got) => { if (got) noListing.delete(key); else noListing.add(key); })
    .catch((e) => console.warn(`cvScan: could not list ${game} set ${set}: ${e.message}`))
    .finally(() => listing.delete(key));
}

// Every card id of the picked sets, from their set listings (setListing.js): a
// downloaded catalog holds whole sets, card_cache only the cards somebody has
// looked up. Null when a set has no listing yet. It is then fetched in the
// background, since a scan does not wait for a provider. `optional`: the catalog
// is not in the language scanned, so a set its language lacks is just empty there.
async function listedIds(game, sets, lang, optional) {
  const setListing = require('./setListing');
  const { parseSqliteUtc } = require('./utils/priceHelpers');
  const db = require('./db');
  const ids = new Set();
  let complete = true;
  for (const set of sets) {
    if (setListing.listedFromCache(game, set)) continue;
    const key = setListing.listingKey(game, set, lang);
    const row = await db.get(`SELECT card_ids, fetched_at FROM set_listings WHERE game = ? AND language = ? AND set_id = ?`,
      [game, key.lang, key.setId]);
    const name = `${game}|${key.lang}|${key.setId}`;
    if (row) for (const id of JSON.parse(row.card_ids)) ids.add(id);
    else if (!(optional && noListing.has(name))) complete = false;
    // A set still being revealed grows, so an old listing is read again.
    if (!row || Date.now() - parseSqliteUtc(row.fetched_at).getTime() > setListing.LISTING_TTL_MS) fetchListing(game, set, lang, name);
  }
  return complete ? ids : null;
}

// Brute-force cosine. Both sides are L2-normalised, so the dot product IS the
// cosine and there is nothing to divide.
//
// `allow` is an optional per-row predicate. Scoring a filtered-out row and then
// discarding it would be the obvious way to do this and is wrong: the whole point
// of scoping to a set is that the runner-up from an unwanted set can no longer
// outrank the right card.
function searchTopK(emb, cat, n, dim, k, allow) {
  const sims = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (allow && !allow(i)) { sims[i] = -Infinity; continue; }
    const off = i * dim;
    let s = 0;
    for (let d = 0; d < dim; d++) s += emb[d] * cat[off + d];
    sims[i] = s;
  }
  const top = [];
  for (let i = 0; i < n; i++) {
    if (top.length < k) {
      top.push(i);
      if (top.length === k) top.sort((a, b) => sims[b] - sims[a]);
      continue;
    }
    if (sims[i] <= sims[top[k - 1]]) continue;
    let j = k - 1;
    while (j > 0 && sims[top[j - 1]] < sims[i]) { top[j] = top[j - 1]; j--; }
    top[j] = i;
  }
  // Fewer rows than k: the insertion sort above never ran.
  if (top.length < k) top.sort((a, b) => sims[b] - sims[a]);
  return top.map(i => ({ i, sim: sims[i] }));
}

// How a catalog's best hit stands: its cosine, and how far that is above its own
// neighbourhood (GAP_FLOOR). Under three rows in scope there is no neighbourhood to
// speak of, so no gap either: the user narrowed the scan to almost nothing and does not
// need to be told their card might be missing from it.
function standing(own) {
  const tail = own.slice(1, GAP_K);
  return { sim: own[0].sim, gap: tail.length >= 2 ? own[0].sim - tail.reduce((a, h) => a + h.sim, 0) / tail.length : null };
}

// Which other game a card looks like, when the catalog of the game being scanned is not
// sure of it: the one with a hit as strong and as clear of its neighbours as a scan of that
// game would need, and closer than anything here (`sim`). Null when none has. English
// catalogs only, since a card's artwork is the same in every language.
//
// Measured with 24 cards each of Pokémon, Magic and Lorcana under the scanner of the other
// two games: 144 of 144 named right from a good picture, 139 from a blurred, tilted one,
// and none wrong. A card its own game's catalog lacks was never taken for another game's.
async function lookElsewhere(emb, others, sim) {
  const ready = [];
  const loads = others.map(game => load(game).then(c => { ready.push({ game, c }); }, () => {}));
  let timer;
  await Promise.race([Promise.all(loads), new Promise(resolve => { timer = setTimeout(resolve, OTHERS_WAIT_MS); })]);
  clearTimeout(timer);
  let best = null;
  for (const { game, c } of ready) {
    if (c.dim !== emb.length || !c.n) continue;
    const found = standing(searchTopK(emb, c.cat, c.n, c.dim, GAP_K, null));
    if (found.sim < STRONG_SIM || !(found.gap >= GAP_FLOOR) || found.sim <= (best ? best.sim : sim)) continue;
    best = { game, sim: found.sim };
  }
  if (best) console.log(`cvScan: looks like a ${best.game} card (${best.sim.toFixed(3)})`);
  return best && best.game;
}

// Identify a card. Same return shape as scanMatch.match so the route and the
// client are unchanged: { game, verified, candidates, crop, lang }.
// `inliers` carries a 0-100 confidence derived from cosine, because the client
// gates auto-fill on that field.
async function match(imageBuffer, game = 'mtg', topK = 8, opts = {}) {
  const cats = await loadAll(game, opts.lang);

  // Set scoping is a FILTER here, not a different pipeline. The ORB path needed a
  // per-set index built before it could scope a scan; a cosine sweep just skips
  // the rows that do not belong, which costs nothing and needs no build.
  //
  // Per catalog, because set ids do not survive a language: the Japanese set the
  // user picked (SV4a) names no row in the English catalog. A catalog with no rows
  // in scope is DROPPED from the sweep rather than searched unscoped — the user
  // narrowed the scan on purpose, and an unscoped sweep of the other language is
  // exactly the wrong-card answer the scope was meant to prevent.
  const wanted = (opts.sets || []).map(x => String(x).toLowerCase()).filter(Boolean);
  const want = new Set(wanted.flatMap(x => [x, games.bareSetId(x), `${game}-${games.bareSetId(x)}`]));
  let scoped = null;
  const search = [];
  let unlisted = false;
  for (const c of cats) {
    if (!wanted.length) { search.push({ c, allow: null }); continue; }
    const setOf = await rowSets(c, game);
    // Rows card_cache does not know may belong to a picked set.
    const listed = setOf.includes(null)
      ? await listedIds(game, wanted, c.lang, c.lang !== (opts.lang || 'English'))
      : new Set();
    if (!listed) { unlisted = true; continue; }
    const rowIds = c.rowIds;
    const allow = (i) => want.has(setOf[i]) || listed.has(rowIds[i]);
    let rows = 0;
    for (let i = 0; i < c.n; i++) if (allow(i)) rows++;
    if (!rows) continue;
    search.push({ c, allow });
    scoped = { sets: wanted, rows: (scoped ? scoped.rows : 0) + rows };
  }
  // A picked set not listed yet, or every catalog empty in scope: ignoring the
  // filter beats leaving the right card out without a word. The answer then has
  // no `scoped`.
  if (wanted.length && (unlisted || !search.length)) {
    console.warn(`cvScan: ${unlisted ? 'no list yet of' : `no ${game} catalog rows in`} sets [${wanted}] — scanning unscoped`);
    scoped = null;
    search.length = 0;
    for (const c of cats) search.push({ c, allow: null });
  }

  // The client can do the dewarp itself: it ran cornelius for the live outline
  // anyway, so re-detecting on a crop that IS already the card would only find
  // the same square again, at the cost of a decode and a forward pass.
  // opts.embedding: the client already ran milo on its crop (device mode always
  // does, having no server to send the pixels to). Everything after this point is
  // the same scan either way.
  const det = opts.embedding
    ? { detected: opts.detected !== false, sharpness: 1 }
    : opts.cropped
      ? await useClientCrop(imageBuffer)
      : await detectAndDewarp(cats[0].corn, imageBuffer);

  // One crop, one forward pass, reused by every catalog. milo's output is already
  // L2-normalised, so this vector goes straight into the cosine sweep.
  const emb = opts.embedding || (await cats[0].milo.run({ image: toTensor(det.rgb, EMBED_SIZE) })).embedding.data;
  if (emb.length !== cats[0].dim) throw new Error(`embedding has ${emb.length} dimensions, the catalog ${cats[0].dim}`);

  // Cosines from different catalogs are directly comparable — same model, same
  // normalisation — so the merged list is just every sweep's hits sorted by score.
  // Measured: 60 ms for one catalog, 66 ms for two, so the second sweep of 21,775
  // rows costs ~6 ms. It is the catalog LOAD that is expensive, and that happens
  // once per process.
  const hits = [];
  // Per catalog, because the gap is measured inside the catalog that produced the
  // hit: the same card sits in both the Japanese and the English catalog, and its
  // own twin one rank down would flatten a merged neighbourhood and make every
  // correct answer look like a stranger.
  let winner = null;
  for (const { c, allow } of search) {
    const own = searchTopK(emb, c.cat, c.n, c.dim, Math.max(topK, GAP_K), allow)
      .filter(h => Number.isFinite(h.sim));
    if (!own.length) continue;
    if (!winner || own[0].sim > winner.sim) winner = standing(own);
    for (const h of own) hits.push({ ...h, c });
  }
  hits.sort((a, b) => b.sim - a.sim);

  // What the catalog is keyed by differs per game, and the caller has to know
  // which so it can hydrate: MTG's ids ARE card_cache's primary key (`mtg-<uuid>`),
  // while the published Pokemon catalog's are TCGplayer product ids that have to go
  // through the tcgplayer_product mapping table.
  //
  // A DFC's back is catalogued as `{id}_back`; both faces are the same printing.
  //
  // Deduped by id, which is per-language: the same card matched from both the
  // Japanese and the English catalog is two different PRINTINGS, and which one the
  // copy should be filed as is the user's call, not this function's.
  const seen = new Set();
  const candidates = [];
  const rows = [];   // the hit behind each
  for (const h of hits) {
    const id = String(h.c.ids[h.i]).replace(/_back$/, '');
    if (seen.has(id)) continue;
    seen.add(id);
    // A local catalog is already keyed by card_cache.id for any game; only the
    // published catalogs need their provider id translated.
    candidates.push(h.c.local ? { cardId: id, score: h.sim, catalogLang: h.c.lang }
      : publishedIds(game) === 'productId' ? { productId: Number(id), score: h.sim, catalogLang: h.c.lang }
        : { cardId: `${game}-${id}`, score: h.sim, catalogLang: h.c.lang });
    rows.push(h);
    if (candidates.length >= topK) break;
  }
  if (search.length > 1) markSameArt(candidates, rows, cats[0]);

  const top = candidates[0];
  const margin = candidates.length > 1 ? top.score - candidates[1].score : (top ? top.score : 0);

  const crop = opts.embedding ? (opts.thumb || null) : 'data:image/jpeg;base64,' + (await sharp(Buffer.from(det.rgb), {
    raw: { width: EMBED_SIZE, height: EMBED_SIZE, channels: 3 },
  }).resize({ width: 220 }).jpeg({ quality: 70 }).toBuffer()).toString('base64');

  // The winner does not stand out from its own neighbourhood, so the list below is
  // the nearest strangers rather than a shortlist. Said out loud instead of
  // returning an empty list: the candidates are still the user's recovery path, and
  // one of them is the right card often enough to be worth the glance.
  const gap = winner ? winner.gap : null;
  const notInCatalog = !top || (gap !== null && gap < GAP_FLOOR);
  if (notInCatalog) {
    console.log(`cvScan: top ${game}/${cats.map(c => c.lang).join('+')} hit ${top ? top.score.toFixed(3) : 'n/a'}`
      + ` sits ${gap === null ? 'n/a' : gap.toFixed(3)} above its neighbours (floor ${GAP_FLOOR}) — not in catalog`);
  }
  const unsure = notInCatalog || top.score < STRONG_SIM;
  const looksLike = unsure && opts.others?.length ? await lookElsewhere(emb, opts.others, top ? top.score : 0) : null;

  // `verified: false` is the honest answer — no geometric verification ran. It
  // also routes the client to its cosine gate (SCAN_MATCH_MIN_SCORE = 0.55),
  // which is the right comparison for an L2-normalised embedding and happens to
  // be the threshold the eval sample supports. Reporting `true` here would send
  // it to the inlier gate instead and auto-fill on a field that no longer exists.
  return {
    game, verified: false, candidates, crop,
    ...(scoped ? { scoped: scoped.sets.join(','), scopedRows: scoped.rows } : {}),
    lang: 'en',
    catalogs: cats.map(c => c.lang),
    detected: det.detected,
    sharpness: det.sharpness,
    margin,
    gap,
    notInCatalog,
    ...(looksLike ? { looksLike } : {}),
    engine: 'collectorvision',
  };
}

// Whether a detected quad is a card lying inside a picture: card-shaped, standing
// up, and clearly less than all of it. On a flat scan of a card the detector finds
// boxes printed on it instead (mostly wider than tall), which this leaves out.
function isCardInside(quad, width, height) {
  if (!quad || quad.length !== 4) return false;
  const side = (i, j) => Math.hypot(quad[i].x - quad[j].x, quad[i].y - quad[j].y);
  const shape = (side(0, 1) + side(3, 2)) / (side(1, 2) + side(0, 3));
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const p = quad[i], q = quad[(i + 1) % 4];
    area += p.x * q.y - q.x * p.y;
  }
  const covered = Math.abs(area) / 2 / (width * height);
  return shape > 0.6 && shape < 0.82 && covered > 0.12 && covered < 0.85;
}

// The card cut out of a photo of it on a table, as a PNG, or null when the picture
// is the card itself. For catalogs built from people's own pictures (custom cards):
// a scan is cut out of its frame the same way, and a photo embedded with the table
// around it matched about one scan in four.
async function cardInPicture(imageBuffer) {
  const { corn } = await loadModels();
  const det = await detectAndDewarp(corn, imageBuffer);
  if (!det.detected) return null;
  const { autoOrient: meta } = await sharp(imageBuffer).metadata();
  const width = Math.min(meta.width, DEWARP_SOURCE_WIDTH);
  if (!isCardInside(det.corners, width, meta.height * width / meta.width)) return null;
  return sharp(Buffer.from(det.rgb), { raw: { width: EMBED_SIZE, height: EMBED_SIZE, channels: 3 } }).png().toBuffer();
}

// Score a list of cards against an image embedding and sort them by visual similarity.
async function scoreCards(imageBuffer, game = 'mtg', cards = [], opts = {}) {
  if (!cards || cards.length <= 1 || (!imageBuffer && !opts.embedding)) return cards;
  if (!isBuilt(game, opts.lang)) return cards;

  try {
    const cats = await loadAll(game, opts.lang);
    if (!cats || !cats.length) return cards;

    let emb = opts.embedding;
    if (!emb) {
      const det = opts.cropped
        ? await useClientCrop(imageBuffer)
        : await detectAndDewarp(cats[0].corn, imageBuffer);
      emb = (await cats[0].milo.run({ image: toTensor(det.rgb, EMBED_SIZE) })).embedding.data;
    }

    for (const c of cats) {
      if (!c.idMap) {
        const map = new Map();
        for (let i = 0; i < c.n; i++) {
          const raw = String(c.ids[i]).replace(/_back$/, '');
          if (!map.has(raw)) map.set(raw, i);
        }
        c.idMap = map;
      }
    }

    let prodMap = null;
    if (publishedIds(game) === 'productId') {
      const db = require('./db');
      const cardIds = cards.map(c => c.id).filter(Boolean);
      if (cardIds.length) {
        const placeholders = cardIds.map(() => '?').join(',');
        const prodRows = await db.all(
          `SELECT card_id, product_id FROM tcgplayer_product WHERE card_id IN (${placeholders})`,
          cardIds
        ).catch(() => []);
        if (prodRows.length) {
          prodMap = new Map(prodRows.map(r => [r.card_id, String(r.product_id)]));
        }
      }
    }

    for (const card of cards) {
      let maxScore = null;
      const possibleIds = [];
      if (card.id) {
        possibleIds.push(String(card.id));
        possibleIds.push(String(card.id).replace(ID_PREFIX_RE, ''));
      }
      if (card.scryfall_id) possibleIds.push(String(card.scryfall_id));
      if (card.tcgplayer_id) possibleIds.push(String(card.tcgplayer_id));
      if (card.tcgplayer_product_id) possibleIds.push(String(card.tcgplayer_product_id));
      if (prodMap && prodMap.has(card.id)) possibleIds.push(prodMap.get(card.id));

      for (const c of cats) {
        for (const pid of possibleIds) {
          const idx = c.idMap.get(pid);
          if (idx !== undefined) {
            const off = idx * c.dim;
            let dot = 0;
            for (let d = 0; d < c.dim; d++) {
              dot += emb[d] * c.cat[off + d];
            }
            if (maxScore === null || dot > maxScore) {
              maxScore = dot;
            }
          }
        }
      }

      if (maxScore !== null) {
        card.score = maxScore;
        card.__match = { score: maxScore };
      }
    }

    return [...cards].sort((a, b) => {
      const aScore = a.score !== undefined && a.score !== null ? a.score : -Infinity;
      const bScore = b.score !== undefined && b.score !== null ? b.score : -Infinity;
      if (aScore !== bScore) return bScore - aScore;
      return (b.image_url ? 1 : 0) - (a.image_url ? 1 : 0);
    });
  } catch (err) {
    console.warn('cvScan.scoreCards failed:', err.message);
    return cards;
  }
}

// Evict a cached catalog so a freshly built one takes effect without a restart.
// The models are untouched — only the embedding table changes on a rebuild.
function reload(game, lang) {
  // The language's key whatever is on disk now: a removed catalog must stop
  // answering too, not only a new one start.
  delete catalogs[`${game}${suffix(lang)}`];
  // A build can turn a game that had no catalog at all into one that does, and
  // the key it would have been cached under differs from the key it now needs.
  delete catalogs[game];
}

// Drop the cached ONNX sessions so a replaced model file is read on the next scan.
// A scan already holding the old sessions finishes on them.
function reloadModels() {
  models = null;
}

// toTensor for catalog.js, which embeds with it; detectAndDewarp for
// test/scanshared.test.js, which holds it to the code it replaced.
module.exports = { match, load, loadAll, isBuilt, builtLangs, reload, reloadModels, scoreCards, setSource, toTensor, detectAndDewarp, hasBindarr, cardInPicture, isCardInside, STRONG_SIM, STRONG_MARGIN, GAP_FLOOR };

