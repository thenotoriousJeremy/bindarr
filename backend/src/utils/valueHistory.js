// What each card's recorded price was at a handful of moments, for the value
// chart (GET /api/stats/history).
//
// price_history grows with every price change for as long as Bindarr runs, and
// the chart needs a few dozen moments of it. Reading all of it to draw a week
// took seconds on a large collection, so each moment is one seek on the table's
// (card_id, recorded_at) key instead: the last price at or before it.
const db = require('../db');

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

module.exports = { recordedPrices };
