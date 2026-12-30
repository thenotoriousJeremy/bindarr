// TCGplayer prices for Pokémon, via TCGCSV (https://tcgcsv.com).
//
// Why not TCGplayer directly: their API has been closed to new applicants since
// late 2024 (eBay owns them now), and it was a seller/affiliate API before that —
// gated on running a TCGplayer store. There is no key to apply for. TCGCSV mirrors
// the same catalogue and price endpoints daily, with the same field names and the
// same productIds, and needs no key at all.
//
// Why this exists when there are already two Pokémon providers: neither prices the
// cards. Measured against the real cache before this was written:
//
//   pokemontcg.io   1 row in the entire card_cache. The provider is effectively
//                   dead here, and its sweep still cost a key and a rate limiter.
//   TCGdex          9,670 English rows, 758 priced (7.8%);
//                   3,297 Japanese rows, 0 priced (0%).
//                   Its prices come from Cardmarket, which blocks automated
//                   requests, so that ceiling is not going to move.
//   TCGdex links    tcgplayer_url is hardcoded null, so every Pokémon marketplace
//                   link fell through to a name search.
//
// TCGCSV covers both — categories 3 (Pokemon) and 85 (Pokemon Japan) — in USD, and
// hands back a productId, which is what turns a link into the actual card.
//
// TCGdex is NOT replaced: it still supplies names, localized art and set structure,
// which it is good at. This module supplies prices and product ids only.
const axios = require('axios');
const db = require('./db');
const { recordPrice, WISHLIST_CARDS_SQL } = require('./utils/priceHelpers');
const { runSweep, leftDue } = require('./utils/priceSweeps');
const { normId, normName, numberKey, productAtNumber } = require('./utils/setCatalogueMatch');
const metrics = require('./utils/metrics');
const {
  slimResults, SEALED_ONLY_CATEGORY, SLIM_VERSION, CATALOGUE_CATEGORY, BUNDLE_KINDS, bundlePath, INDEX_PATH,
} = require('./utils/tcgcsvSlim');
const { createProviderClient } = require('./utils/providerClient');

// The project's daily mirror of TCGCSV (.github/workflows/tcgcsv-mirror.yml), not
// tcgcsv.com itself. TCGCSV is one person's free service; every install syncing
// from it separately is what got Bindarr's User-Agent blocked (#102), and its
// maintainer asked for one shared copy instead. The mirror carries every category
// this module syncs, in TCGCSV's own path layout. TCGCSV_BASE_URL overrides it,
// e.g. for an operator's own read-through cache.
const DEFAULT_TCGCSV_BASE_URL = 'https://raw.githubusercontent.com/thenotoriousJeremy/bindarr/tcgcsv-mirror';
const API_BASE_URL = (process.env.TCGCSV_BASE_URL || DEFAULT_TCGCSV_BASE_URL).replace(/\/+$/, '');
const TCGCSV_403_COOLDOWN_HOURS = 24;
const TCGCSV_MIN_REQUEST_INTERVAL_MS = 110;
const TCGCSV_MAX_SYNC_REQUESTS = 10000;
// A pending version that has not completed within this long is abandoned and
// last-updated.txt is checked again, so a run that keeps failing cannot pin the
// cache to a stale version forever.
const TCGCSV_PENDING_MAX_AGE_HOURS = 24;

// Verified against the live endpoint, not guessed.
const CATEGORY = { english: 3, japanese: 85 };

// The TCGplayer categories the daily sync mirrors. Only what something reads.
// This is the ONE place to extend: a feature that needs a new category adds it
// here, and adds any fields it reads to utils/tcgcsvSlim.js. Each category costs
// 1 + 2 x (its group count) requests per sync.
//
//   3, 85  Pokémon (English, Japanese): the price sweep, the scan product map,
//          and sealed product.
//   1, 71  Magic, Lorcana: sealed product only (the sealed inventory's catalog
//          and market value). utils/tcgcsvSlim.js keeps only their sealed
//          products and those products' prices, never their cards.
//
// 1 and 71 are OFF unless an admin turns on Magic/Lorcana sealed tracking
// (app_settings.sealed_tcg_extra_enabled). Fetching them still means every MTG
// and Lorcana group's product and price lists, a multiple of the Pokémon
// requests, and per-install volume is what got Bindarr blocked by TCGCSV once.
// An instance that never tracks Magic sealed product should not pay for it.
const BASE_SYNC_CATEGORIES = Object.values(CATEGORY);
const SYNC_CATEGORIES = [...BASE_SYNC_CATEGORIES, ...Object.values(SEALED_ONLY_CATEGORY)];

async function sealedExtraEnabled() {
  const row = await db.get(`SELECT sealed_tcg_extra_enabled FROM app_settings WHERE id = 1`);
  return !!(row && row.sealed_tcg_extra_enabled);
}


// Which of those categories something on THIS instance actually needs. A fresh
// install, and every dev or test boot on a throwaway database, has nothing to
// price, yet a full sync is ~800 requests: booting those got this project's
// User-Agent and then a developer's IP flagged by TCGCSV. So the automatic paths
// (boot, the daily schedule, the price sweep) sync a category only on demand:
//
//   3, 85  a Pokémon card in any collection or wishlist -- the collection's
//          own wishlist rows and any card list (routes/lists.js), the
//          default Wishlist the hearts fill included -- or a Pokémon sealed
//          purchase.
//   1, 71  the Magic/Lorcana sealed gate is on AND a Magic or Lorcana sealed
//          purchase exists.
//   89     the install using Riftbound at all (syncCategories: a Riftbound card
//          cached). It prices Riftbound (riftboundPrices.js), and it is where the
//          cards of the sets RiftCodex lacks come from (riftboundTcgplayer.js), so
//          like a catalogue game's category it is kept current whether or not a
//          card is owned yet: else a set RiftCodex lacks could not be found until
//          a card of another set was owned.
//
// `explicit` is an admin acting on purpose: building a product map (which the
// first Pokémon scan-catalog download does, before any card exists) or turning
// the sealed gate on. That syncs every category the gate allows, demand or not;
// otherwise a new install could never set up Pokémon scanning.
async function demandedCategories({ explicit = false } = {}) {
  const allowed = await syncCategories();
  if (explicit) return allowed;
  const row = await db.get(`
    SELECT
      EXISTS (SELECT 1 FROM collection c JOIN card_cache cc ON cc.id = c.card_id
               WHERE cc.game = 'pokemon')
      OR EXISTS (SELECT 1 FROM card_list_items i JOIN card_cache cc ON cc.id = i.card_id
                  WHERE cc.game = 'pokemon')
      OR EXISTS (SELECT 1 FROM sealed_purchases WHERE game = 'pokemon') AS pokemon,
      EXISTS (SELECT 1 FROM sealed_purchases WHERE game IN ('mtg', 'lorcana')) AS extra
  `);
  const wanted = (c) => {
    if (BASE_SYNC_CATEGORIES.includes(c)) return !!row.pokemon;
    // A catalogue game's category IS its card list, and Riftbound's holds the sets
    // RiftCodex lacks: once the game is used it is kept current whether or not
    // anyone owns a card yet (syncCategories only lists it once used).
    if (OPTIONAL_SYNC_CATEGORIES.some(o => o.categoryId === c)) return true;
    return !!row.extra;
  };
  return allowed.filter(wanted);
}

// Turning the gate on mid-dataset must not wait for tomorrow's last-updated.txt,
// and must not re-download Pokémon either. Re-opening the CURRENT version as
// pending does both: runSync resumes it, syncResults skips every path already
// stored, so only the newly enabled categories are fetched. Turning it off needs
// nothing: they drop out of the next version, and readers are gated meanwhile.
async function setSealedExtraEnabled(enabled) {
  const before = await sealedExtraEnabled();
  await db.run(`UPDATE app_settings SET sealed_tcg_extra_enabled = ? WHERE id = 1`, [enabled ? 1 : 0]);
  if (enabled && !before) {
    await db.run(`
      UPDATE app_settings
         SET tcgcsv_pending_version = tcgcsv_data_version, tcgcsv_last_checked_at = CURRENT_TIMESTAMP
       WHERE id = 1 AND tcgcsv_data_version IS NOT NULL AND tcgcsv_pending_version IS NULL
    `);
    syncIfUpdatedSafely('enabling Magic/Lorcana sealed tracking', { explicit: true });
  }
}

// Categories synced only while something in this install reads them. Riftbound
// (89) is priced straight off its groups by riftboundPrices.js and fills in the
// sets RiftCodex lacks (riftboundTcgplayer.js), but an install that has never
// cached a Riftbound card reads neither, and this mirror is free: its requests
// are not asked of it for nothing.
//
// The games served entirely from TCGplayer's catalogue (tcgcsvGameApi) follow the
// same rule with a different trigger: their card list comes FROM the category, so
// "used" is the game having been activated (tcgcsv_catalogues), which the first
// search or set list for it does.
const OPTIONAL_SYNC_CATEGORIES = [
  { categoryId: 89, game: 'riftbound' },
  ...[...CATALOGUE_CATEGORY].map(([categoryId, game]) => ({ categoryId, game, catalogue: true })),
];

async function syncCategories() {
  const wanted = [...((await sealedExtraEnabled()) ? SYNC_CATEGORIES : BASE_SYNC_CATEGORIES)];
  for (const { categoryId, game, catalogue } of OPTIONAL_SYNC_CATEGORIES) {
    const used = catalogue
      ? await db.get(`SELECT 1 AS used FROM tcgcsv_catalogues WHERE game = ?`, [game]).catch(() => null)
      : await db.get(`SELECT 1 AS used FROM card_cache WHERE game = ? LIMIT 1`, [game]).catch(() => null);
    if (used) wanted.push(categoryId);
  }
  return wanted;
}

// The TCGCSV version the cache currently holds, or null before the first sync.
async function currentVersion() {
  const row = await db.get(`SELECT tcgcsv_data_version AS v FROM app_settings WHERE id = 1`).catch(() => null);
  return (row && row.v) || null;
}

// TCGCSV rejects a request with no identifying User-Agent — a 401 with a note
// asking you to say who you are. That is a reasonable ask of a free mirror, so the
// header names the app and links the project rather than impersonating a browser.
// Version read from package.json rather than typed here: the literal said 1.6.1
// through two releases, which is exactly what a hardcoded version does.
const USER_AGENT = `Bindarr/${require('../package.json').version} (self-hosted TCG collection manager; https://github.com/thenotoriousJeremy/bindarr)`;

const client = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
});
metrics.instrumentAxiosClient(client, 'tcgcsv');

let loggedCooldownUntil;
let requestsSent = 0;   // every request that left the process; runSync logs its share
let syncPromise = null;

class TcgcsvCooldownError extends Error {
  constructor(until) {
    super(`TCGCSV HTTP 403 cooldown active until ${until}`);
    this.name = 'TcgcsvCooldownError';
    this.code = 'TCGCSV_403_COOLDOWN';
  }
}

class TcgcsvCacheMissError extends Error {
  constructor(path) {
    super(`TCGCSV cache is missing ${path}`);
    this.name = 'TcgcsvCacheMissError';
    this.code = 'TCGCSV_CACHE_MISS';
  }
}

// A response that will not get better by asking again: the path is gone (404), or
// TCGCSV answered 200 with something that is not its {success, results[]}
// envelope. For one group that is recorded as empty so the sync can finish.
class TcgcsvBadResponseError extends Error {
  constructor(path, why) {
    super(`TCGCSV ${path} failed: ${why}`);
    this.name = 'TcgcsvBadResponseError';
    this.code = 'TCGCSV_BAD_RESPONSE';
  }
}

function isPermanentGroupFailure(error) {
  if (!error) return false;
  if (error.code === 'TCGCSV_BAD_RESPONSE') return true;
  return Boolean(error.response && error.response.status === 404);
}

function isCooldownError(error) {
  return Boolean(error && error.code === 'TCGCSV_403_COOLDOWN');
}

function isCacheMissError(error) {
  return Boolean(error && error.code === 'TCGCSV_CACHE_MISS');
}

async function check403Cooldown() {
  const row = await db.get(`
    SELECT tcgcsv_403_cooldown_until AS cooldownUntil
      FROM app_settings
     WHERE id = 1 AND tcgcsv_403_cooldown_until > CURRENT_TIMESTAMP
  `);
  if (!row) {
    loggedCooldownUntil = null;
    return;
  }
  if (loggedCooldownUntil !== row.cooldownUntil) {
    console.warn(`TCGCSV requests paused after HTTP 403 until ${row.cooldownUntil}.`);
    loggedCooldownUntil = row.cooldownUntil;
  }
  throw new TcgcsvCooldownError(row.cooldownUntil);
}

async function start403Cooldown() {
  await db.run(`
    UPDATE app_settings
       SET tcgcsv_403_cooldown_until = datetime('now', '+${TCGCSV_403_COOLDOWN_HOURS} hours')
     WHERE id = 1
  `);
  loggedCooldownUntil = null;
  console.warn(`TCGCSV HTTP 403 received; suppressing further TCGCSV requests for ${TCGCSV_403_COOLDOWN_HOURS} hours.`);
}

// Which TCGplayer category serves a card_cache language. TCGplayer splits Pokémon
// into the Western releases (3) and the Japanese ones (85); every other language
// TCGdex carries (French, German, ...) is a Western release, so it belongs to 3.
const categoryFor = (language) => (language === 'Japanese' ? CATEGORY.japanese : CATEGORY.english);

function logRequestFailure(path, error) {
  const response = error && error.response;
  if (!response) return;

  const config = error.config || {};
  const url = `${config.baseURL || API_BASE_URL}${config.url || path}`;
  const requestHeaders = config.headers || {};
  const userAgent = requestHeaders.get
    ? requestHeaders.get('User-Agent')
    : requestHeaders['User-Agent'];
  const headers = response.headers || {};
  const headerDetails = ['content-type', 'server', 'via', 'retry-after', 'cf-ray', 'x-request-id']
    .map(name => {
      const value = headers.get ? headers.get(name) : headers[name];
      return value ? `${name}=${value}` : null;
    })
    .filter(Boolean)
    .join(', ');
  const data = response.data;
  const body = typeof data === 'string' ? data : data == null ? '' : JSON.stringify(data);
  const bodyPreview = body
    ? ` body=${body.replace(/\s+/g, ' ').slice(0, 1000)}${body.length > 1000 ? '...[truncated]' : ''}`
    : '';

  console.warn(
    `TCGCSV HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''} ` +
    `for ${url}${userAgent ? ` user-agent="${userAgent}"` : ''}` +
    `${headerDetails ? ` (${headerDetails})` : ''}${bodyPreview}`
  );
}

// One request at a time, TCGCSV_MIN_REQUEST_INTERVAL_MS apart: utils/providerClient's
// queue, around this module's own client, whose headers stay exactly as they are.
// TCGCSV's stop signal is its own: a 403 starts the persisted 24-hour cooldown
// (checked before every request, so a refusal sends nothing), and no in-memory
// pause is armed on top of it.
const tcgcsvQueue = createProviderClient({
  name: 'tcgcsv',
  label: 'TCGCSV',
  client,
  minGapMs: TCGCSV_MIN_REQUEST_INTERVAL_MS,
  cooldownStatuses: [],
  hooks: {
    before: async () => {
      await check403Cooldown();
      requestsSent++;
    },
    error: async (error, { url }) => {
      logRequestFailure(url, error);
      if (error && error.response && error.response.status === 403) {
        try {
          await start403Cooldown();
        } catch (cooldownError) {
          console.error('Could not save TCGCSV 403 cooldown:', cooldownError.message);
        }
      }
    },
  },
});

const pacedGet = (path, config = {}) => tcgcsvQueue.get(path, config);

function parseResults(path, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TcgcsvBadResponseError(path, `not a TCGCSV response (${Array.isArray(data) ? 'bare array' : typeof data})`);
  }
  if (data.success === false) {
    const why = (Array.isArray(data.errors) && data.errors.join('; ')) || 'success:false';
    throw new TcgcsvBadResponseError(path, why);
  }
  if (!Array.isArray(data.results)) {
    throw new TcgcsvBadResponseError(path, 'response has no results array');
  }
  return data.results;
}

async function cachedResults(path, dataVersion) {
  const version = dataVersion || (await db.get(
    `SELECT tcgcsv_data_version FROM app_settings WHERE id = 1`
  ))?.tcgcsv_data_version;
  if (!version) throw new TcgcsvCacheMissError(path);

  const row = await db.get(
    `SELECT results_json FROM tcgcsv_cache WHERE path = ? AND data_version = ?`,
    [path, version]
  );
  if (!row) throw new TcgcsvCacheMissError(path);
  return JSON.parse(row.results_json);
}

// Fetch one path for a pending version, unless an earlier (interrupted) run of the
// same version already stored it. Stores only the slim shape (utils/tcgcsvSlim.js).
//
// `perGroup`: a 404 or malformed answer for ONE group's products/prices is stored
// as empty and the sync carries on — otherwise a single permanently broken group
// would keep the version from ever completing. Anything else (network, 5xx, 403)
// throws, and the next tick resumes from what is already stored.
async function syncResults(path, dataVersion, { perGroup = false, keepProductIds = null } = {}) {
  const existing = await db.get(
    `SELECT results_json FROM tcgcsv_cache WHERE path = ? AND data_version = ?`,
    [path, dataVersion]
  );
  if (existing) return JSON.parse(existing.results_json);

  let results;
  try {
    const { data } = await pacedGet(path);
    results = slimResults(path, parseResults(path, data), { keepProductIds });
  } catch (error) {
    if (!perGroup || !isPermanentGroupFailure(error)) throw error;
    console.warn(`TCGCSV: recording ${path} as empty for ${dataVersion}: ${error.message}`);
    results = [];
  }
  await db.run(
    `INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json)
     VALUES (?, ?, ?)`,
    [path, dataVersion, JSON.stringify(results)]
  );
  return results;
}

// --- bundles -----------------------------------------------------------------
//
// The project's mirror publishes, beside TCGCSV's per-group files, one bundle per
// category and kind (groups, products, prices), already slim (utils/tcgcsvSlim),
// and an index of every file's content hash. A version then costs an install
// last-updated.txt, the index, and the bundles that changed — measured on the
// mirror's layout that is ~4 requests a day for Pokémon where the per-group walk
// made ~1,367, and a few MB where it moved tens. An unchanged bundle (products,
// most days) is carried into the new version from the old one without a request.
//
// Anything short of a usable bundle falls back to the per-group walk, for that
// category only: an index that is missing (an older mirror, or TCGCSV itself),
// written by a different slim version, or naming no bundle for the category.
const BUNDLES_DISABLED = () => process.env.TCGCSV_BUNDLES === '0'
  || /(^|\.)tcgcsv\.com$/i.test((() => { try { return new URL(API_BASE_URL).hostname; } catch { return ''; } })());

const parseBody = (data) => (typeof data === 'string' ? JSON.parse(data) : data);
let indexMismatches = 0;   // consecutive checks that found the index behind last-updated.txt
// The mirror's hash of a published file (sync.mjs writeIndex): SHA-256, 20 hex.
const contentHash = (text) => require('crypto').createHash('sha256').update(text).digest('hex').slice(0, 20);

// The mirror's index, or null when there is none to use. Never asks TCGCSV
// itself for it (a path it does not serve, from an app it has blocked before).
async function fetchIndex() {
  if (BUNDLES_DISABLED()) return null;
  try {
    const { data } = await pacedGet(INDEX_PATH, { responseType: 'text' });
    const index = parseBody(data);
    if (!index || index.slim !== SLIM_VERSION || !index.files || typeof index.files !== 'object') return null;
    return index;
  } catch (error) {
    if (isCooldownError(error)) throw error;
    if (!(error.response && error.response.status === 404)) {
      console.warn(`TCGCSV: mirror index unavailable (${error.message}); syncing group by group`);
    }
    return null;
  }
}

const bundleable = (index, categoryId) => !!index && BUNDLE_KINDS.every(k => index.files[bundlePath(categoryId, k)]);

// The per-group cache paths a bundle kind expands to.
const kindPaths = (categoryId, kind, groupIds) => (kind === 'groups'
  ? [`/tcgplayer/${categoryId}/groups`]
  : groupIds.map(id => `/tcgplayer/${categoryId}/${id}/${kind}`));

async function groupIdsFor(categoryId, version) {
  const row = await db.get(`SELECT results_json FROM tcgcsv_cache WHERE path = ? AND data_version = ?`,
    [`/tcgplayer/${categoryId}/groups`, version]);
  return row ? JSON.parse(row.results_json).map(g => g.groupId) : [];
}

// Store one bundle's rows under the per-group paths every reader already uses.
async function storeBundle(categoryId, kind, results, version) {
  await db.withTransaction(async () => {
    if (kind === 'groups') {
      await db.run(`INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, ?, ?)`,
        [`/tcgplayer/${categoryId}/groups`, version, JSON.stringify(Array.isArray(results) ? results : [])]);
      return;
    }
    const byGroup = results && typeof results === 'object' ? results : {};
    // Every listed group gets a row, an empty one included, so a reader never
    // takes a group with nothing in it for a cache miss.
    for (const groupId of await groupIdsFor(categoryId, version)) {
      await db.run(`INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json) VALUES (?, ?, ?)`,
        [`/tcgplayer/${categoryId}/${groupId}/${kind}`, version, JSON.stringify(byGroup[groupId] || [])]);
    }
  });
}

// Carry an unchanged bundle's rows from the previous version. False when the
// previous version does not hold them all (a sync that was interrupted, say).
async function copyForward(categoryId, kind, from, to) {
  const groupIds = kind === 'groups' ? [] : await groupIdsFor(categoryId, to);
  const paths = kindPaths(categoryId, kind, groupIds);
  if (!paths.length) return true;
  let copied = 0;
  await db.withTransaction(async () => {
    for (const p of paths) {
      const r = await db.run(
        `INSERT OR REPLACE INTO tcgcsv_cache (path, data_version, results_json)
         SELECT path, ?, results_json FROM tcgcsv_cache WHERE path = ? AND data_version = ?`, [to, p, from]);
      copied += (r && r.changes) || 0;
    }
  });
  return copied === paths.length;
}

// Sync one category for `version` from its bundles. `previous` is the version the
// cache held before, which unchanged bundles are copied from.
async function syncCategoryFromBundles(categoryId, version, index, previous) {
  for (const kind of BUNDLE_KINDS) {
    const path = bundlePath(categoryId, kind);
    const hash = index.files[path];
    const prior = await db.get(`SELECT hash, data_version FROM tcgcsv_bundles WHERE path = ?`, [path]);
    if (prior && prior.hash === hash) {
      if (prior.data_version === version) continue;   // already stored: a resumed run
      if (previous && prior.data_version === previous && await copyForward(categoryId, kind, previous, version)) {
        await db.run(`UPDATE tcgcsv_bundles SET data_version = ? WHERE path = ?`, [version, path]);
        continue;
      }
    }
    // Raw text, so the bytes can be checked against the index before parsing.
    const { data } = await pacedGet(path, { responseType: 'text', transformResponse: [(d) => d] });
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    // The CDN caches each file on its own, so a bundle can lag the index by
    // minutes. Thrown, so the run stays pending and the next check resumes it.
    if (contentHash(text) !== hash) {
      throw new Error(`${path} does not match the mirror's index yet; retrying later`);
    }
    const bundle = JSON.parse(text);
    if (!bundle || bundle.slim !== SLIM_VERSION || bundle.results == null) {
      throw new TcgcsvBadResponseError(path, 'not a bundle of this slim version');
    }
    await storeBundle(categoryId, kind, bundle.results, version);
    await db.run(`INSERT OR REPLACE INTO tcgcsv_bundles (path, hash, data_version) VALUES (?, ?, ?)`, [path, hash, version]);
  }
}

// Fetch last-updated.txt. Returns the version to sync, or null when the cache is
// already current.
async function checkLastUpdated(currentVersion) {
  const { data } = await pacedGet('/last-updated.txt', { responseType: 'text' });
  const dataVersion = String(data || '').trim();
  if (!dataVersion || !Number.isFinite(Date.parse(dataVersion))) {
    throw new Error(`Invalid TCGCSV last-updated.txt value: ${dataVersion || '(empty)'}`);
  }

  if (dataVersion === currentVersion) {
    await db.run(`UPDATE app_settings SET tcgcsv_last_checked_at = CURRENT_TIMESTAMP WHERE id = 1`);
    console.log(`TCGCSV data is current at ${dataVersion}; skipping full sync.`);
    return null;
  }

  await db.run(
    `UPDATE app_settings
        SET tcgcsv_last_checked_at = CURRENT_TIMESTAMP, tcgcsv_pending_version = ?
      WHERE id = 1`,
    [dataVersion]
  );
  return dataVersion;
}

async function runSync(categories) {
  const requestsAtStart = requestsSent;
  const requestsThisRun = () => requestsSent - requestsAtStart;
  const state = await db.get(`
    SELECT tcgcsv_data_version, tcgcsv_pending_version,
           (tcgcsv_last_checked_at IS NULL OR
            tcgcsv_last_checked_at < datetime('now', '-${TCGCSV_PENDING_MAX_AGE_HOURS} hours')) AS checked_stale
      FROM app_settings WHERE id = 1
  `);
  let dataVersion = state.tcgcsv_pending_version;

  if (dataVersion && state.checked_stale) {
    // tcgcsv_last_checked_at is written in the same statement that sets the
    // pending version, so its age is the age of the pending version.
    const abandoned = dataVersion;
    console.warn(
      `TCGCSV: abandoning pending version ${abandoned}, unfinished after ` +
      `${TCGCSV_PENDING_MAX_AGE_HOURS}h; checking last-updated.txt again.`
    );
    await db.run(`UPDATE app_settings SET tcgcsv_pending_version = NULL WHERE id = 1`);
    dataVersion = await checkLastUpdated(state.tcgcsv_data_version);
    // If TCGCSV still publishes the abandoned version its rows are reused below;
    // otherwise they are dead weight.
    if (dataVersion !== abandoned && abandoned !== state.tcgcsv_data_version) {
      await db.run(`DELETE FROM tcgcsv_cache WHERE data_version = ?`, [abandoned]);
    }
    if (!dataVersion) return { updated: false, checked: true, requests: requestsThisRun() };
  } else if (!dataVersion) {
    if (!state.checked_stale) {
      await backfillCategories(state.tcgcsv_data_version, categories);
      return { updated: false, checked: false, requests: requestsThisRun() };
    }
    dataVersion = await checkLastUpdated(state.tcgcsv_data_version);
    if (!dataVersion) {
      await backfillCategories(state.tcgcsv_data_version, categories);
      return { updated: false, checked: true, dataVersion: state.tcgcsv_data_version, requests: requestsThisRun() };
    }
  }

  // The mirror's bundles first: three requests a category at most, none for a
  // bundle that has not changed. Categories it does not bundle walk group by group.
  let index = await fetchIndex();
  if (index && index.version !== dataVersion && categories.some(c => bundleable(index, c))) {
    // raw.githubusercontent.com caches each file for five minutes, so just after a
    // publish last-updated.txt and the index can disagree. The next hourly tick
    // finds them in step; walking every group instead would be the expensive way.
    // Three checks in a row out of step is a mirror that is not catching up, and
    // the per-group files are walked rather than waiting a day for the pending
    // version to be abandoned.
    indexMismatches++;
    if (indexMismatches < 3) {
      console.log(`TCGCSV: mirror index is for ${index.version}, not ${dataVersion} yet; trying again on the next check.`);
      return { updated: false, pending: dataVersion, requests: requestsThisRun() };
    }
    console.warn(`TCGCSV: mirror index still out of step with ${dataVersion}; syncing group by group.`);
    index = null;
  }
  indexMismatches = 0;
  const bundled = categories.filter(c => bundleable(index, c));
  for (const categoryId of bundled) {
    await syncCategoryFromBundles(categoryId, dataVersion, index, state.tcgcsv_data_version);
  }
  const walked = categories.filter(c => !bundled.includes(c));

  const groupsByCategory = {};
  let groupCount = 0;
  for (const categoryId of walked) {
    const groups = await syncResults(`/tcgplayer/${categoryId}/groups`, dataVersion);
    groupsByCategory[categoryId] = groups;
    groupCount += groups.length;
  }

  // A fresh version costs last-updated.txt, one groups list per category, then
  // products + prices per group. Both per-group lists are needed: products feed the
  // price sweep and the scan product map, prices feed the sweep.
  const expectedRequests = 1 + walked.length + (groupCount * 2);
  if (expectedRequests > TCGCSV_MAX_SYNC_REQUESTS) {
    throw new Error(
      `TCGCSV sync requires ${expectedRequests} requests, exceeding the ${TCGCSV_MAX_SYNC_REQUESTS} request budget`
    );
  }

  for (const categoryId of walked) {
    for (const group of groupsByCategory[categoryId]) {
      const products = await syncResults(`/tcgplayer/${categoryId}/${group.groupId}/products`, dataVersion, { perGroup: true });
      // A sealed-only category keeps the prices of the products it kept and no
      // card prices (utils/tcgcsvSlim.js); elsewhere the set is ignored.
      const keepProductIds = new Set(products.map(p => p.productId));
      await syncResults(`/tcgplayer/${categoryId}/${group.groupId}/prices`, dataVersion, { perGroup: true, keepProductIds });
    }
  }

  await db.run(
    `UPDATE app_settings
        SET tcgcsv_data_version = ?, tcgcsv_pending_version = NULL
      WHERE id = 1`,
    [dataVersion]
  );
  await db.run(`DELETE FROM tcgcsv_cache WHERE data_version != ?`, [dataVersion]);
  const requests = requestsThisRun();
  console.log(
    `TCGCSV sync complete for ${dataVersion}: ${bundled.length} categor${bundled.length === 1 ? 'y' : 'ies'} from bundles` +
    `${walked.length ? `, ${groupCount} groups walked` : ''}, ${requests} requests this run.`
  );
  return { updated: true, dataVersion, groups: groupCount, bundled, expectedRequests, requests };
}

// A category this install has only just started reading (its first Riftbound
// card) is not in the version already cached, and a current version is not
// synced again until TCGCSV publishes a new one — up to a day of no prices for
// no reason. Fill just that category into the current version instead.
async function backfillCategories(dataVersion, categories) {
  if (!dataVersion) return;
  let index;   // fetched once, and only if some category is missing
  for (const categoryId of categories) {
    const path = `/tcgplayer/${categoryId}/groups`;
    const have = await db.get(`SELECT 1 AS have FROM tcgcsv_cache WHERE path = ? AND data_version = ?`, [path, dataVersion]);
    if (have) continue;
    if (index === undefined) index = await fetchIndex();
    // A bundle from a version newer than the cached one is still the right data
    // to add — the per-group files below would be that newer version too.
    if (bundleable(index, categoryId)) {
      await syncCategoryFromBundles(categoryId, dataVersion, index, null);
      console.log(`TCGCSV: added category ${categoryId} to cached version ${dataVersion} from the mirror's bundles.`);
      continue;
    }
    const groups = await syncResults(path, dataVersion);
    for (const group of groups) {
      await syncResults(`/tcgplayer/${categoryId}/${group.groupId}/products`, dataVersion, { perGroup: true });
      await syncResults(`/tcgplayer/${categoryId}/${group.groupId}/prices`, dataVersion, { perGroup: true });
    }
    console.log(`TCGCSV: added category ${categoryId} (${groups.length} groups) to cached version ${dataVersion}.`);
  }
}

// Logged once per stretch with nothing to sync, not on every hourly tick.
let noDemandLogged = false;

async function syncIfUpdated({ explicit = false } = {}) {
  if (process.env.BINDARR_DISABLE_TCGCSV_SYNC === '1') {
    return { updated: false, disabled: true };
  }
  if (syncPromise) {
    if (!explicit || syncPromise.explicit) return syncPromise;
    // An admin's explicit sync arriving while an on-demand one runs: that run may
    // have found nothing demanded, so wait for it and then sync as asked. Whatever
    // it already stored is reused, so this costs no request twice.
    await syncPromise.catch(() => {});
    return syncIfUpdated({ explicit });
  }
  // Claimed before the first await. The demand check below awaits the database,
  // and when the claim came after it, the scheduler and a settings change could
  // both get past the check above and run two syncs side by side, each asking
  // the mirror for every path.
  const running = (async () => {
    const categories = await demandedCategories({ explicit });
    if (!categories.length) {
      if (!noDemandLogged) {
        console.log('TCGCSV sync skipped: nothing on this instance needs TCGCSV prices yet (no Pokémon cards or sealed purchases).');
        noDemandLogged = true;
      }
      return { updated: false, skipped: 'no-demand', requests: 0 };
    }
    noDemandLogged = false;
    return runSync(categories);
  })();
  running.explicit = explicit;
  syncPromise = running;
  try {
    return await running;
  } finally {
    if (syncPromise === running) syncPromise = null;
  }
}

const getGroups = (categoryId) => cachedResults(`/tcgplayer/${categoryId}/groups`);
const getProducts = (categoryId, groupId) => cachedResults(`/tcgplayer/${categoryId}/${groupId}/products`);
const getPrices = (categoryId, groupId) => cachedResults(`/tcgplayer/${categoryId}/${groupId}/prices`);

// Pokémon TCG Pocket sets (A1, A1a, A2b, B1, ...). Cards that exist only in the
// phone game, so TCGplayer has never sold one and no amount of matching will find
// a product. Skipped rather than counted as failures — 2,248 of the cached rows are
// these, and letting them look like misses hides the real ones.
//
// db.js already defaults scan_exclude_digital ON for the same reason.
const isPocketSet = (setId) => /^[ab]\d/i.test(String(setId || ''));

// TCGplayer group names carry a code the set's own name does not:
//   'SV01: Scarlet & Violet Base Set'   vs TCGdex 'Scarlet & Violet'
//   'XY - BREAKthrough'                 vs TCGdex 'BREAKthrough'
// Strip the code so the remainder can be compared to the plain name. The trailing
// ' Base Set' goes too: TCGplayer appends it to the first set of an era, and the
// providers disagree about whether it is part of the name.
const stripGroupCode = (name) => String(name || '')
  .replace(/^[^:]{1,12}:\s*/, '')
  .replace(/^[A-Za-z0-9]{1,6}\s*[-–—]\s*/, '');
const groupTail = (name) => normName(stripGroupCode(name)).replace(/baseset$/, '');

const normWithAnd = (s) => normName(String(s || '').replace(/&/g, ' and ').replace(/collection\s+(\d{4})/i, 'promos $1'));

const SET_ALIASES = {
  basep: ['wotcpromo'],
  swshp: ['swshswordshieldpromocards', 'swsd'],
  xyp: ['xypromos'],
  bwp: ['blackandwhitepromos'],
  dpp: ['diamondandpearlpromos'],
  hgssp: ['hgsspromos'],
  np: ['nintendopromos'],
  smp: ['smpromos'],
  sm1: ['smbaseset', 'sm01'],
  ru1: ['rumble'],
  ex1: ['exrubyandsapphire'],
  ex3: ['exdragon'],
};

// Match a cached set to a TCGplayer group.
//
// Two passes, and the order is the whole safety argument:
//
//   1. EXACT on any of three keys — the set's id against the group's abbreviation,
//      or either side's normalized name, or the group name with its code stripped.
//      Tried inside the language's own category first, then the other, because
//      'Charizard ex 151' exists in both English and Japanese.
//   2. SUFFIX, only for sets pass 1 could not place. TCGplayer prepends the era
//      to older set names ('EX Delta Species', 'EX Team Rocket Returns'), which no
//      exact key recovers. Restricted to the preferred category and REFUSED when
//      more than one group ends that way — 'Base Set' is a suffix of 'SV01:
//      Scarlet & Violet Base Set', and letting that win would price all 102 Base
//      Set cards off a 2023 release. An ambiguous suffix is worse than no match:
//      no match leaves the existing price alone, a wrong one overwrites it.
//
// Measured on the real cache: 148 sets exact, 13 by suffix, 13 unmatched —
// 97% of non-Pocket cards.
function buildGroupMatcher(groupsByCategory) {
  const entries = [];
  for (const [categoryId, groups] of Object.entries(groupsByCategory)) {
    for (const g of groups) {
      const gTail = groupTail(g.name);
      entries.push({
        categoryId: Number(categoryId),
        group: g,
        keys: new Set([
          normId(g.abbreviation),
          normName(g.name),
          normWithAnd(g.name),
          normName(gTail),
          normWithAnd(gTail),
        ].filter(Boolean)),
        nameKey: normWithAnd(g.name),
      });
    }
  }
  return function match(setId, setName, language) {
    const preferred = categoryFor(language);
    const setNorm = normWithAnd(setName);
    const setTail = normWithAnd(groupTail(setName));
    const wanted = [
      normId(setId),
      normName(setName),
      setNorm,
      setTail,
      ...(SET_ALIASES[normId(setId)] || []),
    ].filter(Boolean);

    // 1. Exact, in the card's own catalogue.
    const sameCat = entries.find(e => e.categoryId === preferred && wanted.some(w => e.keys.has(w)));
    if (sameCat) return { ...sameCat, confidence: 1 };

    // 2. Suffix, still in the card's own catalogue. This comes BEFORE looking in
    //    the other catalogue: an exact name match in the wrong language is worse
    //    than a good match in the right one. '151' names a set in both, and pricing
    //    an English 151 off the Japanese catalogue would be confidently wrong.
    //
    //    The length floor keeps a two-character name from matching half the
    //    catalogue; 151 is the shortest real set name and normalizes to 3.
    if (setNorm.length >= 3) {
      const cand = entries.filter(e => e.categoryId === preferred && e.nameKey.endsWith(setNorm));
      if (cand.length === 1) return { ...cand[0], confidence: 0.8 };
    }

    // 3. Exact, in the other catalogue — but ONLY when the language guess could
    //    actually have been wrong. categoryFor sends Japanese to the Japanese
    //    catalogue and everything else to the English one, so for a card that IS
    //    English or Japanese the guess is definitionally right and there is
    //    nothing to fall back to.
    //
    //    Without this the id keys walk straight past the language guard above:
    //    English `dp1` (Diamond & Pearl) exact-matches the Japanese group `DP1:
    //    Space-Time Creation` on its abbreviation, and `bw1` matches `BW1: Black
    //    Collection`. Both scored 0.9 and would price — and, now, IDENTIFY —
    //    English cards off Japanese products. The step-2 comment already says an
    //    exact name match in the wrong language is worse than a good match in the
    //    right one; an exact ID match in the wrong language is worse still,
    //    because ids are short and collide by design across catalogues.
    if (language !== 'English' && language !== 'Japanese') {
      const otherCat = entries.find(e => wanted.some(w => e.keys.has(w)));
      if (otherCat) return { ...otherCat, confidence: 0.9 };
    }

    // No suffix pass across catalogues: loose key plus wrong language is how a set
    // gets priced off an unrelated release.
    return null;
  };
}

// A card number as both sides can agree on.
//
// TCGplayer writes '004/102' where TCGdex writes '4', and TCGplayer's own newer
// sets use bare numbers with letter suffixes ('TG12', 'SV107'). The shared rule
// (setCatalogueMatch.numberKey) takes the part before the slash and drops padding
// zeros while KEEPING any letters — 'TG12' and 'SWSH284' are numbers too, and
// stripping their letters would collide every promo in a set into one key.
const normNumber = numberKey;

// Cached products carry the slim `number`; a raw TCGCSV product carries it in
// extendedData. Both are accepted so a caller can hand either.
const numberOf = (product) => {
  if (product.number != null) return product.number;
  const ext = product.extendedData || [];
  const f = ext.find(e => e && String(e.name).toLowerCase() === 'number');
  return f ? f.value : null;
};

// TCGplayer's finish names -> the price column each belongs in.
//
// Two eras, measured across real groups rather than assumed:
//   modern  (151)            Normal / Holofoil / Reverse Holofoil
//   vintage (Base, Gym)      1st Edition / Unlimited, and the Holofoil variants
//                            of both. Each product carries ONE of the pair, never
//                            both, so there is no conflict to resolve.
//
// 1st Edition gets its own column instead of being folded into Normal. Folding it
// was the first attempt and it was visibly wrong: Blaine's Charizard came out with
// price_normal $699.99 (a 1st Edition HOLO) above price_holofoil $597.59 (the
// Unlimited holo), so the 'Normal' printing displayed a 1st Edition holo's price.
// collection.printing has allowed '1st Edition' since v1.0 with no price column
// behind it, which is the gap this closes.
//
// Unmapped finishes are dropped rather than guessed at — a wrong number presented
// as a right one is worse than a blank.
const SUBTYPE_TO_COLUMN = {
  'Normal': 'price_normal',
  'Unlimited': 'price_normal',
  'Holofoil': 'price_holofoil',
  'Unlimited Holofoil': 'price_holofoil',
  'Reverse Holofoil': 'price_reverse_holofoil',
  '1st Edition': 'price_1st_edition',
  '1st Edition Normal': 'price_1st_edition',
  '1st Edition Holofoil': 'price_1st_edition',
};

// When both names in a pair are present, the plain one wins: 'Normal' is a modern
// set's own word for the finish, 'Unlimited' is the vintage print run. Ordering by
// preference means the fill loop never has to know which era it is in.
const SUBTYPE_PRIORITY = {
  'Normal': 0, 'Unlimited': 1,
  'Holofoil': 0, 'Unlimited Holofoil': 1,
  'Reverse Holofoil': 0,
  // Holo first within 1st Edition for the same reason price_trend prefers holo:
  // a 1st Edition Charizard means the holo.
  '1st Edition Holofoil': 0, '1st Edition Normal': 1, '1st Edition': 2,
};

// marketPrice is the real signal — TCGplayer's computed market value from actual
// sales. midPrice is the midpoint of current LISTINGS, which is a sellers' asking
// price and runs high, so it is only a fallback.
const priceOf = (row) => (row.marketPrice > 0 ? row.marketPrice : (row.midPrice > 0 ? row.midPrice : null));

// Collapse a group's price rows into one per product, in the column shape
// card_cache uses.
function pricesByProduct(rows) {
  const out = new Map();
  // Sorted so the preferred name in each pair is seen first and the fill can be a
  // plain "only if empty".
  const ordered = (rows || [])
    .filter(r => SUBTYPE_TO_COLUMN[r.subTypeName] && priceOf(r) != null)
    .sort((a, b) => (SUBTYPE_PRIORITY[a.subTypeName] ?? 9) - (SUBTYPE_PRIORITY[b.subTypeName] ?? 9));

  for (const r of ordered) {
    const col = SUBTYPE_TO_COLUMN[r.subTypeName];
    const cur = out.get(r.productId)
      || { price_normal: null, price_holofoil: null, price_reverse_holofoil: null, price_1st_edition: null };
    if (cur[col] == null) cur[col] = priceOf(r);
    out.set(r.productId, cur);
  }

  // price_trend is what the app reads when it has no printing to go on. Holofoil
  // first for Pokémon: the cards anyone looks up the price of are holos, and a
  // Charizard's 'Normal' row (when it exists at all) is not the card they mean.
  //
  // 1st Edition is last. It is the priciest number on a vintage card and the least
  // likely thing to be holding — quoting it as the default would inflate every
  // Base Set common's headline price.
  for (const [, p] of out) {
    p.price_trend = p.price_holofoil ?? p.price_normal ?? p.price_reverse_holofoil ?? p.price_1st_edition ?? 0;
  }
  return out;
}

// The (set, language) pairs to price, newest-largest first.
//
// `scope` decides how much of the cache is worth a request:
//   'owned' — sets the user actually holds cards from (or has in a deck, or on a
//             wishlist), which is what the daily sweep needs. One TCGCSV request
//             per set, so this is the difference between ~30 requests and ~670.
//   'all'   — every cached set. For the one-off backfill.
async function setsToPrice(scope = 'owned') {
  const owned = `
    WHERE cc.game = 'pokemon' AND cc.id IN (
      SELECT card_id FROM collection UNION SELECT card_id FROM deck_cards UNION ${WISHLIST_CARDS_SQL}
    )`;
  const rows = await db.all(`
    SELECT cc.set_id, cc.set_name, cc.language, COUNT(*) AS n
      FROM card_cache cc
     ${scope === 'owned' ? owned : `WHERE cc.game = 'pokemon'`}
     GROUP BY cc.set_id, cc.language
     ORDER BY n DESC
  `);
  // These rows already have a source-aware EUR/USD price. TCGCSV must not
  // replace it with a USD proxy or leave printing columns in mixed currencies.
  // Pokémon's TCGplayer-only sets (tcgp-*) are priced by their own sweep
  // (pokemonTcgplayer.refresh), from the same data: priced here as well, each card
  // took two history points a day.
  return rows.filter(r => r.set_id && !r.set_id.startsWith('pokemontcgapi-') && !r.set_id.startsWith('tcgp-') && !isPocketSet(r.set_id));
}

// Price one matched set: fetch its products and prices, join them to the cached
// rows by card number, and write both the prices and the productId.
//
// Returns counts rather than throwing on a partial result — one set failing to
// resolve must not abandon the other 200.
async function priceSet({ set_id, set_name, language }, match, groupDataCache = new Map()) {
  if (String(set_id).startsWith('pokemontcgapi-')) return { set_id, language, matched: false, priced: 0 };
  const hit = match(set_id, set_name, language);
  if (!hit) return { set_id, language, matched: false, priced: 0 };

  const { categoryId, group, confidence } = hit;
  const groupKey = `${categoryId}:${group.groupId}`;
  if (!groupDataCache.has(groupKey)) {
    groupDataCache.set(groupKey, Promise.all([
      getProducts(categoryId, group.groupId),
      getPrices(categoryId, group.groupId),
    ]).then(([products, prices]) => {
      const byNumber = new Map();
      for (const product of products) {
        const key = normNumber(numberOf(product));
        if (!key) continue;
        if (byNumber.has(key)) byNumber.get(key).push(product);
        else byNumber.set(key, [product]);
      }
      return { byNumber, priceFor: pricesByProduct(prices) };
    }));
  }
  const { byNumber, priceFor } = await groupDataCache.get(groupKey);

  const cached = await db.all(
    `SELECT id, name, number, price_source FROM card_cache WHERE game = 'pokemon' AND set_id = ? AND language = ?`,
    [set_id, language]
  );
  const whattrack = require('./whattrackApi');
  const keepsOwn = await whattrack.active();

  // Whose printing this price actually is. TCGplayer has two Pokémon catalogues,
  // English (3) and Japanese (85), and nothing else — so a German, French, Korean or
  // Chinese card is priced off the ENGLISH product for the same set and number
  // (categoryFor sends it there). That is the closest real number available and much
  // better than $0.00, but it is not the price of the card the user owns: a German
  // printing usually trades below the English one, and a Korean one is often not
  // listed at all. Recorded as its own source so the UI can say so instead of
  // presenting a proxy as a quote for this printing.
  const source = (language === 'English' || language === 'Japanese') ? 'tcgcsv' : 'tcgcsv-en';

  let priced = 0;
  for (const row of cached) {
    const hits = byNumber.get(normNumber(row.number));
    const product = hits && productAtNumber(row, hits);
    if (!product) continue;
    const p = priceFor.get(product.productId);
    // The product id is worth storing even with no price attached — it is what
    // makes the marketplace link point at the card instead of at a search.
    await db.run(
      `INSERT OR REPLACE INTO tcgplayer_product (card_id, product_id, category_id, confidence, matched_at)
       VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      [row.id, product.productId, categoryId, confidence]
    );
    if (!p || !(p.price_trend > 0)) continue;
    if (keepsOwn && whattrack.isOurs(row.price_source)) continue;
    await db.run(
      `UPDATE card_cache
          SET price_trend = ?, price_normal = ?, price_holofoil = ?, price_reverse_holofoil = ?,
              price_1st_edition = ?, tcgplayer_product_id = ?, price_source = ?, price_currency = 'USD'
        WHERE id = ?`,
      [p.price_trend, p.price_normal, p.price_holofoil, p.price_reverse_holofoil,
       p.price_1st_edition, product.productId, source, row.id]
    );
    await recordPrice(row.id, p.price_trend);
    priced++;
  }
  return { set_id, language, matched: true, group: group.name, confidence, priced, cached: cached.length };
}

// Refresh Pokémon prices from TCGCSV. `force` bypasses the once-a-day gate, the
// same way the other providers' sweeps do — without it the boot sweep re-runs on
// every restart, which under nodemon means every code edit.
async function updateCollectionPrices(force = false, scope = 'owned') {
  await runSweep({
    key: 'tcgcsv',
    force,
    source: 'tcgcsv',
    // The sync is separate from the sweep: a failed or paused sync (network, 5xx,
    // the 403 cooldown) leaves the last complete version in the cache, and pricing
    // from yesterday's data beats not pricing. Only a true cache miss — no version
    // ever completed — stops the sweep, below.
    prepare: async () => { await syncIfUpdatedSafely('price update'); },
    notDue: { log: 'Skipping TCGCSV price update: already swept within the last 24h.' },
    expected: (err) => {
      if (!isCacheMissError(err)) return false;
      console.warn(`Skipping TCGCSV price update: no completed TCGCSV sync cached yet (${err.message}).`);
      return true;
    },
    failed: (err) => console.error('Error during TCGCSV price update:', err.message),
    price: async () => {
      const sets = await setsToPrice(scope);
      if (!sets.length) return leftDue();

      const groups = {};
      for (const categoryId of Object.values(CATEGORY)) {
        groups[categoryId] = await getGroups(categoryId);
      }
      const match = buildGroupMatcher(groups);

      console.log(`Starting TCGCSV price update for ${sets.length} Pokémon sets (${scope})...`);
      let priced = 0, unmatched = [], answered = 0, lastError = null;
      const groupDataCache = new Map();
      // Sequential: this is one request per set against somebody else's free mirror,
      // and the sweep has all day to finish.
      for (const s of sets) {
        try {
          const r = await priceSet(s, match, groupDataCache);
          if (!r.matched) unmatched.push(`${s.set_id} (${s.language})`);
          else answered++;
          priced += r.priced;
        } catch (e) {
          // Reads come from the cache, never the network, so there is no 403 to
          // stop for here: one set failing must not abandon the rest.
          lastError = e;
          console.warn(`TCGCSV: ${s.set_id} (${s.language}) failed: ${e.message}`);
        }
      }
      // Every set it could place failed: the cache cannot answer, which is not a
      // sweep done. The error goes to the handler below — a cache miss waits for the
      // next sync, any other failure is reported — and the sweep stays due.
      if (lastError && !answered) throw lastError;
      console.log(`TCGCSV price update complete: ${priced} cards priced.`);
      // Named, not just counted. An unmatched set is a silent price gap otherwise,
      // and the list is what makes the matcher improvable.
      if (unmatched.length) {
        console.log(`TCGCSV: no TCGplayer group for ${unmatched.length} set(s): ${unmatched.slice(0, 20).join(', ')}${unmatched.length > 20 ? ', …' : ''}`);
      }
      return undefined;
    },
  });
}

// Run the daily sync for a reader that can live with the existing cache. Never
// throws; returns the sync result, or null when it failed.
async function syncIfUpdatedSafely(context, options) {
  try {
    return await syncIfUpdated(options);
  } catch (err) {
    if (isCooldownError(err)) {
      console.warn(`TCGCSV sync paused by HTTP 403 cooldown; ${context} uses the cached data.`);
    } else {
      console.warn(`TCGCSV sync failed (${err.message}); ${context} uses the cached data.`);
    }
    return null;
  }
}

module.exports = {
  CATEGORY,
  categoryFor,
  setsToPrice,
  SYNC_CATEGORIES,
  BASE_SYNC_CATEGORIES,
  syncCategories,
  demandedCategories,
  sealedExtraEnabled,
  setSealedExtraEnabled,
  SEALED_ONLY_CATEGORY,
  syncIfUpdated,
  syncIfUpdatedSafely,
  currentVersion,
  fetchIndex,
  OPTIONAL_SYNC_CATEGORIES,
  updateCollectionPrices,
  parseResults,
  client,
  priceSet,
  getGroups,
  getProducts,
  getPrices,
  buildGroupMatcher,
  groupTail,
  stripGroupCode,
  isPocketSet,
  normNumber,
  numberOf,
  pricesByProduct,
  isCooldownError,
  isCacheMissError,
  TCGCSV_403_COOLDOWN_HOURS,
  SUBTYPE_TO_COLUMN,
  USER_AGENT,
};
