const db = require('../db');
const { boxShares } = require('./splitPrice');
const { backInCollectionSql } = require('./sales');
const { productCardCount, templateCardCount } = require('./sealedContents');
const { getOwnedUnit } = require('./sealedOwnership');
const { convert, pickUnit } = require('./fx');
const { resolveCardPrice } = require('./priceHelpers');
const fxRates = require('../fxRates');

// What the unit's copies that were sold or traded away took with them: how many,
// and their price paid. A sale's copy that was taken back is in the collection
// again, so it counts there and not here. A deleted copy is no sale: its share
// goes back to the others.
async function goneCopies(unitId, userId) {
  return db.get(
    `SELECT COALESCE(SUM(quantity), 0) AS count, COALESCE(SUM(quantity * purchase_cost), 0) AS cost FROM (
       SELECT quantity, purchase_cost FROM external_transaction_items i
         JOIN external_transactions t ON t.id = i.transaction_id
        WHERE t.user_id = ? AND i.direction = 'given' AND i.item_type = 'card'
          AND i.source_sealed_unit_id = ? AND NOT ${backInCollectionSql('i', 't.user_id')}
       UNION ALL
       SELECT i.quantity, i.purchase_cost FROM user_transfer_items i
         JOIN user_transfers t ON t.id = i.transfer_id
        WHERE i.from_user_id = ? AND t.status = 'accepted' AND i.item_type = 'card' AND i.source_sealed_unit_id = ?
     )`,
    [userId, unitId, userId, unitId]
  );
}

// Share `total`, what the unit cost, over what came out of it. Run again whenever
// more is linked, so the shares always follow the cards there are now. `method`
// is 'weighted' (by market value) or 'equal', the unit's last one if not given.
// A price paid typed by hand stays, and the others share what is left, unless
// `overwrite` says the owner asked for this split themselves.
async function allocateSealedUnitCost(unitId, userId, total, { method, overwrite = false } = {}) {
  const source = await getOwnedUnit(userId, unitId);
  if (!source) return { linkedRows: [], cardCount: 0, componentCount: 0 };

  const linkedRows = await db.all(
    `SELECT c.id, c.quantity, c.printing, c.market_value, c.proxy, c.purchase_price, c.box_share,
            cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil,
            cc.price_1st_edition, cc.price_etched,
            COALESCE(cc.price_currency, 'USD') AS currency FROM collection c
       LEFT JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.sealed_unit_id = ? AND c.user_id = ?`,
    [unitId, userId]
  );
  const childPurchases = await db.all(
    `SELECT p.id, p.product_id, p.product_name, p.expected_cards, p.game, COUNT(u.id) AS unit_count
       FROM sealed_purchases p
       JOIN sealed_units u ON u.purchase_id = p.id
      WHERE p.source_unit_id = ? AND p.user_id = ?
      GROUP BY p.id`,
    [unitId, userId]
  );
  for (const purchase of childPurchases) {
    purchase.cardCount = await productCardCount(userId, purchase.product_id, purchase.product_name, purchase.expected_cards, 0, new Set(), purchase.game);
  }
  const childCardCount = childPurchases.reduce((sum, purchase) =>
    sum + purchase.cardCount * Number(purchase.unit_count), 0);
  const copiesOf = (row) => Math.max(1, Number(row.quantity) || 1);
  const cardCount = linkedRows.reduce((sum, row) => sum + copiesOf(row), 0);
  const gone = await goneCopies(unitId, userId);
  const componentCount = cardCount + gone.count + childCardCount;
  if (componentCount === 0) return { linkedRows, cardCount, componentCount };

  let templateId = source.template_id;
  if (!templateId) {
    const template = source.product_id
      ? await db.get(
        `SELECT id FROM sealed_templates WHERE product_id = ? AND game = ?`,
        [source.product_id, source.game]
      )
      : await db.get(
        `SELECT id FROM sealed_templates WHERE product_id IS NULL AND product_name = ? COLLATE NOCASE AND game = ?`,
        [source.product_name, source.game]
      );
    templateId = template?.id;
  }
  const template = templateId
    ? await db.get(`SELECT expected_cards FROM sealed_templates WHERE id = ?`, [templateId])
    : null;
  let boxCardCount = template
    ? await templateCardCount(userId, templateId)
    : 0;
  if (template?.expected_cards == null && boxCardCount === 0) {
    boxCardCount = Math.max(0, Number(source.expected_cards) || 0);
  }
  // When the box has no known total, preserve the previous behavior by treating
  // its linked contents as the full allocation basis. Never allocate more than
  // the box price if the recorded contents exceed the stated total.
  const allocationCardCount = Math.max(boxCardCount, componentCount);
  const totalPrice = Math.round(Number(total) * 100) / 100;
  const cardTotal = childCardCount || boxCardCount
    ? Math.round(totalPrice * (cardCount + gone.count) / allocationCardCount * 100) / 100
    : totalPrice;
  // A cent or less apart is the split's own figure, rounded by an edit form.
  const typed = (row) => !overwrite && row.box_share != null
    && (row.purchase_price == null || Math.abs(row.purchase_price - row.box_share) > 0.0099);
  const shared = linkedRows.filter(row => !typed(row));
  const kept = gone.cost + linkedRows.filter(typed)
    .reduce((sum, row) => sum + (Number(row.purchase_price) || 0) * copiesOf(row), 0);
  const pot = Math.max(0, Math.round((cardTotal - kept) * 100) / 100);
  if (shared.length) {
    // The weights in one currency, at the day's rate, as a sale's total is split
    // (routes/externalTransfers.js): 10 EUR is not worth the same as 10 USD. Without
    // a rate they are compared as quoted.
    const fx = await fxRates.latestRates();
    // A proxy's price is another card's, so it counts as one with no price.
    const priced = shared.map(row => ({ ...row, price: row.proxy ? 0 : resolveCardPrice(row) }));
    const unit = pickUnit(new Set(priced.filter(row => row.price > 0).map(row => row.currency)), 'USD', fx);
    const copyPrices = priced.flatMap(row =>
      Array(copiesOf(row)).fill((unit ? convert(row.price, row.currency, unit, fx) : null) ?? row.price));
    const copyShares = boxShares(copyPrices, pot, method || source.split_method || 'weighted');
    let copyOffset = 0;
    for (const row of shared) {
      const quantity = copiesOf(row);
      // Added in cents, so the copies of one entry come to their shares exactly.
      const rowCents = copyShares.slice(copyOffset, copyOffset + quantity).reduce((sum, share) => sum + Math.round(share * 100), 0);
      copyOffset += quantity;
      const each = rowCents / quantity / 100;
      await db.run(`UPDATE collection SET purchase_price = ?, box_share = ? WHERE id = ? AND user_id = ?`, [each, each, row.id, userId]);
    }
  }
  if (childCardCount) {
    const childTotal = componentCount >= allocationCardCount
      ? totalPrice - cardTotal
      : totalPrice * childCardCount / allocationCardCount;
    const pricePerCard = childTotal / childCardCount;
    for (const purchase of childPurchases) {
      const childUnitPrice = pricePerCard * purchase.cardCount;
      await db.run(`UPDATE sealed_purchases SET unit_price = ? WHERE id = ? AND user_id = ?`, [childUnitPrice, purchase.id, userId]);
    }
  }
  return { linkedRows, cardCount, componentCount };
}

// What a unit's cost is shared out from: the total its owner gave for it, else its price.
const unitTotal = (unit) => unit.split_total ?? unit.unit_price;

// The copies that no longer belong to a unit give their share of its price back: a price
// the split wrote goes, one typed by hand stays. The units they came out of then share
// their price over what is left in them. Call once the copies are unlinked.
async function giveBackShares(ids, unitIds, userId) {
  await db.run(
    `UPDATE collection SET
        purchase_price = CASE WHEN ABS(purchase_price - box_share) <= 0.0099 THEN NULL ELSE purchase_price END,
        box_share = CASE WHEN ABS(purchase_price - box_share) <= 0.0099 OR purchase_price IS NULL THEN NULL ELSE -1 END
      WHERE user_id = ? AND sealed_unit_id IS NULL AND box_share IS NOT NULL AND box_share != -1
        AND id IN (SELECT value FROM json_each(?))`,
    [userId, JSON.stringify(ids.map(Number))]
  );
  for (const unitId of unitIds) {
    const unit = await getOwnedUnit(userId, unitId);
    if (unit && unitTotal(unit) != null) await allocateSealedUnitCost(unitId, userId, unitTotal(unit));
  }
}

// What a unit cost and how much of that no card or product out of it carries yet, as when
// 15 cards of a 360-card box are in. Null when nobody said what it cost.
async function unitCost(unit, userId) {
  const total = unitTotal(unit);
  if (total == null) return null;
  const { cost: cards } = await db.get(
    `SELECT COALESCE(SUM(quantity * purchase_price), 0) AS cost FROM collection WHERE sealed_unit_id = ? AND user_id = ?`, [unit.id, userId]
  );
  const { cost: inside } = await db.get(
    `SELECT COALESCE(SUM(p.unit_price), 0) AS cost FROM sealed_purchases p JOIN sealed_units u ON u.purchase_id = p.id
      WHERE p.source_unit_id = ? AND p.user_id = ?`, [unit.id, userId]
  );
  const gone = await goneCopies(unit.id, userId);
  return { total, left: Math.max(0, Math.round((total - cards - inside - gone.cost) * 100) / 100) };
}

module.exports = { allocateSealedUnitCost, giveBackShares, unitCost, unitTotal };
