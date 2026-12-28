// The bulk actions that link copies to the sealed unit they were pulled from, the
// "link cards" step of sealed product tracking. The checks, the link and the cost
// allocation it causes are one transaction, recorded as one history batch: spreading
// the unit's price replaces what was paid for every card in it, the ones linked
// earlier too, so an Undo has to be able to put all of it back.
const db = require('../../db');
const { allocateSealedUnitCost, giveBackShares, unitTotal } = require('../../utils/sealedCostAllocation');
const { unitCardProgress } = require('../../utils/sealedContents');
const { getOwnedUnit } = require('../../utils/sealedOwnership');
const { recordEvents, diff, newBatchId } = require('../../utils/collectionHistory');
const { Refusal } = require('../../utils/route');
const { conflictingSealedLinks, chunks, holes } = require('./shared');
const { readTargetId, selectOwned, updateOwned } = require('./bulkRows');

const copiesIn = (rows) => rows.reduce((sum, row) => sum + (Number(row.quantity) || 1), 0);

async function capacityError(unitId, userId, entryIds, rows) {
  const progress = await unitCardProgress(userId, unitId);
  if (progress?.expected_cards == null) return null;
  let alreadySelected = 0;
  for (const part of chunks(entryIds)) {
    const row = await db.get(
      `WITH RECURSIVE linked_units(id) AS (
         SELECT ?
         UNION
         SELECT child_unit.id
           FROM linked_units parent
           JOIN sealed_purchases child_purchase ON child_purchase.source_unit_id = parent.id
           JOIN sealed_units child_unit ON child_unit.purchase_id = child_purchase.id
       )
       SELECT COALESCE(SUM(quantity), 0) AS count FROM collection
        WHERE id IN (${holes(part)}) AND user_id = ?
          AND sealed_unit_id IN (SELECT id FROM linked_units)`,
      [unitId, ...part, userId]
    );
    alreadySelected += Number(row?.count || 0);
  }
  const currentCount = Math.max(0, progress.linked_cards - alreadySelected);
  if (currentCount + copiesIn(rows) > progress.expected_cards) {
    return `This pack only has ${progress.expected_cards} ${progress.expected_cards === 1 ? 'card' : 'cards'}`;
  }
  return null;
}

async function ownedUnit(userId, unitId) {
  const unit = await getOwnedUnit(userId, unitId);
  if (!unit) throw new Refusal(400, "Couldn't find that sealed product");
  return unit;
}

// Link the user's copies among `ids` to the unit, unless one belongs to another
// product or the unit cannot hold them. Resolves the rows linked.
async function linkCopies(ids, userId, unitId) {
  const conflicts = await conflictingSealedLinks(ids, userId, unitId);
  if (conflicts.length) {
    const products = [...new Set(conflicts.map(row => row.product_name))].join(', ');
    throw new Refusal(409, `Some of these cards came out of another product${products ? ` (${products})` : ''}. Unlink them first.`);
  }
  const rows = await selectOwned(
    `SELECT c.id, c.quantity, COALESCE(cc.price_trend, 0) AS price FROM collection c
       LEFT JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.id IN (%IDS%) AND c.user_id = ?`,
    ids, userId
  );
  const error = await capacityError(unitId, userId, ids, rows);
  if (error) throw new Refusal(400, error);
  await updateOwned('sealed_unit_id = ?', [unitId], rows.map(r => r.id), userId);
  return rows;
}

// What linking can change: the link and price of the copies selected or already in
// the units, what the boxes opened out of them cost, and how the units are shared.
async function snapshot(ids, userId, unitIds) {
  const columns = `SELECT c.id, c.card_id, c.sealed_unit_id, c.purchase_price, c.box_share FROM collection c`;
  const copies = await selectOwned(`${columns} WHERE c.id IN (%IDS%) AND c.user_id = ?`, ids, userId);
  const boxes = [];
  const splits = [];
  for (const unitId of unitIds) {
    copies.push(...await db.all(`${columns} WHERE c.sealed_unit_id = ? AND c.user_id = ?`, [unitId, userId]));
    boxes.push(...await db.all(`SELECT id, unit_price FROM sealed_purchases WHERE source_unit_id = ? AND user_id = ?`, [unitId, userId]));
    splits.push(await db.get(`SELECT id, split_method, split_total FROM sealed_units WHERE id = ?`, [unitId]));
  }
  return {
    copies: new Map(copies.map(c => [c.id, c])),
    boxes: new Map(boxes.map(b => [b.id, b.unit_price])),
    splits: new Map(splits.filter(Boolean).map(({ id, ...split }) => [id, split])),
  };
}

// Run `write`, and record what it changed. Resolves its answer with the batch to undo.
async function recorded(ids, userId, unitIds, write) {
  const before = await snapshot(ids, userId, unitIds);
  const answer = await write();
  const after = await snapshot(ids, userId, unitIds);
  const changes = new Map([...before.copies].map(([id, copy]) => [id, diff(copy, after.copies.get(id), ['sealed_unit_id', 'purchase_price', 'box_share'])]));
  const prices = Object.entries(diff(Object.fromEntries(before.boxes), Object.fromEntries(after.boxes)));
  const splits = [...before.splits].filter(([id, was]) => Object.keys(diff(was, after.splits.get(id))).length);
  // The history is the copies', so the boxes' prices and the units' split go with one of them.
  if ((prices.length || splits.length) && changes.size) {
    const [first] = [...changes.entries()].find(([, change]) => Object.keys(change).length) || [...changes.entries()][0];
    if (prices.length) changes.get(first).sealed_prices = Object.fromEntries(prices);
    if (splits.length) changes.get(first).sealed_splits = Object.fromEntries(splits.map(([id, was]) => [id, [was, after.splits.get(id)]]));
  }
  const events = [...changes].filter(([, change]) => Object.keys(change).length)
    .map(([id, change]) => ({ entry_id: id, card_id: before.copies.get(id).card_id, event: 'edited', changes: change }));
  const batchId = newBatchId();
  await recordEvents(userId, events, { batchId });
  return { ...answer, history_batch: events.length ? batchId : null };
}

// Take copies out of the units they are linked to, which share their price again over
// what is left.
async function unlink(ids, user) {
  const linked = await selectOwned(`SELECT id, sealed_unit_id FROM collection c WHERE c.id IN (%IDS%) AND c.user_id = ?`, ids, user.id);
  const unitIds = [...new Set(linked.map(row => row.sealed_unit_id).filter(id => id != null))];
  return recorded(ids, user.id, unitIds, async () => {
    const changes = await updateOwned('sealed_unit_id = ?', [null], ids, user.id);
    await giveBackShares(ids, unitIds, user.id);
    return { message: `${changes} unlinked`, affected: changes };
  });
}

// Link, or unlink with value null, at what the unit cost.
async function setSealedUnit(ids, value, user) {
  const unitId = readTargetId(value, "Couldn't find that sealed product");
  if (!unitId) return db.withTransaction(() => unlink(ids, user));
  return db.withTransaction(() => recorded(ids, user.id, [unitId], async () => {
    const unit = await ownedUnit(user.id, unitId);
    const rows = await linkCopies(ids, user.id, unitId);
    const total = unitTotal(unit);
    if (total != null && rows.length) {
      const allocation = await allocateSealedUnitCost(unitId, user.id, total);
      if (allocation.componentCount === 0) throw new Refusal(400, 'Add the cards that came out of it first');
    }
    return { message: `${copiesIn(rows)} linked, $${Number(total || 0).toFixed(2)} split across the pack`, affected: rows.length };
  }));
}

// Link and spread a total the request names across the unit's contents.
async function linkSealedUnit(ids, value, user) {
  const unitId = parseInt(value && value.unit_id, 10);
  const total = Number(value && value.total);
  const method = value && value.method === 'equal' ? 'equal' : 'weighted';
  if (!unitId || !(total >= 0)) throw new Refusal(400, 'Invalid sealed unit or total');
  return db.withTransaction(() => recorded(ids, user.id, [unitId], async () => {
    const unit = await ownedUnit(user.id, unitId);
    const rows = await linkCopies(ids, user.id, unitId);
    // The choice holds for the cards scanned after it. A total that is the unit's own
    // price is not kept apart, so it follows when that price is edited.
    const own = unit.unit_price != null && Math.abs(total - unit.unit_price) < 0.005;
    await db.run(`UPDATE sealed_units SET split_method = ?, split_total = ? WHERE id = ?`, [method, own ? null : total, unitId]);
    // Asked for with its own button and total, so it replaces typed prices too.
    const allocation = await allocateSealedUnitCost(unitId, user.id, total, { method, overwrite: true });
    return { message: `${allocation.cardCount} linked, $${total.toFixed(2)} split across ${allocation.componentCount}`, affected: rows.length };
  }));
}

module.exports = { setSealedUnit, linkSealedUnit };
