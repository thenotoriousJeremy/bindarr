// What happened to each copy, and putting an edit back.
//
// Every write that changes a copy records an event in collection_events (schema.js):
// the copy, what kind of event ('added', 'edited', 'moved', 'deleted', 'restored',
// 'sold', 'received', 'traded', 'opened'), and the fields that changed as
// { field: [before, after] }. One action's events share a batch id, and undoing
// that batch puts every field back, but only where the copy still holds the value
// the action wrote: a copy edited again since keeps the newer change rather than
// having it silently overwritten.
//
// History is a record, not a ledger anything sums: a missing event costs nothing
// but a line in the card's history, so recording never fails the write it
// describes (see recordEvents).
const crypto = require('crypto');
const db = require('../db');
const { noticed } = require('../friends/watch');
const { helper } = require('../members/actor');

const CHUNK = 200;
const newBatchId = () => crypto.randomUUID();
const BATCH_ID = /^[0-9a-f-]{36}$/;

// The columns an undo may write back, each a plain column of collection. Placement
// (location_id, compartment_id, position) is put back through the filing rules
// instead, and tags through collection_tags; see undoBatch.
const UNDOABLE = new Set([
  'condition', 'printing', 'language', 'card_id', 'purchase_price', 'notes', 'is_trade', 'favorite',
  'added_at', 'signed', 'altered', 'misprint', 'proxy', 'grader', 'grade', 'cert_number',
  'market_value', 'market_value_source', 'market_value_at', 'sealed_unit_id', 'box_share',
]);
const PLACEMENT = ['location_id', 'compartment_id', 'position'];
// Fields a container sorts by (shared/cardSort.mjs criteria): a copy whose value
// changed in place is re-sorted with its compartment.
const SORTED_BY = new Set(['printing', 'language', 'card_id', 'added_at', 'favorite', 'market_value']);

// Record events. Each { entry_id, card_id, event, changes, batch_id? }; `batchId`
// is the default batch. Inside the caller's transaction when it has one, so an
// edit that rolls back takes its history with it. A failure is logged, not thrown:
// the write it describes has happened.
async function recordEvents(userId, events, { batchId = null } = {}) {
  const rows = (events || []).filter(e => e && Number.isInteger(Number(e.entry_id)));
  if (!rows.length) return;
  const by = helper();
  const write = async () => {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const part = rows.slice(i, i + CHUNK);
      const { lastID } = await db.run(
        `INSERT INTO collection_events (user_id, entry_id, card_id, event, changes, batch_id)
         VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
        part.flatMap(e => [
          userId, Number(e.entry_id), e.card_id || null, String(e.event || 'edited'),
          e.changes && Object.keys(e.changes).length ? JSON.stringify(e.changes) : null,
          e.batch_id || batchId,
        ])
      );
      // One statement numbers its rows one after another.
      if (by) {
        await db.run(
          `INSERT INTO collection_event_actors (event_id, actor_id, actor_name) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`,
          part.flatMap((_, n) => [lastID - part.length + 1 + n, by.id, by.name])
        );
      }
    }
  };
  try {
    // A name that cannot be written takes its events with it: without one they would
    // pass for the owner's.
    await (by ? db.withTransaction(write) : write());
    // The friends feed posts from this history, but only what the owner did.
    if (!by) noticed(userId, rows);
  } catch (error) {
    console.error('Could not record collection history:', error.message);
  }
}

// The fields of `after` that differ from `before`, as { field: [before, after] }.
// Numbers and numeric strings compare as numbers, so 1 and '1' are the same.
function diff(before, after, fields = Object.keys(after || {})) {
  const out = {};
  for (const field of fields) {
    if (!(field in after)) continue;
    const a = before ? before[field] : null;
    const b = after[field];
    const same = (a == null && b == null) || a === b
      || (a != null && b != null && a !== '' && b !== '' && !Number.isNaN(Number(a)) && Number(a) === Number(b));
    if (!same) out[field] = [a ?? null, b ?? null];
  }
  return out;
}

// Where these copies of the user's are, to record what filing does to them.
async function placesOf(userId, ids) {
  return db.all(
    `SELECT id, card_id, location_id, compartment_id, position FROM collection
      WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`,
    [userId, JSON.stringify(ids.map(Number).filter(Number.isInteger))]
  );
}

// Record as 'moved' every copy of `before` (placesOf, read before the writes) that
// is somewhere else now and that `counts(was, now)` accepts. One batch.
async function recordMoved(userId, before, counts = () => true) {
  const now = new Map((await placesOf(userId, before.map(row => row.id))).map(row => [row.id, row]));
  const events = [];
  for (const was of before) {
    const is = now.get(was.id);
    if (!is || !counts(was, is)) continue;
    const changes = diff(was, is, PLACEMENT);
    if (Object.keys(changes).length) events.push({ entry_id: was.id, card_id: was.card_id, event: 'moved', changes });
  }
  await recordEvents(userId, events, { batchId: newBatchId() });
}

// One copy's history, newest first, with the batch it belongs to and, where it was not
// the owner, who did it.
async function entryHistory(userId, entryId, { limit = 100 } = {}) {
  const rows = await db.all(
    `SELECT e.id, e.event, e.changes, e.batch_id, e.undone_at, e.created_at, a.actor_name AS by_name
       FROM collection_events e LEFT JOIN collection_event_actors a ON a.event_id = e.id
      WHERE e.user_id = ? AND e.entry_id = ? ORDER BY e.id DESC LIMIT ?`,
    [userId, entryId, Math.min(500, Math.max(1, limit))]
  );
  return rows.map(r => ({ ...r, changes: r.changes ? JSON.parse(r.changes) : null }));
}

const holes = (n) => Array.from({ length: n }, () => '?').join(',');
const sameValue = (a, b) => (a == null && b == null) || a === b
  || (a != null && b != null && !Number.isNaN(Number(a)) && !Number.isNaN(Number(b)) && Number(a) === Number(b));

// Take the copies a batch moved out of the pockets it put them in, before any goes back:
// two that changed places would each find its old pocket taken by the other. Returns where
// each one was, for those that are still there.
async function liftMoved(userId, events) {
  const lifted = new Map();
  const seen = new Set();
  for (const event of events) {   // newest first: only the last move says where a copy is
    const changes = event.changes ? JSON.parse(event.changes) : {};
    if (seen.has(event.entry_id) || changes.created) { seen.add(event.entry_id); continue; }
    const moved = PLACEMENT.filter(f => Array.isArray(changes[f]));
    if (!moved.length) continue;
    seen.add(event.entry_id);
    const at = await db.get(`SELECT location_id, compartment_id, position FROM collection WHERE id = ? AND user_id = ?`, [event.entry_id, userId]);
    if (!at?.compartment_id || !moved.every(f => sameValue(at[f], changes[f][1]))) continue;
    lifted.set(event.entry_id, at);
    await db.run(`UPDATE collection SET location_id = NULL, compartment_id = NULL, position = 0 WHERE id = ? AND user_id = ?`, [event.entry_id, userId]);
  }
  return lifted;
}

// Undo one batch: every event of it not undone yet, for copies the user still has.
// A field goes back only where the copy still holds what the batch wrote. Returns
// { restored, kept, missing }: copies put back, copies changed again since (left
// as they are), copies no longer in the collection. One transaction.
//
// Somebody helping with the collection undoes only what they did themselves, and what
// goes with it goes to the trash, where the owner can find it.
async function undoBatch(userId, batchId) {
  if (!BATCH_ID.test(String(batchId || ''))) return null;
  const { rebalanceCompartments } = require('./compartmentSort');
  const { placementFor } = require('./collectionTrash');
  const { getOwnedUnit } = require('./sealedOwnership');
  const by = helper();
  return db.withTransaction(async () => {
    if (by && await db.get(
      `SELECT 1 FROM collection_events e LEFT JOIN collection_event_actors a ON a.event_id = e.id
        WHERE e.user_id = ? AND e.batch_id = ? AND a.actor_id IS NOT ? LIMIT 1`, [userId, batchId, by.id]
    )) return { restored: 0, kept: 0, missing: 0, found: false };
    const events = await db.all(
      `SELECT id, entry_id, event, changes FROM collection_events
        WHERE user_id = ? AND batch_id = ? AND undone_at IS NULL ORDER BY id DESC`,
      [userId, batchId]
    );
    if (!events.length) return { restored: 0, kept: 0, missing: 0, found: false };
    let restored = 0;
    let kept = 0;
    let missing = 0;
    const touched = new Set();
    const made = new Set();
    const undoEvents = [];
    const reprinted = [];
    const trashed = [];
    const lifted = await liftMoved(userId, events);
    for (const event of events) {
      const changes = event.changes ? JSON.parse(event.changes) : {};
      if (Array.isArray(changes.made_place)) made.add(changes.made_place[1]);
      const row = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [event.entry_id, userId]);
      if (!row) { missing++; continue; }
      Object.assign(row, lifted.get(row.id));
      if (PLACEMENT.some(f => Array.isArray(changes[f]))) lifted.delete(row.id);
      // A copy this batch created goes again, unless it has been edited since.
      if (event.event === 'added' && changes.created) {
        if (row.compartment_id) touched.add(row.compartment_id);
        restored++;
        if (by) { trashed.push(row.id); continue; }
        await db.run(`DELETE FROM collection WHERE id = ? AND user_id = ?`, [row.id, userId]);
        undoEvents.push({ entry_id: row.id, card_id: row.card_id, event: 'undone', changes: { created: [true, null] } });
        continue;
      }
      const sets = [];
      const params = [];
      const back = {};
      let conflict = false;
      for (const [field, pair] of Object.entries(changes)) {
        if (!UNDOABLE.has(field) || !Array.isArray(pair)) continue;
        if (!sameValue(row[field], pair[1])) { conflict = true; continue; }
        let before = pair[0];
        // The unit it was linked to may have been deleted or handed on since.
        if (field === 'sealed_unit_id' && before != null && !(await getOwnedUnit(userId, before))) before = null;
        sets.push(`${field} = ?`);
        params.push(before);
        back[field] = [pair[1], before];
      }
      if (sets.length) {
        await db.run(`UPDATE collection SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, [...params, row.id, userId]);
        if (row.compartment_id && Object.keys(back).some(f => SORTED_BY.has(f))) touched.add(row.compartment_id);
        if (back.card_id) reprinted.push({ id: row.id, card_id: back.card_id[1] });
      }
      // What a sealed link made the boxes inside that unit cost (bulkSealed.js).
      for (const [id, [was, now]] of Object.entries(changes.sealed_prices || {})) {
        const purchase = await db.get(`SELECT unit_price FROM sealed_purchases WHERE id = ? AND user_id = ?`, [id, userId]);
        if (!purchase) continue;
        if (!sameValue(purchase.unit_price, now)) { conflict = true; continue; }
        await db.run(`UPDATE sealed_purchases SET unit_price = ? WHERE id = ? AND user_id = ?`, [was, id, userId]);
        back.sealed_prices = { ...back.sealed_prices, [id]: [now, was] };
      }
      // How the unit's price was shared, and the total given for it.
      for (const [id, [was, now]] of Object.entries(changes.sealed_splits || {})) {
        const unit = await getOwnedUnit(userId, id);
        if (!unit) continue;
        if (!sameValue(unit.split_total, now.split_total) || unit.split_method !== now.split_method) { conflict = true; continue; }
        await db.run(`UPDATE sealed_units SET split_method = ?, split_total = ? WHERE id = ?`, [was.split_method, was.split_total, id]);
        back.sealed_splits = { ...back.sealed_splits, [id]: [now, was] };
      }
      // Tags: take off the ones the batch put on, put back the ones it took off.
      if (changes.tags && Array.isArray(changes.tags)) {
        const [was, now] = changes.tags.map(list => (Array.isArray(list) ? list.map(Number) : []));
        const added = now.filter(id => !was.includes(id));
        const removed = was.filter(id => !now.includes(id));
        for (const tagId of added) await db.run(`DELETE FROM collection_tags WHERE collection_id = ? AND tag_id = ?`, [row.id, tagId]);
        for (const tagId of removed) {
          await db.run(
            `INSERT OR IGNORE INTO collection_tags (collection_id, tag_id) SELECT ?, id FROM tags WHERE id = ? AND user_id = ?`,
            [row.id, tagId, userId]
          );
        }
        if (added.length || removed.length) back.tags = [now, was];
      }
      // Placement: back to the old slot where the copy is still where the batch put
      // it and the slot can take it again (the same check a trash restore makes).
      if (PLACEMENT.some(f => Array.isArray(changes[f]))) {
        const after = Object.fromEntries(PLACEMENT.map(f => [f, Array.isArray(changes[f]) ? changes[f][1] : row[f]]));
        if (PLACEMENT.every(f => sameValue(row[f], after[f]))) {
          const before = Object.fromEntries(PLACEMENT.map(f => [f, Array.isArray(changes[f]) ? changes[f][0] : row[f]]));
          const place = await placementFor({ ...row, ...before }, userId, { resort: true });
          await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = ? WHERE id = ? AND user_id = ?`,
            [place.location_id, place.compartment_id, place.position, row.id, userId]);
          if (row.compartment_id) touched.add(row.compartment_id);
          if (place.compartment_id) touched.add(place.compartment_id);
          back.location_id = [row.location_id, place.location_id];
        } else {
          conflict = true;
        }
      }
      if (Object.keys(back).length) {
        restored++;
        undoEvents.push({ entry_id: row.id, card_id: row.card_id, event: 'undone', changes: back });
      } else if (conflict) {
        kept++;
      }
    }
    await db.run(
      `UPDATE collection_events SET undone_at = CURRENT_TIMESTAMP WHERE user_id = ? AND batch_id = ? AND undone_at IS NULL`,
      [userId, batchId]
    );
    if (trashed.length) await require('./collectionTrash').trashEntries(trashed, userId);
    if (touched.size) await rebalanceCompartments(db, [...touched]);
    if (reprinted.length) await require('./deckAllocation').syncDecksFor(userId, reprinted.map(r => r.id), reprinted.map(r => r.card_id));
    // A container an import made for these copies goes with them, unless something is in
    // it by now.
    for (const id of made) {
      if (by) {
        if (!(await db.get(`SELECT 1 FROM collection WHERE location_id = ?`, [id]))) await require('./thingTrash').trashThing('place', id, userId);
        continue;
      }
      await db.run(
        `DELETE FROM locations WHERE id = ? AND user_id = ? AND NOT EXISTS (SELECT 1 FROM collection WHERE location_id = locations.id)`,
        [id, userId]
      );
    }
    await recordEvents(userId, undoEvents, { batchId: newBatchId() });
    return { restored, kept, missing, found: true };
  });
}

module.exports = { recordEvents, placesOf, recordMoved, entryHistory, undoBatch, diff, newBatchId, SORTED_BY, BATCH_ID, holes };
