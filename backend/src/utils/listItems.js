// The items of card lists as the rest of the app needs them: with their card, and how
// many of each the user has and lacks. For the list routes (routes/lists.js) and the
// price alerts (notify.js); which copies count is utils/listOwnership.
const db = require('../db');
const { parseCardRow } = require('./priceHelpers');
const { evaluateItems } = require('./listOwnership');

// Whether card_cache has oracle_id yet (the deck-formats slice adds it). Asked
// once; selected only when present so the any-printing matcher can use it.
let oracleColumn = null;
async function hasOracleId() {
  if (oracleColumn === null) {
    const cols = await db.all(`PRAGMA table_info(card_cache)`);
    oracleColumn = cols.some(c => c.name === 'oracle_id');
  }
  return oracleColumn;
}

// The user's owned copies that could count toward `items`, grouped per
// (card, condition, language). A pre-filter only — exact ids plus names of the
// any-printing wants — and listOwnership.evaluateItems makes the decision.
async function ownedRows(userId, items) {
  if (items.length === 0) return [];
  const ids = [...new Set(items.map(i => i.card_id))];
  const names = [...new Set(items.filter(i => i.any_printing && i.card)
    .flatMap(i => [i.card.name, i.card.printed_name]).filter(Boolean).map(n => String(n).trim().toLowerCase()))];
  const oracle = (await hasOracleId()) ? ', cc.oracle_id' : '';
  return db.all(
    `SELECT c.card_id, c.condition, c.language, SUM(c.quantity) AS qty,
            cc.name, cc.printed_name, cc.game${oracle}
       FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.list_type = 'collection'
        AND (c.card_id IN (SELECT value FROM json_each(?))
             OR lower(trim(cc.name)) IN (SELECT value FROM json_each(?))
             OR lower(trim(cc.printed_name)) IN (SELECT value FROM json_each(?)))
      GROUP BY c.card_id, c.condition, c.language`,
    [userId, JSON.stringify(ids), JSON.stringify(names), JSON.stringify(names)]
  );
}

// Items of the given lists with their card rows attached and owned/missing worked
// out. `itemId` narrows it to that one item, `limited` to those with a most they'd pay.
async function evaluatedItems(userId, listIds, { itemId = null, limited = false } = {}) {
  if (listIds.length === 0) return [];
  const oracle = (await hasOracleId()) ? ', cc.oracle_id' : '';
  const rows = await db.all(
    `SELECT i.*, cc.name, cc.printed_name, cc.supertype, cc.subtypes, cc.types, cc.rarity,
            cc.set_id, cc.set_name, cc.number, cc.image_url, cc.price_trend, cc.price_currency,
            cc.game AS card_game, cc.language AS card_language, cc.tcgplayer_product_id, cc.tcgplayer_url, cc.cardmarket_url${oracle}
       FROM card_list_items i JOIN card_cache cc ON cc.id = i.card_id
      WHERE i.list_id IN (SELECT value FROM json_each(?)) ${itemId == null ? '' : 'AND i.id = ?'} ${limited ? 'AND i.price_max IS NOT NULL' : ''}
      ORDER BY cc.name COLLATE NOCASE, i.id`,
    itemId == null ? [JSON.stringify(listIds)] : [JSON.stringify(listIds), itemId]
  );
  const items = rows.map(r => ({
    id: r.id, list_id: r.list_id, card_id: r.card_id, quantity_wanted: r.quantity_wanted,
    any_printing: r.any_printing, condition_min: r.condition_min, language: r.language,
    notes: r.notes, added_at: r.added_at, price_max: r.price_max, price_max_currency: r.price_max_currency,
    card: parseCardRow({
      id: r.card_id, name: r.name, printed_name: r.printed_name, supertype: r.supertype,
      subtypes: r.subtypes, types: r.types, rarity: r.rarity, set_id: r.set_id, set_name: r.set_name,
      number: r.number, image_url: r.image_url, price_trend: r.price_trend, price_currency: r.price_currency,
      game: r.card_game, language: r.card_language, tcgplayer_product_id: r.tcgplayer_product_id, tcgplayer_url: r.tcgplayer_url, cardmarket_url: r.cardmarket_url,
      ...(oracle ? { oracle_id: r.oracle_id } : {}),
      color_identity: null,
    }),
  }));
  return evaluateItems(items, await ownedRows(userId, items));
}

module.exports = { evaluatedItems };
