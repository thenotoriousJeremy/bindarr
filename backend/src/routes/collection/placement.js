// Where a copy sits: tap-to-place in a Custom-order container, and putting
// copies back after an undone move to Unsorted.
const db = require('../../db');
const { isBinderType, rebalanceCompartmentByScheme, stackKey, occupancySql } = require('../../utils/compartmentSort');
const { describePlacement } = require('../../utils/collectionHelpers');
const { placementFor } = require('../../utils/collectionTrash');
const { placesOf, recordMoved } = require('../../utils/collectionHistory');
const { route } = require('../../utils/route');
const { pocketOf, exchangePlans } = require('../../utils/plannedPockets');

// The pocket a copy is in, as utils/plannedPockets reads one.
const pocketAt = (copy) => ({ compartment_id: copy.compartment_id, pocket: pocketOf(copy.position) });

// 4b. Manual tap-to-place (Custom order)
//
// One transaction from the reads to the last write: a swap is two updates, and
// with each committed on its own a failure between them left one card in both
// places and the other in neither.
const placeEntry = route("Couldn't place the card", async (req, res) => {
  const { id } = req.params;
  const { compartment_id, slot, swap_with } = req.body;
  const place = async () => {
    const entry = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (!entry) return { status: 404, body: { error: "That card isn't in your collection anymore", code: 'entry_not_found' } };

    const comp = await db.get(`
      SELECT c.id, c.capacity, l.id AS loc_id, l.type AS loc_type, l.sort_order, l.foil_sorting, l.allow_stacking
      FROM compartments c JOIN locations l ON c.location_id = l.id
      WHERE c.id = ? AND l.user_id = ?`, [compartment_id, req.user.id]);
    if (!comp) return { status: 400, body: { error: "Couldn't find that page or row" } };
    if (comp.sort_order !== 'custom') return { status: 400, body: { error: 'Remove all sorting rules to arrange the cards by hand' } };

    const isBinder = isBinderType(comp.loc_type);

    if (swap_with) {
      const other = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [swap_with, req.user.id]);
      if (!other) return { status: 400, body: { error: "Couldn't find the card to swap with" } };
      // Stacking container: dropping a copy onto its own twin joins that pocket
      // rather than trading places with it — trading two identical cards is a
      // no-op the user can see no result from.
      if (comp.allow_stacking && stackKey(entry) === stackKey(other)) {
        await db.run(`UPDATE collection SET compartment_id = ?, location_id = ?, position = ? WHERE id = ? AND user_id = ?`,
          [other.compartment_id, other.location_id, other.position, id, req.user.id]);
        return { status: 200, body: { message: 'Card stacked', placement: await describePlacement(db, id, req.user.id) } };
      }
      await exchangePlans(req.user.id, pocketAt(entry), pocketAt(other), { leaving: [entry.id], coming: [other.id] });
      await db.run(`UPDATE collection SET compartment_id = ?, location_id = ?, position = ? WHERE id = ? AND user_id = ?`,
        [other.compartment_id, other.location_id, other.position, id, req.user.id]);
      await db.run(`UPDATE collection SET compartment_id = ?, location_id = ?, position = ? WHERE id = ? AND user_id = ?`,
        [entry.compartment_id, entry.location_id, entry.position, swap_with, req.user.id]);
      return { status: 200, body: { message: 'Cards swapped', placement: await describePlacement(db, id, req.user.id) } };
    }

    if (!Number.isInteger(slot) || slot < 1) return { status: 400, body: { error: 'Invalid slot' } };

    // In a binder a slot is a pocket: two different cards never share one. Only a
    // copy joining its own stack may go into a pocket in use.
    let joinsStack = false;
    if (isBinder) {
      const there = await db.all(
        `SELECT card_id, printing, language FROM collection
         WHERE compartment_id = ? AND user_id = ? AND id != ? AND position >= ? AND position < ?`,
        [compartment_id, req.user.id, entry.id, slot * 1000, (slot + 1) * 1000]);
      joinsStack = there.length > 0 && !!comp.allow_stacking && there.every(o => stackKey(o) === stackKey(entry));
      if (there.length > 0 && !joinsStack) return { status: 409, body: { error: 'That pocket already has a card' } };
    }

    if (entry.compartment_id !== compartment_id && !joinsStack) {
      // Slots used, not cards held, once copies are allowed to share a pocket.
      const cnt = await db.get(
        `SELECT ${occupancySql(!!comp.allow_stacking)} AS n
         FROM collection WHERE compartment_id = ? AND user_id = ?`, [compartment_id, req.user.id]);
      if (cnt.n >= comp.capacity) return { status: 400, body: { error: 'COMPARTMENT_FULL', code: 'compartment_full' } };
    }

    const sourceComp = entry.compartment_id;
    if (isBinder) {
      await exchangePlans(req.user.id, pocketAt(entry), { compartment_id: comp.id, pocket: slot }, { leaving: [entry.id] });
      await db.run(`UPDATE collection SET compartment_id = ?, location_id = ?, position = ? WHERE id = ? AND user_id = ?`,
        [compartment_id, comp.loc_id, slot * 1000, id, req.user.id]);
    } else {
      await db.run(`UPDATE collection SET compartment_id = ?, location_id = ?, position = ? WHERE id = ? AND user_id = ?`,
        [compartment_id, comp.loc_id, slot * 1000 - 500, id, req.user.id]);
      // Custom order keeps the rows in position order, so the half-slot written
      // above is what puts the card between its neighbours before renumbering.
      await rebalanceCompartmentByScheme(db, compartment_id, comp.sort_order, comp.foil_sorting);
    }

    if (sourceComp && sourceComp !== compartment_id) {
      const src = await db.get(
        `SELECT l.type AS loc_type, l.sort_order, l.foil_sorting FROM compartments c JOIN locations l ON c.location_id = l.id WHERE c.id = ?`,
        [sourceComp]);
      if (src && !isBinderType(src.loc_type)) {
        await rebalanceCompartmentByScheme(db, sourceComp, src.sort_order, src.foil_sorting);
      }
    }

    return { status: 200, body: { message: 'Card placed', placement: await describePlacement(db, id, req.user.id) } };
  };
  const outcome = await db.withTransaction(async () => {
    const before = await placesOf(req.user.id, swap_with ? [id, swap_with] : [id]);
    const answer = await place();
    await recordMoved(req.user.id, before);
    return answer;
  });
  res.status(outcome.status).json(outcome.body);
});

// 4c. Undo a move to Unsorted: put each copy back where it was, if that slot can
// still take it. Only copies still in Unsorted move; one the user has filed
// somewhere since stays where they put it.
const restorePlacement = route("Couldn't put the cards back", async (req, res) => {
  const list = Array.isArray(req.body && req.body.placements) ? req.body.placements : null;
  if (!list || list.length === 0) return res.status(400).json({ error: 'placements is required' });
  if (list.length > 5000) return res.status(400).json({ error: 'Too many placements' });
  const result = await db.withTransaction(async () => {
    let restored = 0;
    let unplaced = 0;
    const touched = new Map();
    const before = await placesOf(req.user.id, list.map(p => parseInt(p && p.entry_id, 10)));
    for (const p of list) {
      const entryId = parseInt(p && p.entry_id, 10);
      if (!Number.isInteger(entryId)) continue;
      const entry = await db.get(
        `SELECT * FROM collection WHERE id = ? AND user_id = ? AND compartment_id IS NULL AND location_id IS NULL`,
        [entryId, req.user.id]
      );
      if (!entry) continue;
      const place = await placementFor({
        ...entry,
        location_id: parseInt(p.location_id, 10) || null,
        compartment_id: parseInt(p.compartment_id, 10) || null,
        position: Number(p.position) || 0
      }, req.user.id, { resort: true });
      if (!place.compartment_id && !place.location_id) { unplaced++; continue; }
      await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = ? WHERE id = ? AND user_id = ?`,
        [place.location_id, place.compartment_id, place.position, entryId, req.user.id]);
      if (place.rebalance) touched.set(place.compartment_id, place.rebalance);
      restored++;
    }
    for (const [compId, scheme] of touched) {
      await rebalanceCompartmentByScheme(db, compId, scheme.sort_order, scheme.foil_sorting);
    }
    await recordMoved(req.user.id, before);
    return { restored, unplaced };
  });
  res.json(result);
});

function register(router) {
  router.post('/collection/:id/place', placeEntry);
  router.post('/collection/restore-placement', restorePlacement);
}

module.exports = { register };
