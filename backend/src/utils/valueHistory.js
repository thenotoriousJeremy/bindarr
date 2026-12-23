// What each card's recorded price was at a handful of moments, for the value
// chart (GET /api/stats/history).
//
// price_history grows with every price change for as long as Bindarr runs, and
// the chart needs a few dozen moments of it. Reading all of it to draw a week
// took seconds on a large collection, so each moment is one seek on the table's
// (card_id, recorded_at) key instead: the last price at or before it.
const db = require('../db');
const { copyValue, parseSqliteUtc } = require('./priceHelpers');
const { roundMoney } = require('./fx');

// Cards per statement: few enough to bind, and between statements other requests
// get the database.
const CHUNK = 500;

// recorded_at is UTC text, "YYYY-MM-DD HH:MM:SS" with or without milliseconds,
// so a time written the same way compares correctly as text.
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 23);

// Only points in the card's current currency. After a currency switch (the
// admin's MTG price source, #93) the old points are a different unit, and mixing
// them in would draw the switch as a price move.
const SAME_CURRENCY = `(h.currency IS NULL OR h.currency = COALESCE(cc.price_currency, 'USD'))`;

// Map of card id -> { prices, since } for the cards with any recorded price.
// `prices[i]` is the price at `times[i]` (milliseconds, ascending): the latest
// recorded at or before it, or, when recording started later, the earliest one
// carried back rather than guessed. `since` is when that earliest one was
// recorded.
async function recordedPrices(cardIds, times) {
  const found = new Map();
  if (!times.length) return found;
  const at = times.map((_, i) => `? AS t${i}`).join(', ');
  const prices = times.map((_, i) => `
    (SELECT h.price FROM price_history h
      WHERE h.card_id = cc.id AND h.recorded_at <= at.t${i} AND ${SAME_CURRENCY}
      ORDER BY h.recorded_at DESC LIMIT 1) AS p${i}`).join(',');
  const first = (column) => `
    (SELECT h.${column} FROM price_history h
      WHERE h.card_id = cc.id AND ${SAME_CURRENCY}
      ORDER BY h.recorded_at LIMIT 1)`;
  const moments = times.map(sqlTime);

  for (let i = 0; i < cardIds.length; i += CHUNK) {
    const part = cardIds.slice(i, i + CHUNK);
    const rows = await db.all(
      `WITH at AS (SELECT ${at})
       SELECT cc.id, ${first('price')} AS first_price, ${first('recorded_at')} AS first_at, ${prices}
         FROM card_cache cc CROSS JOIN at
        WHERE cc.id IN (${part.map(() => '?').join(',')})`,
      [...moments, ...part]
    );
    for (const row of rows) {
      if (row.first_price == null) continue;
      found.set(row.id, { prices: times.map((_, k) => row[`p${k}`] ?? row.first_price), since: row.first_at });
    }
  }
  return found;
}

// Home's timeline: the points of the chart and the change over it, from
// the same figures so the two cannot disagree.
//
// A copy is worth, at times[i], its value today times how its card's recorded
// price then compares with its recorded price now. That is an estimate: history
// holds one price per card, its base price, while a copy is valued by its own
// printing, so a foil is taken to have moved in proportion to its card. It is an
// honest one (every movement drawn was recorded, and nothing is invented for a
// card without history), and it makes the last point equal Net Worth exactly.
// A proxy stays at nothing, a copy with its own value (a slab) and a card with no
// history hold flat.
//
// `items` are the owned copies with their card's prices, `history` is
// recordedPrices() over `times`, `toUnit` converts an amount from a currency
// into `unit` (null when the collection cannot be given one total).
function valueTimeline({ items, history, times, valuation, toUnit, unit }) {
  const last = times.length - 1;
  const values = times.map(() => 0);
  let addedValue = 0;
  let addedCopies = 0;
  let since = null;

  for (const item of items) {
    const qty = item.quantity || 1;
    const today = qty * copyValue(item, valuation);
    const recorded = !Number(item.proxy) && !(item.market_value > 0) ? history.get(item.card_id) : null;
    if (recorded && (!since || recorded.since < since)) since = recorded.since;

    // The first point that counts this copy. The last one counts every copy, as
    // Net Worth does.
    const addedAt = parseSqliteUtc(item.added_at).getTime();
    let from = times.findIndex(time => addedAt <= time);
    if (from < 0) from = last;

    const now = recorded ? recorded.prices[last] : 0;
    for (let i = from; i <= last; i++) {
      const value = toUnit(now > 0 ? today * (recorded.prices[i] / now) : today, item.price_currency || 'USD') || 0;
      values[i] += value;
      if (i === from && from > 0) addedValue += value;
    }
    if (from > 0) addedCopies += qty;
  }

  const points = times.map((time, i) => ({
    at: new Date(time).toISOString(),
    value: unit ? roundMoney(values[i], unit) : null,
  }));
  let change = null;
  if (unit) {
    // From the rounded figures, so price + added is exactly what the line rose.
    const added = roundMoney(addedValue, unit);
    const price = roundMoney(points[last].value - points[0].value - added, unit);
    // Against what the price had to move: what was there first and what joined.
    const base = points[0].value + added;
    change = { price, percent: base > 0 ? Math.round((price / base) * 1000) / 10 : null, added, addedCopies };
  }
  return { points, change, recordedSince: since && parseSqliteUtc(since).toISOString() };
}

// How far the price of one copy moved between the first and the last of the moments
// `history` was read at, in its card's currency, and that against what it was worth
// then. Null where nothing says: no price recorded, a proxy, a copy with its own value.
function copyMove(item, history, valuation) {
  const recorded = !Number(item.proxy) && !(item.market_value > 0) ? history.get(item.card_id) : null;
  if (!recorded) return null;
  const then = recorded.prices[0];
  const now = recorded.prices[recorded.prices.length - 1];
  if (!(then > 0 && now > 0)) return null;
  return { amount: copyValue(item, valuation) * (1 - then / now), share: (now - then) / then };
}

module.exports = { recordedPrices, valueTimeline, copyMove };
