// What the cards' own rows say about the owner's dealings: which trade, gift, purchase or
// sale one came by, and with whom. Trades are not for somebody helping with the collection
// (members/access.js), so neither is this.
'use strict';

const db = require('../db');

function hideDealings(req, rows) {
  if (!req.sharedWith) return rows;
  for (const row of rows) {
    for (const key of Object.keys(row)) if (key.startsWith('acquired_')) row[key] = null;
  }
  return rows;
}

// The batches in the trash that left in a sale or a trade: putting one back takes the deal
// back too, which is the owner's to do.
async function dealtBatches(userId) {
  const rows = await db.all(
    `SELECT DISTINCT t.batch_id FROM collection_trash t
      WHERE t.user_id = ? AND (SELECT e.event FROM collection_events e
        WHERE e.user_id = t.user_id AND e.entry_id = t.entry_id AND e.event != 'undone' ORDER BY e.id DESC LIMIT 1) IN ('sold', 'traded')`, [userId]
  );
  return new Set(rows.map(row => row.batch_id));
}

const DEALS = new Set(['sold', 'traded', 'received']);
const withoutDeals = (req, events) => (req.sharedWith ? events.filter(e => !DEALS.has(e.event)) : events);

module.exports = { hideDealings, dealtBatches, withoutDeals };
