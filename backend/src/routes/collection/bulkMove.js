// The bulk 'move' action: a selection into a container, or to Unsorted.
const db = require('../../db');
const { rebalanceCompartments } = require('../../utils/compartmentSort');
const { placeCopies, ownedLocation } = require('../../utils/collectionHelpers');
const { recordEvents, diff, newBatchId } = require('../../utils/collectionHistory');
const { Refusal } = require('../../utils/route');
const { placedAt, chunks, holes } = require('./shared');
const { readTargetId, selectOwned, updateOwned, updateEach } = require('./bulkRows');

const UNSORTED = { location_id: null, compartment_id: null, position: 0 };
const isFiled = (copy) => copy.location_id || copy.compartment_id;

// The user's copies among `ids`, in the order selected.
async function selection(ids, userId) {
  const rows = await selectOwned(
    `SELECT c.id, c.card_id, c.printing, c.language, c.favorite, c.added_at, c.location_id, c.compartment_id, c.position
       FROM collection c WHERE c.id IN (%IDS%) AND c.user_id = ?`,
    ids, userId
  );
  const byId = new Map(rows.map(row => [row.id, row]));
  return ids.map(id => byId.get(id)).filter(Boolean);
}

// A container that sorts itself closes the gaps its cards leave, as after a single
// move. A Custom one keeps them: its order is the owner's, and an Undo puts each
// copy back by the slot it had.
async function selfSorting(compartmentIds) {
  const ids = [...new Set(compartmentIds.filter(Boolean))];
  const sorted = [];
  for (const part of chunks(ids)) {
    sorted.push(...await db.all(
      `SELECT cp.id FROM compartments cp JOIN locations l ON l.id = cp.location_id
        WHERE cp.id IN (${holes(part)}) AND COALESCE(l.sort_order, '') != 'custom'`,
      part
    ));
  }
  return sorted.map(row => row.id);
}

async function recordMoves(userId, copies, targetOf) {
  const batchId = newBatchId();
  await recordEvents(userId, copies.map(copy => ({
    entry_id: copy.id, card_id: copy.card_id, event: 'moved', changes: diff(copy, targetOf(copy)),
  })), { batchId });
  return batchId;
}

async function unfile(copies, userId) {
  const filed = copies.filter(isFiled);
  // Where each copy sat before, for the client's Undo (POST
  // /collection/restore-placement).
  const previous = filed.map(c => ({ entry_id: c.id, location_id: c.location_id, compartment_id: c.compartment_id, position: c.position }));
  await updateOwned('location_id = NULL, compartment_id = NULL, position = 0', [], copies.map(c => c.id), userId);
  await rebalanceCompartments(db, await selfSorting(filed.map(c => c.compartment_id)));
  const historyBatch = await recordMoves(userId, filed, () => UNSORTED);
  return { moved: copies.length, noRoom: 0, refused: 0, previous, historyBatch: previous.length ? historyBatch : null };
}

// Which copies move, and where. One the container has filled up for, or whose
// card its rules refuse, stays where it is: a refused card used to be moved to
// Unsorted and counted as moved.
function sortPlacements(copies, placements, locationId) {
  const targets = new Map();
  let noRoom = 0;
  let refused = 0;
  copies.forEach((copy, i) => {
    if (placements[i].full) noRoom++;
    else if (placements[i].rejected) refused++;
    else targets.set(copy.id, placedAt(placements[i], locationId));
  });
  return { targets, noRoom, refused };
}

// Every copy is placed against the ones moved before it, from one read of the
// container.
async function fileInto(locationId, copies, userId) {
  const { placements, plan } = await placeCopies({
    locationId,
    userId,
    copies: copies.map(c => ({ card_id: c.card_id, printing: c.printing, language: c.language, favorite: c.favorite, added_at: c.added_at, entry_id: c.id })),
  });
  const { targets, noRoom, refused } = sortPlacements(copies, placements, locationId);
  for (const column of ['location_id', 'compartment_id', 'position']) {
    await updateEach(column, new Map([...targets].map(([id, target]) => [id, target[column]])), userId);
  }
  const moved = copies.filter(c => targets.has(c.id));
  const left = await selfSorting(moved.map(c => c.compartment_id));
  await rebalanceCompartments(db, [...(plan ? plan.touched() : []), ...left]);
  // Where each one ended up once the containers were renumbered: an Undo only moves
  // a copy that is still where the history says this put it.
  const filed = new Map((await selection([...targets.keys()], userId)).map(c => [c.id, placedAt(c, c.location_id)]));
  const historyBatch = await recordMoves(userId, moved, c => filed.get(c.id));
  return { moved: targets.size, noRoom, refused, historyBatch: targets.size ? historyBatch : null };
}

function moveAnswer({ moved, noRoom, refused, previous, historyBatch }) {
  const notes = [];
  if (noRoom) notes.push(`${noRoom} did not fit because the container is full`);
  if (refused) notes.push(`${refused} did not match the container's rules`);
  return {
    message: notes.length ? `Moved ${moved} card(s); ${notes.join('; ')}` : `Moved ${moved} card(s)`,
    affected: moved,
    container_full: noRoom > 0,
    rule_rejected: refused,
    history_batch: historyBatch,
    ...(previous ? { previous } : {}),
  };
}

// The moves are written together: a selection lands whole or not at all.
async function move(ids, value, user) {
  const locationId = readTargetId(value, 'Invalid location ID');
  if (locationId && !(await ownedLocation(locationId, user.id))) throw new Refusal(400, 'Invalid location ID');
  const outcome = await db.withTransaction(async () => {
    const copies = await selection(ids, user.id);
    return locationId ? fileInto(locationId, copies, user.id) : unfile(copies, user.id);
  });
  return moveAnswer(outcome);
}

module.exports = { move };
