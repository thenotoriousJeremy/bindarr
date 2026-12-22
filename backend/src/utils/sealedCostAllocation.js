const db = require('../db');
const { splitPrice } = require('./splitPrice');
const { productCardCount, templateCardCount } = require('./sealedContents');
const { getOwnedUnit } = require('./sealedOwnership');
const { convert, pickUnit } = require('./fx');
const fxRates = require('../fxRates');

async function allocateSealedUnitCost(unitId, userId, total, method = 'equal') {
  const source = await getOwnedUnit(userId, unitId);
  if (!source) return { linkedRows: [], cardCount: 0, componentCount: 0 };

  const linkedRows = await db.all(
    `SELECT c.id, c.quantity, COALESCE(cc.price_trend, 0) AS price,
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
  const cardCount = linkedRows.reduce((sum, row) => sum + Math.max(1, Number(row.quantity) || 1), 0);
  const componentCount = cardCount + childCardCount;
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
    ? Math.round(totalPrice * cardCount / allocationCardCount * 100) / 100
    : totalPrice;
  if (linkedRows.length) {
    // The weights in one currency, at the day's rate, as a sale's total is split
    // (routes/externalTransfers.js): 10 EUR is not worth the same as 10 USD. Without
    // a rate they are compared as quoted.
    const fx = await fxRates.latestRates();
    const unit = pickUnit(new Set(linkedRows.filter(row => row.price > 0).map(row => row.currency)), 'USD', fx);
    const copyPrices = linkedRows.flatMap(row =>
      Array(Math.max(1, Number(row.quantity) || 1))
        .fill((unit ? convert(row.price, row.currency, unit, fx) : null) ?? row.price));
    const copyShares = splitPrice(copyPrices, cardTotal, method);
    let copyOffset = 0;
    for (let i = 0; i < linkedRows.length; i++) {
      const quantity = Math.max(1, Number(linkedRows[i].quantity) || 1);
      const rowCost = copyShares.slice(copyOffset, copyOffset + quantity).reduce((sum, share) => sum + share, 0);
      copyOffset += quantity;
      await db.run(`UPDATE collection SET purchase_price = ? WHERE id = ? AND user_id = ?`, [rowCost / quantity, linkedRows[i].id, userId]);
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

module.exports = { allocateSealedUnitCost };
