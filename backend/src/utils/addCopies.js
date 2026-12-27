// The cards of a product whose content is known, into the collection: a ready-made deck
// (routes/precons.js) or a pack (routes/packs.js).
//
// A copy is a row, as everywhere else (#64), each placed against the copies filed before
// it. They are written as an import's (`source`, utils/importPipeline.js), so friends are
// not told of each, and in one history batch, which an Undo takes back whole
// (utils/collectionHistory.js undoBatch), a box made for them included.
//
// Runs inside the caller's transaction, so it must not wait on the network: the cards
// are in card_cache by now.
'use strict';
const db = require('../db');
const { placeCopies } = require('./collectionHelpers');
const { rebalanceCompartments } = require('./compartmentSort');
const { newContainer } = require('./importPlaces');
const { recordEvents } = require('./collectionHistory');

// `copies` are { card_id, printing, language, paid }, in the order they go in. They are
// filed in the user's container `locationId`, or in a new one made as `box` says
// ({ name, type }), or stay in Unsorted. Returns { added, unplaced, place }: `unplaced`
// counts the copies a container had no room for, `place` is the box made ({ id, name }).
async function addCopies(userId, copies, { game, batchId, locationId = null, box = null }) {
  let place = null;
  if (box) {
    locationId = await newContainer(userId, { ...box, game, count: 1, capacity: Math.max(60, copies.length) });
    place = { id: locationId, name: box.name };
  }
  const { placements, plan } = await placeCopies({ locationId, userId, copies });
  const events = [];
  let unplaced = 0;
  for (let i = 0; i < copies.length; i++) {
    const { card_id: cardId, printing, language, paid } = copies[i];
    const spot = placements[i];
    const compartmentId = spot.compartment_id || null;
    if (locationId && !compartmentId) unplaced++;
    const { lastID } = await db.run(
      `INSERT INTO collection
         (card_id, user_id, quantity, condition, printing, language, purchase_price,
          location_id, compartment_id, position, list_type, game)
       VALUES (?, ?, 1, 'Near Mint', ?, ?, ?, ?, ?, ?, 'collection', ?)`,
      [cardId, userId, printing, language, paid,
        compartmentId ? (spot.location_id || locationId) : null, compartmentId, compartmentId ? spot.position : 0, game]
    );
    events.push({
      entry_id: lastID, card_id: cardId, event: 'added',
      changes: {
        created: [null, true], source: [null, 'import'], printing: [null, printing], condition: [null, 'Near Mint'], purchase_price: [null, paid],
        ...(place ? { made_place: [null, place.id] } : {}),
      },
    });
  }
  await recordEvents(userId, events, { batchId });
  // Each compartment is renumbered by its own container's order: one a copy overflowed
  // into used to be re-sorted by the scheme of the container the import was filed to.
  if (plan) await rebalanceCompartments(db, plan.touched());
  return { added: copies.length, unplaced, place };
}

module.exports = { addCopies };
