// Sales recorded as outside deals (routes/externalTransfers.js, transaction_type
// 'sale'): what a sale fetched against what the copies sold had cost.
//
// Each copy sold is one line of its deal (external_transaction_items, direction
// 'given') carrying sale_price, what it fetched, and purchase_cost, what it had cost
// when it left. A copy with no price paid counts its whole sale price as gain, and
// is counted apart (unknown cost) so a screen can say so rather than present a cost
// of nothing as if it were known.
//
// A sold card leaves through the trash (utils/collectionTrash), and the line keeps
// its link to the copy only while the copy exists: the delete sets it to NULL, and
// Undo, or a restore from the trash, brings the copy back under its own id and the
// link with it (restoreLinks). A line whose copy is back in its owner's collection
// is a sale taken back, so neither the deal's takings nor the realized gain count it.
//
// Purchase and sale prices are what the owner typed, in their display currency; no
// currency is stored with either (routes/stats.js decides when to report them).
//
// The phone runs the deals and the stats too: db and plain JavaScript only.
'use strict';

const db = require('../db');

// Whole cents, so a sum of prices is exact before it is turned back into money.
const cents = (amount) => Math.round(Number(amount || 0) * 100);
const money = (c) => c / 100;

// True for a given line whose card is back in its owner's collection. `line` is the
// line's alias; `owner` is SQL for the owner's id (a column or a placeholder).
const backInCollectionSql = (line, owner) => `(${line}.direction = 'given' AND ${line}.item_type = 'card'
    AND ${line}.source_collection_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM collection back
                 WHERE back.id = ${line}.source_collection_id AND back.user_id = ${owner}))`;

// Everything one member has sold and not taken back: { sold, proceeds, cost, gain,
// unknownCost }. `games` narrows it to copies of those games, by what each line
// recorded about its copy, `since` (SQLite's UTC form) to sales from then on. Amounts are
// rounded to the cent.
async function realizedGains(userId, games = [], { since = null } = {}) {
  const row = await db.get(
    `SELECT COALESCE(SUM(i.quantity), 0) AS sold,
            COALESCE(SUM(i.sale_price * i.quantity), 0) AS proceeds,
            COALESCE(SUM(i.purchase_cost * i.quantity), 0) AS cost,
            COALESCE(SUM(CASE WHEN i.purchase_cost IS NULL THEN i.quantity ELSE 0 END), 0) AS unknown_cost
       FROM external_transaction_items i
       JOIN external_transactions t ON t.id = i.transaction_id
      WHERE t.user_id = ? AND t.transaction_type = 'sale' AND i.direction = 'given'
        AND NOT ${backInCollectionSql('i', 't.user_id')}
        ${games.length ? `AND json_extract(i.item_snapshot, '$.game') IN (${games.map(() => '?').join(', ')})` : ''}
        ${since ? 'AND t.completed_at >= ?' : ''}`,
    [userId, ...games, ...(since ? [since] : [])]
  );
  const proceeds = cents(row.proceeds);
  const cost = cents(row.cost);
  return {
    sold: Number(row.sold) || 0,
    proceeds: money(proceeds),
    cost: money(cost),
    gain: money(proceeds - cost),
    unknownCost: Number(row.unknown_cost) || 0,
  };
}

// One sale's takings, from its lines as the deal history hands them out (each
// given line with `returned` set when its copy is back): { sold, proceeds, cost,
// gain, unknown_cost, returned }, counted in copies.
function saleSummary(items) {
  let sold = 0;
  let proceeds = 0;
  let cost = 0;
  let unknownCost = 0;
  let returned = 0;
  for (const item of items || []) {
    if (item.direction !== 'given') continue;
    const copies = Number(item.quantity) || 1;
    if (item.returned) {
      returned += copies;
      continue;
    }
    sold += copies;
    proceeds += cents(item.sale_price) * copies;
    if (item.purchase_cost == null) unknownCost += copies;
    else cost += cents(item.purchase_cost) * copies;
  }
  return {
    sold,
    proceeds: money(proceeds),
    cost: money(cost),
    gain: money(proceeds - cost),
    unknown_cost: unknownCost,
    returned,
  };
}

module.exports = { realizedGains, saleSummary, backInCollectionSql, cents, money };
