// PUT /collection/:id: edit one copy. The request is read by updateRequest.js;
// here are the provider lookups, what follows from the edit, and the writes,
// which are one transaction.
const db = require('../../db');
const tcgdexApi = require('../../tcgdexApi');
const cardApi = require('../../utils/cardApi');
const { recordPrice } = require('../../utils/priceHelpers');
const { recordEvents, diff, newBatchId } = require('../../utils/collectionHistory');
const { route, Refusal } = require('../../utils/route');
const { rebalanceCompartmentByScheme, isBinderType } = require('../../utils/compartmentSort');
const { resolveCompartmentAndPosition, describePlacement, reconcileIdenticalRows, setTileQuantity, tileMembers, ownedLocation, ownedCompartment, emptyPocket } = require('../../utils/collectionHelpers');
const { pocketOf, exchangePlans } = require('../../utils/plannedPockets');
const { giveBackShares } = require('../../utils/sealedCostAllocation');
const { readUpdate } = require('./updateRequest');
const { syncDecksFor } = require('../../utils/deckAllocation');
const {
  conflictingSealedLinks, moveCopiesToWishlist, ownsSealedUnit, cardIdForLanguage,
  certInUse, certInUseMessage, sameCardName, placedAt,
} = require('./shared');

// The fields an edit puts in the copy's history.
const HISTORY_FIELDS = [
  'condition', 'printing', 'language', 'card_id', 'purchase_price', 'notes', 'is_trade', 'favorite', 'added_at',
  'signed', 'altered', 'misprint', 'proxy', 'grader', 'grade', 'cert_number', 'market_value', 'market_value_source',
  'market_value_at', 'location_id', 'compartment_id', 'position', 'sealed_unit_id', 'box_share',
];
const PLACEMENT_FIELDS = ['location_id', 'compartment_id', 'position'];
// Stands for CURRENT_TIMESTAMP among the values to write.
const SQL_NOW = Symbol('CURRENT_TIMESTAMP');

async function findEntry(id, userId) {
  const entry = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [id, userId]);
  if (!entry) throw new Refusal(404, "That card isn't in your collection anymore", 'entry_not_found');
  return entry;
}

// The card goes on the default Wishlist and the copy to the trash.
async function toWishlist(entry, userId) {
  const moved = await moveCopiesToWishlist([entry.id], userId);
  if (moved.trashed === 0) throw new Refusal(422, "Couldn't add this card to your wishlist", 'wishlist_failed');
  return { message: 'Card moved to your wishlist', wishlisted: moved.cards, trash_batch: moved.batchId };
}

// The printing the copy is re-filed under: a scan or search that found the right
// card in the wrong set. Same game and same name is the whole invariant; anything
// else is a different card, which is a delete and an add, not an edit. No merge
// with copies already on that printing: rows are per copy, and every view sums
// identical rows into one stack.
async function otherPrinting(cardId, entry, user) {
  const target = String(cardId || '');
  const current = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [entry.card_id]);
  // Same lookup as an add: fill a thin cached row, else fetch and cache it.
  if (target) await cardApi.hydrate(target);
  let next = target && (await db.get(`SELECT * FROM card_cache WHERE id = ?`, [target]));
  if (target && !next) next = await cardApi.getCardById(target, { tcgApiKey: user.tcg_api_key });
  if (!next) throw new Refusal(404, `Couldn't find card ${target}`, 'card_not_found');
  if ((next.game || cardApi.gameOf(next.id)) !== (entry.game || cardApi.gameOf(entry.card_id))) {
    throw new Refusal(400, 'Pick a printing from the same game', 'printing_other_game');
  }
  next = await tcgdexApi.learnEnglishName(next);
  if (current && !sameCardName(next, current)) {
    throw new Refusal(400, `That's ${next.name}. Pick a printing of ${current.name}.`);
  }
  return next;
}

// What a card provider has to answer, asked before the write transaction: a
// request to one must not hold the one connection. A language change moves the
// copy to that language's printing when one exists.
async function lookupCards(update, entry, user) {
  const languageCardId = update.language !== undefined && update.language !== entry.language
    ? await cardIdForLanguage(entry.card_id, update.language)
    : entry.card_id;
  const swapped = update.card_id !== undefined && update.card_id !== entry.card_id
    ? await otherPrinting(update.card_id, entry, user)
    : null;
  return { languageCardId, swapped };
}

// Where the edit leaves the copy. `isMoving` is a move to another container that
// happens; `writes` says the placement columns are written.
async function planMove(row, update, userId) {
  const { location_id: locationId, compartment_id: compartmentId } = update;
  const stays = {
    location_id: row.location_id, compartment_id: row.compartment_id, position: row.position,
  };
  if (locationId !== undefined && locationId !== row.location_id) {
    if (locationId === null || locationId === '') {
      return { isMoving: true, writes: true, target: { location_id: null, compartment_id: null, position: 0 } };
    }
    if (!(await ownedLocation(locationId, userId))) throw new Refusal(404, "Couldn't find that binder or box");
    const resolved = await resolveCompartmentAndPosition({
      locationId,
      userId,
      cardId: row.card_id,
      printing: update.printing !== undefined ? update.printing : row.printing,
      language: update.language !== undefined ? update.language : row.language,
    });
    // No room there, or its rules refuse the card. The copy stays where it is
    // rather than being pulled out of its slot into Unsorted; container_full or
    // rule_rejected says why it did not move.
    if (resolved.full || resolved.rejected) {
      return { isMoving: false, writes: compartmentId !== undefined, target: stays, full: resolved.full, rejected: resolved.rejected };
    }
    return { isMoving: true, writes: true, target: placedAt(resolved, locationId) };
  }
  if (compartmentId === undefined) return { isMoving: false, writes: false, target: stays };
  // Goes straight into the row, so it has to be one of the user's own
  // compartments, and the copy takes that compartment's container with it, so
  // location_id can never name a different one.
  const comp = compartmentId === null ? null : await ownedCompartment(compartmentId, userId);
  if (compartmentId !== null && !comp) throw new Refusal(404, "Couldn't find that page or row");
  let { position } = row;
  if (comp && comp.id !== row.compartment_id && comp.sort_order === 'custom' && isBinderType(comp.type)) {
    // Its old pocket number may be another card's on this page.
    position = await emptyPocket(comp, {
      card_id: row.card_id,
      printing: update.printing !== undefined ? update.printing : row.printing,
      language: update.language !== undefined ? update.language : row.language,
    }, userId);
    if (position === null) return { isMoving: false, writes: false, target: stays, full: true };
  }
  return {
    isMoving: false,
    writes: true,
    target: { compartment_id: comp ? comp.id : null, location_id: comp ? comp.location_id : row.location_id, position },
  };
}

// The rows of the stacked tile the quantity covers (see tileMembers), taken from
// the row as it is before the edit changes it.
async function readTile(row, update, userId) {
  if (update.quantity === null) return null;
  const tile = await tileMembers(db, userId, row, update.stack_entry_ids);
  if (tile && tile.error) throw new Refusal(400, tile.error);
  return tile;
}

// Ownership before the link: the unit must be this user's, or the link would
// expose another user's purchase through GET /collection.
async function checkSealedLink(id, row, unitId, userId) {
  if (unitId == null) return;
  if (!(await ownsSealedUnit(unitId, userId))) throw new Refusal(404, "Couldn't find that sealed product");
  if (unitId === Number(row.sealed_unit_id)) return;
  const conflicts = await conflictingSealedLinks([id], userId, unitId);
  if (conflicts.length) {
    const products = [...new Set(conflicts.map(c => c.product_name))].join(', ');
    throw new Refusal(409, `This card came out of another product${products ? ` (${products})` : ''}. Unlink it first.`);
  }
}

async function checkCert(id, grading, userId) {
  if (!grading || !grading.cert) return;
  if (await certInUse(userId, grading, id)) {
    throw new Refusal(409, certInUseMessage(grading), 'cert_in_use', { grader: grading.grader, cert: grading.cert });
  }
}

// The columns to write, as { column: value }.
function columnsToWrite(row, update, cards, move) {
  const set = {};
  const take = (column, value) => { if (value !== undefined) set[column] = value; };
  take('condition', update.condition);
  take('printing', update.printing);
  take('language', update.language);
  if (update.language !== undefined && update.language !== row.language && cards.languageCardId !== row.card_id) {
    set.card_id = cards.languageCardId;
  }
  // After the language's printing, so a printing asked for wins.
  if (cards.swapped) set.card_id = cards.swapped.id;
  take('purchase_price', update.purchase_price);
  take('sealed_unit_id', update.sealed_unit_id);
  if (move.writes) Object.assign(set, move.target);
  take('list_type', update.list_type);
  take('is_trade', update.is_trade);
  take('favorite', update.favorite);
  Object.assign(set, update.flags);
  take('game', update.game);
  take('notes', update.notes);
  take('added_at', update.added_at);
  if (update.grading) {
    set.grader = update.grading.grader;
    set.grade = update.grading.grade;
    set.cert_number = update.grading.cert;
  }
  if (update.market_value !== undefined) {
    const typed = update.market_value !== null;
    set.market_value = update.market_value;
    set.market_value_source = typed ? 'manual' : null;
    set.market_value_at = typed ? SQL_NOW : null;
  }
  return set;
}

// Writes the columns and returns the copy as it is now.
async function writeColumns(id, userId, row, set) {
  const columns = Object.keys(set);
  if (!columns.length) return row;
  const assignments = columns.map(c => `${c} = ${set[c] === SQL_NOW ? 'CURRENT_TIMESTAMP' : '?'}`);
  await db.run(
    `UPDATE collection SET ${assignments.join(', ')} WHERE id = ? AND user_id = ?`,
    [...columns.map(c => set[c]).filter(value => value !== SQL_NOW), id, userId]
  );
  return db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [id, userId]);
}

async function resort(userId, locationId, compartmentId) {
  const loc = await db.get(`SELECT sort_order, foil_sorting FROM locations WHERE id = ? AND user_id = ?`, [locationId, userId]);
  if (loc) await rebalanceCompartmentByScheme(db, compartmentId, loc.sort_order, loc.foil_sorting);
}

// Whether a copy that keeps its slot has a new value its container may sort by:
// date added, finish, language or favorites first.
function changesSortKey(row, update) {
  return (update.added_at !== undefined && update.added_at !== row.added_at)
    || (update.printing !== undefined && update.printing !== row.printing)
    || (update.language !== undefined && update.language !== row.language)
    || (update.favorite !== undefined && update.favorite !== Number(row.favorite || 0));
}

// The compartments whose order the edit disturbed, as [locationId, compartmentId].
function compartmentsToResort(row, update, cards, move) {
  const list = [];
  if (move.isMoving) {
    const { location_id: locationId, compartment_id: compartmentId } = move.target;
    if (compartmentId && locationId) list.push([locationId, compartmentId]);
    if (row.compartment_id && row.compartment_id !== compartmentId) list.push([row.location_id, row.compartment_id]);
  } else if (row.compartment_id && row.location_id && (cards.swapped || changesSortKey(row, update))) {
    // A new printing is a new set and number in the same slot.
    list.push([row.location_id, row.compartment_id]);
  }
  return list;
}

// Quantity is how many copies the user says they own, and in the stacked
// collection view that is the total across the rows of the tile, not this row
// alone. So the whole stack is reconciled to it, up or down: the tile's rows when
// the popup named them, else the identical rows. Copies past the room their
// compartment has go to Unsorted, and unplaced_copies says how many.
async function setQuantity(id, userId, quantity, tile) {
  if (quantity === null) return { unplaced_copies: 0, trash_batch: null, added_batch: null };
  const reconciled = tile
    ? await setTileQuantity(db, userId, id, quantity, tile.ids)
    : await reconcileIdenticalRows(db, userId, id, quantity);
  if (reconciled.change !== 0) {
    const row = await db.get(`SELECT compartment_id, location_id FROM collection WHERE id = ? AND user_id = ?`, [id, userId]);
    if (row && row.compartment_id && row.location_id) await resort(userId, row.location_id, row.compartment_id);
  }
  return {
    stack_entry_ids: tile ? reconciled.ids : undefined,
    unplaced_copies: reconciled.unplaced || 0,
    // Copies a lower quantity sent to the trash, and the batch of copies a higher
    // one made: what an Undo restores or takes away again.
    trash_batch: reconciled.trash_batch || null,
    added_batch: reconciled.history_batch || null,
  };
}

// The edit in the copy's history, as one batch an Undo can put back. A quantity
// change records its own copies (reconcileStack). Null when nothing changed.
async function recordEdit(userId, row, after, others = []) {
  const changes = diff(row, after, HISTORY_FIELDS);
  const fields = Object.keys(changes);
  if (!fields.length) return null;
  const batchId = newBatchId();
  const event = fields.every(f => PLACEMENT_FIELDS.includes(f)) ? 'moved' : 'edited';
  await recordEvents(userId, [{ entry_id: row.id, card_id: after.card_id, event, changes }, ...others], { batchId });
  return batchId;
}

// A copy taken out of its box: what sharing the box's price again changed for the cards
// still in it goes in the same history batch.
async function leaveBox(row, userId) {
  const inIt = () => db.all(`SELECT id, card_id, purchase_price, box_share FROM collection WHERE sealed_unit_id = ? AND user_id = ?`, [row.sealed_unit_id, userId]);
  const before = await inIt();
  await giveBackShares([row.id], [row.sealed_unit_id], userId);
  const now = new Map((await inIt()).map(copy => [copy.id, copy]));
  return before.map(copy => ({ entry_id: copy.id, card_id: copy.card_id, event: 'edited', changes: diff(copy, now.get(copy.id), ['purchase_price', 'box_share']) }))
    .filter(event => Object.keys(event.changes).length);
}

// The whole edit, inside one transaction: where the copy goes, the checks on what
// it links to, the update, the re-sorting and the quantity land together or not
// at all, and no other request can file into the slot this one chose before it is
// written. The copy is read again, as it is now.
async function writeUpdate(id, userId, update, cards) {
  const row = await findEntry(id, userId);
  const move = await planMove(row, update, userId);
  const tile = await readTile(row, update, userId);
  await checkSealedLink(id, row, update.sealed_unit_id, userId);
  await checkCert(id, update.grading, userId);

  // Put on another page by hand: a plan it filled goes with it.
  if (!move.isMoving && move.writes && move.target.compartment_id && move.target.compartment_id !== row.compartment_id) {
    await exchangePlans(userId, { compartment_id: row.compartment_id, pocket: pocketOf(row.position) },
      { compartment_id: move.target.compartment_id, pocket: pocketOf(move.target.position) }, { leaving: [row.id] });
  }
  let after = await writeColumns(id, userId, row, columnsToWrite(row, update, cards, move));
  let others = [];
  if (row.sealed_unit_id != null && after.sealed_unit_id == null) {
    others = await leaveBox(row, userId);
    after = await findEntry(id, userId);
  }
  for (const [locationId, compartmentId] of compartmentsToResort(row, update, cards, move)) {
    await resort(userId, locationId, compartmentId);
  }
  if (cards.swapped) await recordPrice(cards.swapped.id, cards.swapped.price_trend);
  if (after.card_id !== row.card_id) await syncDecksFor(userId, [row.id], [after.card_id]);
  const copies = await setQuantity(id, userId, update.quantity, tile);
  // The copy's place once the containers were renumbered: an Undo only moves a
  // copy that is still where the history says this put it.
  const placed = await db.get(`SELECT location_id, compartment_id, position FROM collection WHERE id = ? AND user_id = ?`, [id, userId]);
  const historyBatch = await recordEdit(userId, row, { ...after, ...placed }, others);

  return {
    history_batch: historyBatch,
    message: 'Card saved',
    placement: move.isMoving && move.target.compartment_id ? await describePlacement(db, id, userId) : null,
    container_full: !!move.full,
    rule_rejected: !!move.rejected,
    ...copies,
  };
}

const updateEntry = route({ error: "Couldn't save the card", code: 'update_failed' }, async (req, res) => {
  const { id } = req.params;
  const userId = req.user.id;
  const entry = await findEntry(id, userId);
  const { toWishlist: wanted, update } = readUpdate(req.body, entry);
  if (wanted) return res.json(await toWishlist(entry, userId));
  const cards = await lookupCards(update, entry, req.user);
  res.json(await db.withTransaction(() => writeUpdate(id, userId, update, cards)));
});

module.exports = { updateEntry };
