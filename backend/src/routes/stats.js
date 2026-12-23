const express = require('express');
const db = require('../db');
const { resolveCardPrice, copyValue, copyValueSql, valuationOf, isVintageSet, parseSqliteUtc } = require('../utils/priceHelpers');
const { conditionFactor } = require('../../../shared/copyAttributes.mjs');
const { convert, pickUnit, roundMoney, parseCurrencyParam } = require('../utils/fx');
const fxRates = require('../fxRates');
const { OWNED_SQL, typeBuckets } = require('../utils/collectionMetrics');
const { realizedGains } = require('../utils/sales');
const { ownedByNumber } = require('../utils/setCompletion');
const { recordedPrices, valueTimeline, copyMove } = require('../utils/valueHistory');
const setListing = require('../setListing');
const languages = require('../utils/languages');

const games = require('../utils/games');
const { route } = require('../utils/route');

// How many offers and recorded trades wait for someone's answer. Takes their id twice.
const OFFERS_SQL = `(SELECT COUNT(*) FROM user_transfers WHERE recipient_id = ? AND status = 'pending')
      + (SELECT COUNT(*) FROM historical_trades WHERE recipient_id = ? AND status = 'pending_confirmation')`;

// Every answer here is about the games asked for (utils/games asked).
const ofGames = (asked) => (asked.length ? ` AND cc.game IN (${asked.map(() => '?').join(', ')})` : '');

const router = express.Router();
const DAY = 24 * 60 * 60 * 1000;

const rowCurrency = (row) => row.price_currency || 'USD';

// Cardmarket's rolling averages are quoted in euros. The one provider that can
// fill those columns from TCGplayer instead says so in price_source.
const avgCurrency = (row) => (row.price_source === 'pokemontcgapi-tcgplayer' ? 'USD' : 'EUR');

// Which currency this response's money is reported in (review item 9).
//
// Prices are stored as each marketplace quoted them (Scryfall and TCGplayer in
// USD, Cardmarket and TCGdex in EUR), and the totals here used to add them up as
// they stood, so one $10 card and one 10 EUR card were "worth 20" of nothing in
// particular. Now every amount is converted to `?currency=` (the owner's display
// currency, default USD) through the ECB rates first. Without rates, a
// collection quoted in one currency is reported in that currency, and a mixed
// one has no single total at all: `unit` is null, and the per-currency subtotals
// are the only honest answer.
async function reportingUnit(rows, requested) {
  const target = parseCurrencyParam(requested) || 'USD';
  const fx = await fxRates.latestRates();
  const currencies = new Set(rows.filter(r => resolveCardPrice(r) > 0).map(rowCurrency));
  const unit = pickUnit(currencies, target, fx);
  // A zero is zero in every currency, so it never needs a rate.
  const toUnit = (amount, from) => (!amount ? 0 : (unit ? convert(amount, from, unit, fx) : null));
  const converted = unit != null && [...currencies].some(c => c !== unit);
  return { target, fx, unit, currencies, toUnit, converted, fxDate: converted ? fx.date : null };
}

const roundByCurrency = (byCurrency) => Object.fromEntries(
  Object.entries(byCurrency).sort(([a], [b]) => a.localeCompare(b)).map(([c, v]) => [c, roundMoney(v, c)])
);

// Set progress for the dashboard, counted by the set page's rules
// (utils/setCompletion.js) so a set reads the same on both: a card of the set is
// owned when any copy has its collector number, in any language ("#7" and "#007"
// are one card) unless listed cards share that number, and a Pokémon set also
// gathers copies filed under the other provider's id for it. `rows` are the copies
// the user owns (no wishlist), with card_id, name, game, set_id, set_name, number,
// language and quantity.
//
// The size is the set's listing when the set page has listed it, the number that
// page counts against; else the `sets` table's printed_total (what a player counts
// to), else its total. A set with neither has no completion to report and is
// skipped: "3 / 150" for a set of 64 cards is a wrong answer presented as a
// measurement, which a flat-150 fallback once was. Magic's card_cache codes are
// bare ("mh3") and its `sets` ids prefixed ("mtg-mh3"), so the id is mapped.
async function setCompletionProgress(rows) {
  const { normId, unpadId, normName } = require('../utils/setCatalogueMatch');
  const groups = new Map();
  const buckets = new Map();
  const bucket = (game, kind, key, row) => {
    if (!key) return;
    const k = `${game}|${kind}|${key}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(row);
  };
  for (const row of rows) {
    if (!row.set_id) continue;
    const game = row.game || 'pokemon';
    const key = `${game}|${row.set_id}`;
    if (!groups.has(key)) groups.set(key, { game, setId: row.set_id, name: row.set_name, rows: [] });
    groups.get(key).rows.push(row);
    bucket(game, 'id', normId(row.set_id), row);
    bucket(game, 'unpad', unpadId(row.set_id), row);
    if (game === 'pokemon') bucket(game, 'name', normName(row.set_name), row);
  }
  if (!groups.size) return [];

  const setRowId = (g) => (g.game === 'mtg' ? `mtg-${String(g.setId).toLowerCase()}` : g.setId);
  const sizes = new Map();
  const ids = [...new Set([...groups.values()].map(setRowId))];
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const s of await db.all(
      `SELECT id, COALESCE(NULLIF(printed_total, 0), NULLIF(total, 0)) AS size FROM sets WHERE id IN (${part.map(() => '?').join(',')})`, part
    )) sizes.set(s.id, s.size);
  }

  // The listing key the set page would read: the language most of the copies are
  // in, for Pokémon, whose sets differ by language.
  const listingKeys = new Map();
  for (const [key, g] of groups) {
    let lang = 'en';
    if (g.game === 'pokemon') {
      const counts = new Map();
      for (const r of g.rows) counts.set(r.language, (counts.get(r.language) || 0) + 1);
      lang = languages.toCode([...counts].sort((a, b) => b[1] - a[1])[0][0] || 'English');
    }
    if (setListing.supports(g.game)) listingKeys.set(key, { game: g.game, ...setListing.listingKey(g.game, g.setId, lang) });
  }
  const listed = new Map();
  const wanted = [...new Set([...listingKeys.values()].map(k => k.setId))];
  for (let i = 0; i < wanted.length; i += 500) {
    const part = wanted.slice(i, i + 500);
    for (const l of await db.all(
      `SELECT game, language, set_id, card_ids FROM set_listings WHERE set_id IN (${part.map(() => '?').join(',')})`, part
    )) {
      let cardIds = [];
      try { cardIds = JSON.parse(l.card_ids) || []; } catch { cardIds = []; }
      listed.set(`${l.game}|${l.language}|${l.set_id}`, cardIds);
    }
  }
  const listedIds = (key) => {
    const lk = listingKeys.get(key);
    return (lk && listed.get(`${lk.game}|${lk.lang}|${lk.setId}`)) || [];
  };

  // The listed cards' numbers and names, to tell shared numbers apart. All sets in
  // one pass. A TCGplayer set nobody has opened has no listing yet; its listing
  // would be its cached rows (setListing.listedFromCache), so those are read instead.
  const cardsById = new Map();
  const shownIds = [...new Set([...groups.keys()].flatMap(listedIds))];
  for (let i = 0; i < shownIds.length; i += 500) {
    const part = shownIds.slice(i, i + 500);
    for (const c of await db.all(
      `SELECT id, name, number FROM card_cache WHERE id IN (${part.map(() => '?').join(',')})`, part
    )) cardsById.set(c.id, c);
  }
  const unlisted = new Map();
  const cachedSets = [...groups].filter(([key, g]) => setListing.listedFromCache(g.game, g.setId) && !listedIds(key).length).map(([, g]) => g.setId);
  for (let i = 0; i < cachedSets.length; i += 500) {
    const part = cachedSets.slice(i, i + 500);
    for (const c of await db.all(
      `SELECT id, name, number, set_id FROM card_cache WHERE set_id IN (${part.map(() => '?').join(',')})`, part
    )) {
      if (!unlisted.has(c.set_id)) unlisted.set(c.set_id, []);
      unlisted.get(c.set_id).push(c);
    }
  }

  const progress = [];
  for (const [key, g] of groups) {
    const cardIds = listedIds(key);
    const total = cardIds.length || sizes.get(setRowId(g));
    if (!total) continue;
    const set = { id: g.setId, name: g.name };
    const candidates = new Set([
      ...(buckets.get(`${g.game}|id|${normId(set.id)}`) || []),
      ...(buckets.get(`${g.game}|unpad|${unpadId(set.id)}`) || []),
      ...(g.game === 'pokemon' ? (buckets.get(`${g.game}|name|${normName(set.name)}`) || []) : []),
    ]);
    const cards = cardIds.length ? cardIds.map(id => cardsById.get(id)).filter(Boolean) : unlisted.get(g.setId);
    const owned = [...ownedByNumber([...candidates], set, g.game, cards).values()].filter(e => e.quantity > 0).length;
    progress.push({
      setId: g.setId,
      setName: g.name || 'Other',
      ownedUnique: owned,
      totalCards: total,
      // Rounded as the set page rounds it.
      percent: Math.min(100, Math.round((owned / total) * 1000) / 10),
    });
  }
  return progress;
}

// 7. Get Collection Statistics & Analytics
router.get('/stats', route('Failed to compute statistics', async (req, res) => {
  const asked = games.asked(req.query);
  if (!asked) return res.status(400).json({ error: 'Invalid game' });
  const gameFilter = ofGames(asked);
  const statsParams = [req.user.id, ...asked];

  // Every copy the user owns: the collection list, never the wishlist.
  const query = `
    SELECT
      c.quantity, c.purchase_price, c.added_at, c.printing, c.condition, c.card_id, c.market_value, c.language,
      c.grader, c.proxy,
      cc.name, cc.types, cc.subtypes, cc.supertype, cc.game, cc.rarity, cc.set_name, cc.set_id, cc.number, cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched,
      cc.price_avg1, cc.price_avg7, cc.price_avg30, cc.price_currency, cc.price_source,
      l.name as location_name
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    LEFT JOIN locations l ON c.location_id = l.id
    WHERE c.user_id = ? AND ${OWNED_SQL}${gameFilter}
  `;
  const rows = await db.all(query, statsParams);
  // What each copy is worth to this owner: by condition unless they turned that
  // off, nothing for a proxy (shared/copyAttributes.mjs).
  const valuation = valuationOf(req.user);
  const money = await reportingUnit(rows, req.query.currency);
  const { unit, toUnit } = money;
  const valueByCurrency = {};

  let totalCards = 0;
  let uniqueCards = rows.length;
  let totalValue = 0;
  let totalSpent = 0;
  // The copies somebody wrote a price paid for, and what those are worth.
  let paidCards = 0;
  let paidWorth = 0;
  let unsortedCount = 0;
  let nearMintCount = 0;
  let vintageCount = 0;

  const now = Date.now();
  const oneDayMs = 24 * 60 * 60 * 1000;
  const sevenDaysMs = 7 * oneDayMs;
  const thirtyDaysMs = 30 * oneDayMs;

  // Cardmarket's avg7/avg30 are the only genuine historical price data this
  // app can get (nothing goes back further than 30 days from any source).
  // Both the "now" and "then" totals below are summed over the SAME subset
  // of cards that actually have that real data, so the percentage change
  // isn't skewed by cards silently missing from one side of the comparison.
  let value7dAgo = 0, valueNowFor7d = 0;
  let value30dAgo = 0, valueNowFor30d = 0;

  const typeCounts = {};
  const rarityCounts = {};
  const setCounts = {};
  const locationCounts = {};

  rows.forEach(row => {
    const qty = row.quantity || 1;
    const price = copyValue(row, valuation);
    const addedTime = row.added_at ? parseSqliteUtc(row.added_at).getTime() : now;
    const cur = rowCurrency(row);
    // In `unit`, or 0 for a row that cannot be, which only happens when unit
    // is null, and then nothing summed in unit is reported.
    const value = toUnit(qty * price, cur) || 0;

    totalCards += qty;
    if (price > 0) valueByCurrency[cur] = (valueByCurrency[cur] || 0) + qty * price;
    totalValue += value;
    totalSpent += qty * (row.purchase_price || 0);
    if (row.purchase_price > 0) {
      paidCards += qty;
      paidWorth += value;
    }
    if (!row.location_name) unsortedCount += qty;

    if (row.condition === 'Near Mint') {
      nearMintCount += qty;
    }

    // Pokémon set ids only: 'ex', 'si' and 'base' prefixes mean nothing to Magic.
    if (row.game === 'pokemon' && isVintageSet(row.set_id)) {
      vintageCount += qty;
    }

    // Only count a card toward the historical comparison if it was owned
    // that long ago AND has real Cardmarket data for both ends of the
    // window. Comparing avg7/avg30 against price_trend (usually TCGPlayer)
    // would mix two different marketplaces' pricing and produce a "change"
    // that's really just the static US/EU price gap, not real movement —
    // avg1 keeps both sides of the comparison on Cardmarket.
    //
    // Converted like everything else: averages from both marketplaces can sit
    // in one collection. A row whose average cannot be converted drops out of
    // both ends, which keeps the subset the same on each side.
    const avgCur = avgCurrency(row);
    const then7 = toUnit(qty * row.price_avg7, avgCur), then30 = toUnit(qty * row.price_avg30, avgCur);
    const nowAvg = toUnit(qty * row.price_avg1, avgCur);
    if (addedTime <= now - sevenDaysMs && row.price_avg7 > 0 && row.price_avg1 > 0 && then7 != null && nowAvg != null) {
      value7dAgo += then7;
      valueNowFor7d += nowAvg;
    }
    if (addedTime <= now - thirtyDaysMs && row.price_avg30 > 0 && row.price_avg1 > 0 && then30 != null && nowAvg != null) {
      value30dAgo += then30;
      valueNowFor30d += nowAvg;
    }

    // Type breakdown, bucketed the way the Prometheus metrics bucket it.
    // Pokémon's trainers and basic energies have no type and are not Colorless.
    const buckets = row.game === 'pokemon' && ['Trainer', 'Energy'].includes(row.supertype) ? ['Trainer'] : typeBuckets(row);
    for (const t of buckets) typeCounts[t] = (typeCounts[t] || 0) + qty;

    // Rarity
    const rarity = row.rarity || 'Unknown';
    rarityCounts[rarity] = (rarityCounts[rarity] || 0) + qty;

    // Set
    const set = row.set_name || 'Other';
    if (!setCounts[row.set_id]) {
      setCounts[row.set_id] = { name: set, count: 0, value: 0 };
    }
    setCounts[row.set_id].count += qty;
    setCounts[row.set_id].value += value;

    // Location
    const loc = row.location_name || 'Unassigned';
    locationCounts[loc] = (locationCounts[loc] || 0) + qty;
  });

  // Get top most valuable cards (scoped to user). Ranked in `unit`, so a 40 EUR
  // card is compared with a $45 one at the day's rate rather than as 40 vs 45.
  const rankFactor = { sql: '1', params: [] };
  if (unit && money.converted) {
    const whens = [...money.currencies].map(c => {
      rankFactor.params.push(c, convert(1, c, unit, money.fx));
      return 'WHEN ? THEN ?';
    });
    rankFactor.sql = `(CASE COALESCE(cc.price_currency, 'USD') ${whens.join(' ')} ELSE 1 END)`;
  }
  const topValuableQuery = `
    SELECT
      c.id AS entry_id, c.location_id, (SELECT name FROM locations WHERE id = c.location_id) AS location_name,
      (SELECT type FROM locations WHERE id = c.location_id) AS location_type,
      c.quantity, c.condition, c.printing, c.language, c.purchase_price, c.is_trade, c.favorite, c.list_type,
      c.grader, c.grade, c.market_value, c.proxy,
      cc.id as card_id, cc.name, cc.printed_name, cc.rarity, cc.set_name, cc.set_id, cc.number, cc.image_url, cc.image_url_back,
      cc.game, cc.supertype, cc.subtypes, cc.types, cc.cmc, cc.color_identity, cc.price_trend,
      cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched, cc.price_currency
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    WHERE c.user_id = ? AND ${OWNED_SQL}${gameFilter}
    -- Copies alike are one card of the list.
    GROUP BY c.card_id, c.printing, c.language, c.condition, c.grader, c.grade, c.market_value, c.proxy
    -- Mirrors copyValue, market_value first. A PSA 10 valued at 40x its raw
    -- price has to be able to reach this list, and ranking it by the raw price
    -- is exactly how it never would.
    ORDER BY ${copyValueSql(valuation)} * ${rankFactor.sql} DESC
    LIMIT 6
  `;
  const topValuableRows = await db.all(topValuableQuery, [...statsParams, ...rankFactor.params]);
  // How far each moved in the last 30 days, in its own currency; null with no price recorded.
  const topHistory = await recordedPrices([...new Set(topValuableRows.map(row => row.card_id))], [now - 30 * DAY, now]);
  const movedBy = (row) => {
    const move = copyMove(row, topHistory, valuation);
    return move && roundMoney(move.amount, rowCurrency(row));
  };
  const topValuable = topValuableRows.map(row => ({
    ...row,
    moved: movedBy(row),
    market_price: resolveCardPrice({ ...row, market_value: null }),
    price_trend: copyValue(row, valuation)
  }));

  const setProgress = await setCompletionProgress(rows);

  // Sort set progress by completion percentage descending
  setProgress.sort((a, b) => b.percent - a.percent);

  const mintRate = totalCards > 0 ? parseFloat(((nearMintCount / totalCards) * 100).toFixed(1)) : 0.0;
  const vintageRatio = totalCards > 0 ? parseFloat(((vintageCount / totalCards) * 100).toFixed(1)) : 0.0;

  // Recently added cards (most useful "what did I just add" glance)
  const recentRows = await db.all(`
    SELECT c.id AS entry_id, c.location_id, (SELECT name FROM locations WHERE id = c.location_id) AS location_name,
           (SELECT type FROM locations WHERE id = c.location_id) AS location_type,
           c.quantity, c.condition, c.printing, c.language, MAX(c.added_at) AS added_at, c.is_trade, c.favorite, c.list_type,
           c.grader, c.grade, c.market_value, c.proxy,
           cc.id as card_id, cc.name, cc.printed_name, cc.rarity, cc.set_name, cc.set_id, cc.number, cc.image_url, cc.image_url_back,
           cc.game, cc.supertype, cc.subtypes, cc.types, cc.cmc, cc.color_identity,
           cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched, cc.price_currency
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    WHERE c.user_id = ? AND ${OWNED_SQL}${gameFilter}
    -- The newest copy of each card, so six alike do not fill the list.
    GROUP BY c.card_id, c.printing, c.language
    ORDER BY MAX(c.added_at) DESC, c.id DESC
    LIMIT 6
  `, statsParams);
  const recentAdditions = recentRows.map(row => ({ ...row, market_price: resolveCardPrice({ ...row, market_value: null }), price_trend: copyValue(row, valuation) }));

  // Purchase prices carry no currency: they are whatever the owner typed, in
  // the currency their display was set to. So a gain is only computed when the
  // value is reported in that same currency.
  const gainAbs = totalValue - totalSpent;
  const roi = unit === money.target ? {
    abs: roundMoney(gainAbs, unit),
    pct: totalSpent > 0 ? parseFloat(((gainAbs / totalSpent) * 100).toFixed(1)) : null
  } : { abs: null, pct: null };
  // The same over the copies with a price paid only, so what nobody wrote a price for does
  // not pass for a gain.
  const paid = {
    cards: paidCards,
    worth: unit === money.target ? roundMoney(paidWorth, unit) : null,
    gain: unit === money.target ? roundMoney(paidWorth - totalSpent, unit) : null,
  };
  const avgCardValue = !unit ? null : totalCards > 0 ? roundMoney(totalValue / totalCards, unit) : 0.0;

  // What the copies sold (and not taken back) fetched, against what they cost:
  // the gain already made, beside the one above still on paper (utils/sales).
  // Sale prices are typed like purchase prices, so the amounts follow roi's rule;
  // how many copies were sold is a count, and always reported.
  const sales = await realizedGains(req.user.id, asked);
  const inTarget = unit === money.target;
  const realized = {
    sold: sales.sold,
    proceeds: inTarget ? roundMoney(sales.proceeds, unit) : null,
    cost: inTarget ? roundMoney(sales.cost, unit) : null,
    gain: inTarget ? roundMoney(sales.gain, unit) : null,
    // Copies sold with no price paid: their whole sale price counts as gain.
    unknownCost: sales.unknownCost,
  };

  res.json({
    summary: {
      totalCards,
      uniqueCards,
      // Null when the collection mixes currencies and no rate is known to
      // convert them; valueByCurrency always has the subtotals as quoted.
      totalValue: unit ? roundMoney(totalValue, unit) : null,
      valueCurrency: unit,
      valueByCurrency: roundByCurrency(valueByCurrency),
      converted: money.converted,
      fxDate: money.fxDate,
      totalSpent: parseFloat(totalSpent.toFixed(2)),
      roi,
      paid,
      realized,
      setCount: Object.keys(setCounts).length,
      avgCardValue,
      unsortedCount,
      duplicateCopies: Math.max(totalCards - uniqueCards, 0),
      mintRate,
      vintageRatio,
      // For API key users; Home takes its change from the timeline
      // (/stats/history?detail=1) so it matches its chart.
      // change7d/change30d compare current vs. real Cardmarket avg7/avg30
      // over the same subset of cards that have that data — never
      // simulated. change1y/change5y have no real data source anywhere
      // (no API here provides pricing history beyond 30 days), so they're
      // marked unavailable instead of faked.
      change7d: value7dAgo > 0 ? {
        available: true,
        abs: roundMoney(valueNowFor7d - value7dAgo, unit),
        pct: parseFloat((((valueNowFor7d - value7dAgo) / value7dAgo) * 100).toFixed(1))
      } : { available: false, abs: null, pct: null },
      change30d: value30dAgo > 0 ? {
        available: true,
        abs: roundMoney(valueNowFor30d - value30dAgo, unit),
        pct: parseFloat((((valueNowFor30d - value30dAgo) / value30dAgo) * 100).toFixed(1))
      } : { available: false, abs: null, pct: null },
      change1y: { available: false, abs: null, pct: null },
      change5y: { available: false, abs: null, pct: null }
    },
    types: Object.keys(typeCounts).map(name => ({ name, value: typeCounts[name] })),
    rarities: Object.keys(rarityCounts).map(name => ({ name, value: rarityCounts[name] })),
    sets: Object.keys(setCounts).map(id => ({
      id,
      name: setCounts[id].name,
      count: setCounts[id].count,
      value: unit ? roundMoney(setCounts[id].value, unit) : null
    })).sort((a, b) => (b.value || 0) - (a.value || 0) || b.count - a.count).slice(0, 8),
    locations: Object.keys(locationCounts).map(name => ({ name, value: locationCounts[name] })),
    topValuable,
    recentAdditions,
    setProgress: setProgress.slice(0, 4)
  });
}));

// What Home's chart draws for each period (?detail=1): points that
// reach the whole way back, the last one now. [how many, days apart]. 'all' starts
// where the collection does.
const TIMELINE_POINTS = {
  '7d': [8, 1],
  '30d': [31, 1],
  '1y': [53, 365 / 52],
  '5y': [61, 1826 / 60],
};

// 7b. Get Collection Net Worth Timeline History
//
// A bare array of { date, value }, which API key holders may read, so it stays as
// it was. With ?detail=1 it is { points, change, recordedSince } for the
// Home (utils/valueHistory.js valueTimeline).
router.get('/stats/history', route('Failed to compute timeline history', async (req, res) => {
  const { period = '30d' } = req.query;
  const asked = games.asked(req.query);
  if (!asked) return res.status(400).json({ error: 'Invalid game' });

  // Every copy the user owns (not the wishlist), as /stats counts them.
  const query = `
    SELECT c.quantity, c.added_at, c.printing, c.market_value, c.condition, c.grader, c.proxy,
           cc.id as card_id, cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched,
           cc.price_currency
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    WHERE c.user_id = ? AND ${OWNED_SQL}${ofGames(asked)}
  `;
  const items = await db.all(query, [req.user.id, ...asked]);
  // Same unit as /stats reports for the same rows, so the chart and the total
  // above it agree. Each item's history is in its card's current currency (the
  // filter below), so one conversion per point covers it.
  const { unit, toUnit } = await reportingUnit(items, req.query.currency);
  const cardIds = [...new Set(items.map(item => item.card_id))];

  if (req.query.detail === '1') {
    const end = Date.now();
    const oldest = items.reduce((first, item) => Math.min(first, parseSqliteUtc(item.added_at).getTime()), end);
    const [points, days] = period === 'all' ? [61, Math.max(30, (end - oldest) / DAY) / 60] : TIMELINE_POINTS[period] || TIMELINE_POINTS['30d'];
    const times = Array.from({ length: points }, (_, i) => Math.round(end - (points - 1 - i) * days * 24 * 60 * 60 * 1000));
    const history = await recordedPrices(cardIds, times);
    return res.json(valueTimeline({ items, history, times, valuation: valuationOf(req.user), toUnit, unit }));
  }

  const now = Date.now();
  let step = 0;
  let count = 0;
  let formatLabel = (d) => d.toLocaleDateString();

  if (period === '7d') {
    count = 7;
    step = 24 * 60 * 60 * 1000;
    formatLabel = (d) => d.toLocaleDateString(undefined, { weekday: 'short' });
  } else if (period === '30d') {
    count = 30;
    step = 24 * 60 * 60 * 1000;
    formatLabel = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } else if (period === '1y') {
    count = 12;
    step = 30 * 24 * 60 * 60 * 1000;
    formatLabel = (d) => d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
  } else if (period === '5y') {
    count = 20;
    step = 91 * 24 * 60 * 60 * 1000;
    formatLabel = (d) => d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  } else {
    count = 30;
    step = 24 * 60 * 60 * 1000;
    formatLabel = (d) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  const times = Array.from({ length: count }, (_, i) => now - (count - 1 - i) * step);
  const history = await recordedPrices(cardIds, times);

  // Real price for a copy at times[i]: the card's recorded price then
  // (utils/valueHistory.js); with no history at all, its current real price.
  // Every value used here was actually recorded or is the actual current
  // price — never a fabricated curve.
  const valuation = valuationOf(req.user);
  const realPriceAt = (item, i) => {
    if (Number(item.proxy)) return 0;
    // price_history tracks the PRINTING, so for a copy with its own value (a
    // slab) it is the wrong series entirely — a PSA 10 does not follow the raw
    // card down. There is no per-copy history to draw instead, so it holds flat
    // at the value on record rather than reporting the raw card's movement.
    if (item.market_value > 0) return item.market_value;
    const recorded = history.get(item.card_id);
    if (!recorded) return copyValue(item, valuation);
    // The card's price then, at the share its condition is worth, as today's
    // total values it: otherwise the line would jump at the latest point.
    const share = valuation.byCondition && (!item.grader || item.grader === 'Raw')
      ? conditionFactor(item.condition || 'Near Mint', valuation.factors) : 1;
    return recorded.prices[i] * share;
  };

  const added = items.map(item => parseSqliteUtc(item.added_at).getTime());
  const historyData = times.map((targetTime, i) => {
    let totalValue = 0;
    items.forEach((item, n) => {
      if (added[n] <= targetTime) {
        totalValue += toUnit(item.quantity * realPriceAt(item, i), rowCurrency(item)) || 0;
      }
    });

    return {
      date: formatLabel(new Date(targetTime)),
      // Null for a mixed collection with no rates: no single line is honest.
      value: unit ? roundMoney(totalValue, unit) : null
    };
  });

  res.json(historyData);
}));

// 7c. Net worth, on its own, for scripts and dashboards (issue #33).
//
// /stats already contains these numbers, but it also runs the type/rarity/set
// aggregation, a per-set progress query and two top-N queries to get there —
// which is the wrong thing to hand a finance tracker polling every five minutes.
// This is one pass over the collection and nothing else.
//
// Pair it with an API key (Settings -> API access): that credential is read-only
// and does not expire, so an external tracker keeps working without a login.
router.get('/stats/networth', route('Failed to compute net worth', async (req, res) => {
  const asked = games.asked(req.query);
  if (!asked) return res.status(400).json({ error: 'Invalid game' });

  const rows = await db.all(`
    SELECT c.quantity, c.purchase_price, c.printing, c.market_value, c.condition, c.grader, c.proxy, cc.game, cc.price_currency,
           cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    WHERE c.user_id = ? AND ${OWNED_SQL}${ofGames(asked)}
  `, [req.user.id, ...asked]);

  const money = await reportingUnit(rows, req.query.currency);
  const { unit, toUnit } = money;
  const valuation = valuationOf(req.user);
  let totalCards = 0, totalValue = 0, totalSpent = 0;
  const byGame = {};
  const valueByCurrency = {};
  for (const row of rows) {
    const qty = row.quantity || 1;
    const quoted = qty * copyValue(row, valuation);
    const cur = rowCurrency(row);
    const value = toUnit(quoted, cur) || 0;
    totalCards += qty;
    totalValue += value;
    totalSpent += qty * (row.purchase_price || 0);
    if (quoted > 0) valueByCurrency[cur] = (valueByCurrency[cur] || 0) + quoted;
    const g = row.game || 'unknown';
    if (!byGame[g]) byGame[g] = { cards: 0, value: 0 };
    byGame[g].cards += qty;
    byGame[g].value += value;
  }

  const round = (n) => parseFloat(n.toFixed(2));
  const gain = unit === money.target ? totalValue - totalSpent : null;
  // The realized side, under the same rule as `gain`: what the copies sold and not
  // taken back fetched (proceeds), less what they cost (utils/sales).
  const sales = await realizedGains(req.user.id, asked);
  res.json({
    // In `currency`: ?currency= (default USD) when the ECB rates cover every
    // currency present, else the one currency the collection is quoted in, else
    // null with only valueByCurrency to go on. It used to sum USD and EUR as
    // they stood.
    totalValue: unit ? roundMoney(totalValue, unit) : null,
    currency: unit,
    valueByCurrency: roundByCurrency(valueByCurrency),
    converted: money.converted,
    fxDate: money.fxDate,
    totalSpent: round(totalSpent),
    // The unrealized gain, which is the number a finance tracker actually wants
    // next to the total: value minus what it cost. Null percentage rather than
    // zero when nothing has a purchase price, because "0% return" is a claim.
    // Purchase prices have no currency of their own, so a gain is only offered
    // when the value is in the currency that was asked for.
    gain: gain == null ? null : round(gain),
    gainPct: gain != null && totalSpent > 0 ? parseFloat(((gain / totalSpent) * 100).toFixed(1)) : null,
    realizedGain: gain == null ? null : round(sales.gain),
    proceeds: gain == null ? null : round(sales.proceeds),
    soldCount: sales.sold,
    totalCards,
    uniqueEntries: rows.length,
    byGame: Object.fromEntries(Object.entries(byGame).map(([g, v]) => [g, { cards: v.cards, value: unit ? roundMoney(v.value, unit) : null }])),
    // Every currency the prices were quoted in, before conversion.
    currencies: [...money.currencies].sort(),
    asOf: new Date().toISOString(),
  });
}));

// 7d. The games beside each other, for Home while the app is in All games: how
// many cards the collection has of each, what they are worth, how far prices moved that
// in the last 30 days (null with no price recorded yet) and how many copies have no
// place in storage. Most valuable first. Only games there are cards of.
router.get('/stats/games', route('Failed to compare the games', async (req, res) => {
  const asked = games.asked(req.query);
  if (!asked) return res.status(400).json({ error: 'Invalid game' });

  const rows = await db.all(`
    SELECT c.quantity, c.added_at, c.printing, c.market_value, c.condition, c.grader, c.proxy, c.location_id,
           cc.id as card_id, cc.game, cc.price_currency,
           cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    WHERE c.user_id = ? AND ${OWNED_SQL}${ofGames(asked)}
  `, [req.user.id, ...asked]);

  // One currency for all of them, or the values could not stand beside each other.
  const { unit, toUnit, converted, fxDate } = await reportingUnit(rows, req.query.currency);
  const valuation = valuationOf(req.user);
  const now = Date.now();
  const times = [now - 30 * 24 * 60 * 60 * 1000, now];
  const history = await recordedPrices([...new Set(rows.map(row => row.card_id))], times);

  const byGame = new Map();
  for (const row of rows) {
    const game = row.game || games.LEGACY_GAME;
    if (!byGame.has(game)) byGame.set(game, []);
    byGame.get(game).push(row);
  }
  const compared = [...byGame].map(([game, items]) => {
    const { points, change, recordedSince } = valueTimeline({ items, history, times, valuation, toUnit, unit });
    const copies = (list) => list.reduce((n, item) => n + (item.quantity || 1), 0);
    return {
      game,
      cards: copies(items),
      value: points[1].value,
      change: recordedSince && change ? change.price : null,
      unsorted: copies(items.filter(item => item.location_id == null)),
    };
  });
  compared.sort((a, b) => (b.value || 0) - (a.value || 0) || b.cards - a.cards);
  res.json({ games: compared, currency: unit, converted, fxDate });
}));

// 7e. What Home says there is to do: the copies with no place in storage and since when,
// the offers that wait for an answer with who made the newest and for what, and the cards
// whose price moved by a fifth or more this week. Under one unit of the currency a move
// is not news, whatever share of the price it is. With no rates to bring them into one
// currency, each is told in its own.
const MOVED_SHARE = 0.2;
const MOVED_LEAST = 1;
const MOVED_SHOWN = 50;
router.get('/stats/todo', route('Failed to look up what there is to do', async (req, res) => {
  const asked = games.asked(req.query);
  if (!asked) return res.status(400).json({ error: 'Invalid game' });
  const me = req.user.id;

  const rows = await db.all(`
    SELECT c.id AS entry_id, c.quantity, c.added_at, c.printing, c.market_value, c.condition, c.grader, c.proxy, c.location_id, c.language,
           cc.id AS card_id, cc.game, cc.name, cc.printed_name, cc.set_name, cc.number, cc.image_url, cc.price_currency,
           cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.price_1st_edition, cc.price_etched
    FROM collection c
    JOIN card_cache cc ON c.card_id = cc.id
    WHERE c.user_id = ? AND ${OWNED_SQL}${ofGames(asked)}
  `, [me, ...asked]);

  const loose = rows.filter(row => row.location_id == null);
  const since = loose.reduce((first, row) => (!first || row.added_at < first ? row.added_at : first), null);

  const { unit, toUnit } = await reportingUnit(rows, req.query.currency);
  const valuation = valuationOf(req.user);
  const now = Date.now();
  const history = await recordedPrices([...new Set(rows.map(row => row.card_id))], [now - 7 * DAY, now]);
  const moved = new Map();
  for (const row of rows) {
    const move = copyMove(row, history, valuation);
    if (!move || Math.abs(move.share) < MOVED_SHARE) continue;
    const currency = unit || rowCurrency(row);
    const inIt = (n) => roundMoney(unit ? toUnit(n, rowCurrency(row)) || 0 : n, currency);
    const amount = inIt(move.amount);
    if (Math.abs(amount) < MOVED_LEAST) continue;
    const key = `${row.card_id}|${row.printing}`;
    const { entry_id, card_id, game, name, printed_name, set_name, number, image_url, printing, language } = row;
    const card = moved.get(key) || {
      entry_ids: [], card_id, game, name, printed_name, set_name, number, image_url, printing, language,
      worth: inIt(copyValue(row, valuation)),
      moved: amount,
      currency,
      percent: Math.round(move.share * 100),
    };
    card.entry_ids.push(entry_id);
    moved.set(key, card);
  }
  const movers = [...moved.values()].sort((a, b) => Math.abs(b.moved) - Math.abs(a.moved));

  const { offers } = await db.get(`SELECT ${OFFERS_SQL} AS offers`, [me, me]);
  const newest = offers ? await db.get(
    `SELECT id, proposer_id, proposer_name, transfer_type FROM user_transfers WHERE recipient_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`, [me]
  ) : null;
  let latest = null;
  if (newest) {
    const items = await db.all('SELECT from_user_id, item_snapshot FROM user_transfer_items WHERE transfer_id = ? ORDER BY id', [newest.id]);
    const names = (theirs) => [...new Set(items.filter(item => (item.from_user_id === me) !== theirs).map(item => JSON.parse(item.item_snapshot).name))].filter(Boolean);
    latest = { from: newest.proposer_name, type: newest.transfer_type, gives: names(true), wants: names(false) };
  }

  res.json({
    unsorted: { count: loose.reduce((n, row) => n + (row.quantity || 1), 0), since: since && parseSqliteUtc(since).toISOString() },
    offers: { count: offers, latest },
    movers: { count: movers.length, cards: movers.slice(0, MOVED_SHOWN) },
  });
}));

// 7f. What the account menu says beside Trades and Notes: how many offers and recorded
// trades they were sent wait for an answer, and how many notes they keep.
router.get('/stats/waiting', route('Failed to count what waits', async (req, res) => {
  const me = req.user.id;
  res.json(await db.get(`
    SELECT
      ${OFFERS_SQL} AS offers,
      (SELECT COUNT(*) FROM notes WHERE user_id = ?) AS notes
  `, [me, me, me]));
}));

// Two windows, because two is all anyone can actually fill:
//   30d — Cardmarket publishes real rolling averages (avg30/avg7/avg1) that give
//         a genuine month of trend for free, per request, with no storage.
//   all — everything Bindarr has recorded itself.
// 1y/5y are gone. No card API sells back-history: Scryfall returns only current
// prices (usd/eur/tix, no historical field at all), so a 5-year MTG chart could
// never be anything but the same line as the 30-day one.
const PRICE_HISTORY_RANGES = { '30d': 30 };

// Cardmarket's rolling averages, as real dated points. avg30 is the mean of the
// last 30 days, so it is plotted at the middle of that span, not its start —
// plotting a 30-day MEAN at "30 days ago" would misread as the price on that
// day. Same for avg7. avg1 is yesterday's average.
//
// Only when the averages are in the line's own currency. They are Cardmarket's
// (avgCurrency), while price_trend is in the row's currency — for most English
// Pokémon cards TCGplayer's USD — and the chart drew €13 of average and $20 of
// quote as one line, a fake swing between two marketplaces. Without a match the
// line is just the recorded points and the current price.
function marketAnchors(card, now) {
  const pts = [];
  if (!card) return pts;
  const sameUnit = avgCurrency(card) === rowCurrency(card);
  if (sameUnit && card.price_avg30 > 0) pts.push({ price: card.price_avg30, time: now - 15 * 86400000, source: 'market' });
  if (sameUnit && card.price_avg7 > 0) pts.push({ price: card.price_avg7, time: now - 3.5 * 86400000, source: 'market' });
  if (sameUnit && card.price_avg1 > 0) pts.push({ price: card.price_avg1, time: now - 86400000, source: 'market' });
  if (card.price_trend > 0) pts.push({ price: card.price_trend, time: now, source: 'current' });
  return pts;
}

// Get Card Price History
router.get('/cards/:id/price-history', route('Failed to retrieve price history', async (req, res) => {
  const { id } = req.params;
  const rangeKey = String(req.query.range || '30d').toLowerCase();
  const days = PRICE_HISTORY_RANGES[rangeKey]; // undefined => 'all'
  // Points in the card's current currency only — see the same filter in the
  // timeline above. A card with no card_cache row keeps every point.
  const sameCurrency = `(currency IS NULL OR currency = COALESCE(
    (SELECT price_currency FROM card_cache WHERE id = price_history.card_id), currency))`;
  const recorded = days
    ? await db.all(`
        SELECT price, recorded_at
        FROM price_history
        WHERE card_id = ? AND recorded_at >= datetime('now', ?) AND ${sameCurrency}
        ORDER BY recorded_at ASC
      `, [id, `-${days} days`])
    : await db.all(`
        SELECT price, recorded_at
        FROM price_history
        WHERE card_id = ? AND ${sameCurrency}
        ORDER BY recorded_at ASC
      `, [id]);

  const now = Date.now();
  const points = recorded.map(h => ({
    price: h.price,
    time: parseSqliteUtc(h.recorded_at).getTime(),
    source: 'recorded'
  }));
  const recordedCount = points.length;

  // Market averages only describe the last 30 days, so they belong on the
  // 30-day window; on 'all' they would crowd the left edge of a longer line.
  const anchors = rangeKey === '30d'
    ? marketAnchors(await db.get(
      `SELECT price_trend, price_avg1, price_avg7, price_avg30, price_currency, price_source FROM card_cache WHERE id = ?`, [id]
    ), now)
    : [];
  const marketCount = anchors.filter(a => a.source === 'market').length;
  points.push(...anchors);

  points.sort((a, b) => a.time - b.time);

  // Collapse flat runs. The sweep used to write a row on every boot whether or
  // not the price moved, so cards carry hundreds of identical snapshots. Only
  // the ENDS of a flat stretch carry information — the interior points draw
  // the same horizontal line. Keeping both ends preserves its true duration.
  const data = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[i - 1];
    const next = points[i + 1];
    if (prev && next && prev.price === points[i].price && next.price === points[i].price) continue;
    data.push(points[i]);
  }

  const times = points.map(p => p.time);
  const spanDays = times.length >= 2
    ? Math.round((Math.max(...times) - Math.min(...times)) / 86400000)
    : 0;

  res.json({
    data: data.map(p => ({ price: p.price, recorded_at: new Date(p.time).toISOString(), source: p.source })),
    // What the line is actually made of, so the UI can say so rather than
    // implying Bindarr knows more than it does.
    marketCount,
    recordedCount,
    insufficientHistory: data.length < 2,
    spanDays,
    windowDays: days ?? null
  });
}));

module.exports = router;
