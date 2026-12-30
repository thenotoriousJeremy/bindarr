// SQLite's CURRENT_TIMESTAMP stores UTC but as a naive "YYYY-MM-DD HH:MM:SS"
// string with no timezone marker. JS's Date parser treats a string like that
// as LOCAL time, so on any server not running in UTC, a value that's really
// "now" gets parsed as hours off — enough to misorder it against a properly
// UTC-tagged timestamp (e.g. an ISO string with a trailing Z). Always read
// SQLite datetimes through this so they compare correctly against Date.now()
// or other real UTC timestamps.
function parseSqliteUtc(str) {
  if (!str) return new Date(NaN);
  return /Z$|[+-]\d\d:\d\d$/.test(str) ? new Date(str) : new Date(str.replace(' ', 'T') + 'Z');
}

// How long ago that was, in ms; for ever, where it is not known.
function ageMs(ts) {
  const at = parseSqliteUtc(ts);
  return Number.isNaN(at.getTime()) ? Infinity : Date.now() - at.getTime();
}

function resolveCardPrice(card) {
  if (!card) return 0;
  // A value set on the copy wins over every provider price. It is either what the
  // owner typed or what a graded-price provider returned for this exact slab, and
  // both know something card_cache cannot: a PSA 10 is worth a multiple of the raw
  // price, and the raw price is all the card APIs quote. Only rows selected with
  // collection.market_value carry it, so a bare card_cache row is unaffected.
  if (card.market_value > 0) return card.market_value;
  if (card.printing === 'Holofoil' && card.price_holofoil !== null && card.price_holofoil > 0) {
    return card.price_holofoil;
  }
  if (card.printing === 'Reverse Holofoil' && card.price_reverse_holofoil !== null && card.price_reverse_holofoil > 0) {
    return card.price_reverse_holofoil;
  }
  if (card.printing === 'Normal' && card.price_normal !== null && card.price_normal > 0) {
    return card.price_normal;
  }
  // '1st Edition' has been a legal printing since v1.0 but had no price of its own,
  // so it fell through to price_trend — the UNLIMITED price. On a Base Set Charizard
  // that understates the card by thousands. Only TCGCSV fills this column, so the
  // fallthrough below still covers every row nothing has priced that way.
  if (card.printing === '1st Edition' && card.price_1st_edition !== null && card.price_1st_edition > 0) {
    return card.price_1st_edition;
  }
  // A Magic etched foil, which Scryfall prices on its own (scryfallApi). Without
  // one, the traditional foil's price is the nearest real quote.
  if (card.printing === 'Etched') {
    if (card.price_etched != null && card.price_etched > 0) return card.price_etched;
    if (card.price_holofoil != null && card.price_holofoil > 0) return card.price_holofoil;
  }
  return card.price_trend || 0;
}

// What one owned copy is worth to its owner: its finish's market price
// (resolveCardPrice), then the owner's valuation (shared/copyAttributes.mjs
// copyValueFrom): a proxy is worth nothing, a value set on the copy stands, and
// valued by condition a played copy is worth its share of the Near Mint price.
// `valuation` is valuationOf(user); without one a copy is valued by condition at
// the default shares, as a new account is.
const { copyValueFrom, valuationOf, conditionFactor } = require('../../../shared/copyAttributes.mjs');
function copyValue(row, valuation = valuationOf(null)) {
  if (!row) return 0;
  return copyValueFrom(resolveCardPrice({ ...row, market_value: null }), row, valuation);
}

// The same in SQL, for queries that sum or rank in the database: COPY_PRICE_SQL
// (the finish's price, a value on the copy first), times the condition's share
// when the owner values by condition, and 0 for a proxy. The shares are numbers
// read through readConditionFactors, so they are inlined, not bound.
function copyValueSql(valuation = valuationOf(null)) {
  const { COPY_PRICE_SQL } = require('./collectionMetrics');
  const factor = valuation && valuation.byCondition
    ? `(CASE WHEN COALESCE(c.grader, 'Raw') <> 'Raw' THEN 1 ${['Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged']
      .map(cond => `WHEN c.condition = '${cond}' THEN ${Number(conditionFactor(cond, valuation.factors))}`).join(' ')} ELSE 1 END)`
    : '1';
  return `(CASE WHEN COALESCE(c.proxy, 0) = 1 THEN 0
      WHEN c.market_value IS NOT NULL AND c.market_value > 0 THEN c.market_value
      ELSE ROUND(COALESCE(${COPY_PRICE_SQL}, 0) * ${factor}, 2) END)`;
}

// A list kept as JSON, or [] for none, for text that is not JSON and for JSON that is no
// list: one such row would otherwise take a whole page of cards down with it.
function listIn(text) {
  try {
    const list = JSON.parse(text || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

// Hydrate a raw card_cache row: its array columns are stored as JSON strings,
// so parse them back to arrays. Missing columns (e.g. color_identity on a
// Pokémon row) become []. Returns a shallow copy; the raw row is untouched.
function parseCardRow(row) {
  if (!row) return row;
  const parsed = {
    ...row,
    subtypes: listIn(row.subtypes),
    types: listIn(row.types),
    color_identity: listIn(row.color_identity),
    // Magic keyword abilities ('["Flying","Ward"]'), on the rows that have them.
    ...(typeof row.keywords === 'string' ? { keywords: listIn(row.keywords) } : {}),
  };
  // A card's numeric stats (Riftbound's energy/might/power) are a JSON object.
  // Only parsed when the column was selected, so a partial row stays partial.
  if (typeof row.attributes === 'string') {
    try { parsed.attributes = JSON.parse(row.attributes); } catch { parsed.attributes = null; }
  }
  return parsed;
}

// position orders cards WITHIN a single compartment (a binder page, a box
// row) — see compartmentSort.js for how a card's compartment+position is
// chosen in the first place.
async function rebalanceCompartmentPositions(db, compartmentId, userId) {
  if (!compartmentId) return;
  const cards = await db.all(`SELECT id FROM collection WHERE compartment_id = ? AND user_id = ? ORDER BY position ASC`, [compartmentId, userId]);
  for (let i = 0; i < cards.length; i++) {
    const cleanPos = (i + 1) * 1000;
    await db.run(`UPDATE collection SET position = ? WHERE id = ?`, [cleanPos, cards[i].id]);
  }
}

const isVintageSet = (setId) => {
  const id = (setId || '').toLowerCase();
  return id.startsWith('base') || id.startsWith('gym') || id.startsWith('neo') ||
         id.startsWith('lc') || id.startsWith('ecard') || id.startsWith('ex') ||
         id.startsWith('pop') || id.startsWith('promo1') || id.startsWith('si') ||
         id.startsWith('xy12') || id.startsWith('cel25');
};

// Record a price point, but only when it actually moved. The price sweep runs
// on every boot and nodemon reboots on every code edit, so the unguarded insert
// was writing a fresh row per card per restart — 17k rows in a single day, all
// the same number. A price series only needs the points where the price
// changed; the flat stretches between them are implied by the line.
//
// Each point carries the currency it was quoted in, read off the card_cache row
// the caller has just written (every caller caches before recording). Reading it
// here rather than taking it as an argument keeps the nine call sites unchanged
// and means none of them can pass a currency that disagrees with the row. The
// same number in a different currency is a new point: it starts the new series
// the readers in routes/stats.js filter to.
async function recordPrice(cardId, price) {
  if (!cardId || !(price > 0)) return false;
  const db = require('../db');
  const card = await db.get(`SELECT price_currency FROM card_cache WHERE id = ?`, [cardId]);
  const currency = (card && card.price_currency) || 'USD';
  const last = await db.get(
    `SELECT price, currency FROM price_history WHERE card_id = ? ORDER BY recorded_at DESC LIMIT 1`,
    [cardId]
  );
  // A legacy point with no currency is taken to be in the card's current one,
  // which is what the migration backfilled it to anyway.
  if (last && last.price === price && (last.currency || currency) === currency) return false;
  // Millisecond resolution, not CURRENT_TIMESTAMP, and always after the card's
  // newest point: recorded_at is part of the primary key and is what "newest" is
  // read by. Stamped with the clock alone, several movements in the same
  // millisecond or two were dropped, or filed before the one they followed.
  // parseSqliteUtc already reads the fractional form correctly.
  await db.run(
    `INSERT OR IGNORE INTO price_history (card_id, price, currency, recorded_at)
     VALUES (?, ?, ?, MAX(strftime('%Y-%m-%d %H:%M:%f', 'now'), COALESCE(
       (SELECT strftime('%Y-%m-%d %H:%M:%f', MAX(recorded_at), '+0.001 seconds') FROM price_history WHERE card_id = ?), '')))`,
    [cardId, price, currency, cardId]
  );
  return true;
}

// Record the price the card_cache row holds NOW, not the one a provider just
// returned. cacheNormalizedCards keeps a TCGCSV price over a provider's own (see
// utils/cardCache), so what a refresh fetched is not always what was stored, and
// recording the fetched number put a Cardmarket point into a TCGplayer series
// every day. The stored one keeps a card's history in one source and one
// currency; a repeat of the price already recorded adds nothing.
async function recordStoredPrice(cardId) {
  if (!cardId) return false;
  const db = require('../db');
  const row = await db.get(`SELECT price_trend FROM card_cache WHERE id = ?`, [cardId]);
  return row ? recordPrice(cardId, row.price_trend) : false;
}

// Scryfall: "We only update prices for cards once per day. Fetching card data
// more frequently than 24 hours will not yield new prices."
// (https://scryfall.com/docs/api/rate-limits). Sweeping more often than daily
// is pure load for zero new data, so both providers gate on this.
const PRICE_SWEEP_INTERVAL_MS = 1000 * 60 * 60 * 24;
// tcgdex gets its own clock: it serves the non-English Pokémon cards that
// pokemontcg.io has no rows for, so the two sweep different cards and letting
// either one mark the other's gate would silently skip a whole language.
// Every provider that sweeps needs an entry here, and an unknown key is treated as
// "do not sweep" — so a provider added to server.js but forgotten here goes quiet
// instead of loud: shouldSweepPrices returns false, the boot catch-up skips, and
// markPricesSwept no-ops. That is exactly what happened to tcgcsv on first run.
const SWEEP_COLUMN = {
  mtg: 'mtg_prices_swept_at',
  pokemon: 'pokemon_prices_swept_at',
  tcgdex: 'tcgdex_prices_swept_at',
  pokemontcgapi: 'pokemontcgapi_prices_swept_at',
  tcgcsv: 'tcgcsv_prices_swept_at',
  whattrack: 'whattrack_prices_swept_at',
  // Lorcana was the next one to go quiet exactly as the paragraph above
  // predicts. lorcastApi has asked for 'lorcana' since it was written and
  // db.js has had the column since then too, but this map never got the key --
  // so shouldSweepPrices('lorcana') answered false forever, markPricesSwept
  // no-opped, and lorcana_prices_swept_at has never once been written on any
  // install. It was invisible because the daily interval passed force: true and
  // skipped the gate, which is exactly why that argument is gone now.
  lorcana: 'lorcana_prices_swept_at',
  // TCGplayer prices for Riftbound via TCGCSV (riftboundPrices.js). Its own clock
  // rather than tcgcsv's: the two sweep different games, and one marking the
  // other's gate would silently skip a game for a day.
  riftbound: 'riftbound_prices_swept_at',
  tcgcsvgames: 'tcgcsvgames_prices_swept_at',
};

// How often the automatic sweep is allowed to run, as configured. 0 turns it off.
//
// Every provider here is free except one, and that one is metered: the optional
// pokemontcgapi.com provider charges credits per card refreshed, so a daily
// sweep of a 5,000-card collection is a recurring bill rather than a recurring
// courtesy. Someone who checks their collection value monthly should be able to
// say so and pay a thirtieth as much.
//
// Unreadable or missing settings fall back to daily, which is what every install
// did before this existed.
const DEFAULT_PRICE_REFRESH_DAYS = 1;

async function priceRefreshDays() {
  const db = require('../db');
  try {
    const row = await db.get(`SELECT price_refresh_days FROM app_settings WHERE id = 1`);
    const n = Number(row && row.price_refresh_days);
    return Number.isInteger(n) && n >= 0 ? n : DEFAULT_PRICE_REFRESH_DAYS;
  } catch {
    return DEFAULT_PRICE_REFRESH_DAYS;
  }
}

// Has this game's price sweep gone stale enough to be worth running again?
//
// This is now the ONLY thing deciding when an automatic sweep runs. server.js
// used to pass force: true from its daily timer, on the reasoning that the timer
// was itself the right cadence — which meant this function's answer was ignored
// in the only case that mattered, and that a provider missing from SWEEP_COLUMN
// (tcgcsv once, lorcana until today) looked fine because the forced path never
// asked. The timer now ticks hourly and unforced, and this decides.
//
// Hourly rather than daily on purpose: with a daily tick and a daily interval,
// any drift at all leaves "23h 59m elapsed" at the moment of the tick, which
// skips and turns a daily refresh into an every-other-day one. Checking often
// and refusing cheaply has no such edge.
async function shouldSweepPrices(game) {
  const col = SWEEP_COLUMN[game];
  if (!col) return false;
  const days = await priceRefreshDays();
  if (days === 0) return false;            // automatic refresh switched off
  const db = require('../db');
  try {
    const row = await db.get(`SELECT ${col} AS sweptAt FROM app_settings WHERE id = 1`);
    if (!row || !row.sweptAt) return true;
    return Date.now() - parseSqliteUtc(row.sweptAt).getTime() >= days * PRICE_SWEEP_INTERVAL_MS;
  } catch {
    return true; // never block the sweep on a bookkeeping failure
  }
}

async function markPricesSwept(game) {
  const col = SWEEP_COLUMN[game];
  if (!col) return;
  const db = require('../db');
  try {
    await db.run(`UPDATE app_settings SET ${col} = CURRENT_TIMESTAMP WHERE id = 1`);
  } catch (e) {
    console.warn(`Could not record ${game} price sweep time:`, e.message);
  }
}

// The cards on a wishlist, as a SELECT of card_id for a price sweep's UNION. A
// sweep prices the cards held and the cards in decks, and these: price alerts
// watch wanted cards too (notify.js), and since wanted cards left the collection
// for the Lists feature's wishlists (WEB-03) nothing else would keep their prices
// and price history moving. A card on any other list counts once it has a most they'd
// pay, which is a promise to watch its price.
const WISHLIST_CARDS_SQL = `SELECT wi.card_id FROM card_list_items wi JOIN card_lists wl ON wl.id = wi.list_id WHERE wl.kind = 'wishlist' OR wi.price_max IS NOT NULL`;

// Every card somebody has, decks or wants.
const HELD_CARDS_SQL = `SELECT card_id FROM collection UNION SELECT card_id FROM deck_cards UNION ${WISHLIST_CARDS_SQL}`;

async function heldCardIds() {
  const db = require('../db');
  return new Set((await db.all(HELD_CARDS_SQL)).map(r => r.card_id));
}

// In the order a card's own price (price_trend) is picked from them.
const FINISH_PRICES = ['price_normal', 'price_holofoil', 'price_etched', 'price_reverse_holofoil'];
const STORED_PRICES = ['price_trend', ...FINISH_PRICES, 'price_avg1', 'price_avg7', 'price_avg30', 'price_currency', 'price_source'];

// The prices `row` would lose by being written over `old`, or null for none.
function pricesLost(row, old) {
  // Nothing quoted at all: the old price, whole, in its own currency.
  if (!(row.price_trend > 0)) return old;
  // A finish missing: filled only from the same currency.
  if ((row.price_currency || 'USD') !== (old.price_currency || 'USD')) return null;
  const gaps = FINISH_PRICES.filter(c => !(row[c] > 0) && old[c] > 0);
  if (!gaps.length) return null;
  const kept = Object.fromEntries(gaps.map(c => [c, old[c]]));
  // The card's price was that of a finish not quoted today: it stays too, or the
  // card would take the price of its foil for a day.
  if (gaps.includes(FINISH_PRICES.find(c => old[c] === old.price_trend))) kept.price_trend = old.price_trend;
  return kept;
}

// `rows` as they are about to be cached: where a source quotes nothing today for
// a card somebody holds, the price stored for it stays. `held` saves reading it
// again for a caller that has it.
async function keepStoredPrices(rows, held = null) {
  const db = require('../db');
  const bare = rows.filter(r => ['price_trend', ...FINISH_PRICES].some(c => !(r[c] > 0))).map(r => r.id);
  const stored = new Map();
  for (let i = 0; i < bare.length; i += 400) {
    const chunk = bare.slice(i, i + 400);
    const found = await db.all(`SELECT id, ${STORED_PRICES.join(', ')} FROM card_cache
      WHERE price_trend > 0 AND id IN (${chunk.map(() => '?').join(', ')})`, chunk);
    for (const row of found) stored.set(row.id, row);
  }
  const lost = rows.map(row => (stored.has(row.id) ? pricesLost(row, stored.get(row.id)) : null));
  if (!lost.some(Boolean)) return rows;
  const ids = held || await heldCardIds();
  return rows.map((row, i) => (lost[i] && ids.has(row.id) ? { ...row, ...lost[i] } : row));
}

module.exports = {
  HELD_CARDS_SQL,
  heldCardIds,
  keepStoredPrices,
  parseSqliteUtc, ageMs,
  shouldSweepPrices,
  markPricesSwept,
  SWEEP_COLUMN,
  WISHLIST_CARDS_SQL,
  priceRefreshDays,
  DEFAULT_PRICE_REFRESH_DAYS,
  PRICE_SWEEP_INTERVAL_MS,
  resolveCardPrice,
  copyValue,
  copyValueSql,
  valuationOf,
  parseCardRow,
  rebalanceCompartmentPositions,
  isVintageSet,
  recordPrice,
  recordStoredPrice
};
