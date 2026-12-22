// One action over many selected entries: delete, move (bulkMove.js), trade,
// relabel, redate, split a price, add to a deck, link to a sealed unit
// (bulkSealed.js).
const db = require('../../db');
const { validateDeckAddition } = require('../../utils/deckRules');
const { syncDeckAllocation } = require('../../utils/deckAllocation');
const { splitPrice } = require('../../utils/splitPrice');
const { trashEntries } = require('../../utils/collectionTrash');
const { recordEvents, diff, newBatchId } = require('../../utils/collectionHistory');
const { moveCopiesToWishlist, LIST_TYPES, CONDITIONS, PRINTINGS } = require('./shared');
const { applyCopyChanges, EditRefusal } = require('./edit');
const { Refusal, selectOwned, updateOwned, updateEach } = require('./bulkRows');
const { move } = require('./bulkMove');
const { setSealedUnit, linkSealedUnit } = require('./bulkSealed');

// Every action is (ids, value, user) and resolves the answer, or throws a Refusal.

async function addCardsToDeck(deck, ids, userId) {
  const totals = new Map();
  for (const row of await selectOwned(
    `SELECT card_id, SUM(quantity) as total_qty FROM collection c WHERE c.id IN (%IDS%) AND c.user_id = ? GROUP BY card_id`,
    ids, userId
  )) {
    totals.set(row.card_id, (totals.get(row.card_id) || 0) + row.total_qty);
  }

  let added = 0;
  const rejected = [];
  // Into the main deck; the deck builder moves a card to the sideboard.
  for (const [cardId, totalQty] of totals) {
    const existing = await db.get(`SELECT quantity FROM deck_cards WHERE deck_id = ? AND card_id = ? AND board = 'main'`, [deck.id, cardId]);
    const newQty = (existing ? existing.quantity : 0) + totalQty;
    // Enforce deck rules (owned cap + the format's copy limit) so this path
    // can't bypass the limits the deck builder enforces.
    const check = await validateDeckAddition({ deckId: deck.id, userId, cardId, newQty, board: 'main' });
    if (!check.ok) { rejected.push(check.error); continue; }
    await db.run(
      `INSERT INTO deck_cards (deck_id, card_id, board, quantity) VALUES (?, ?, 'main', ?)
       ON CONFLICT(deck_id, card_id, board) DO UPDATE SET quantity = excluded.quantity`,
      [deck.id, cardId, newQty]
    );
    added += totalQty;
  }
  // A deck that is out on the table takes free copies of what was just added.
  if (added && deck.checked_out) await syncDeckAllocation(deck.id, userId);
  return { added, rejected };
}

function deckAnswer({ added, rejected }) {
  const message = rejected.length
    ? (added ? `Added ${added} card(s). ${rejected[0]}` : rejected[0])
    : `Added ${added} card(s) to deck`;
  return { message, affected: added, rejected: rejected.length };
}

async function addToDeck(ids, value, user) {
  const deckId = parseInt(value, 10);
  if (!deckId) throw new Refusal(400, 'Invalid deck_id');
  const deck = await db.get(`SELECT id, checked_out FROM decks WHERE id = ? AND user_id = ?`, [deckId, user.id]);
  if (!deck) throw new Refusal(404, 'Deck not found');
  return deckAnswer(await db.withTransaction(() => addCardsToDeck(deck, ids, user.id)));
}

async function trash(ids, value, user) {
  const { batchId, trashed } = await trashEntries(ids, user.id);
  return { message: `Deleted ${trashed} card(s)`, affected: trashed, trash_batch: batchId };
}

// The actions that only set fields: done by the edit engine (./edit.js), so they
// check each copy's game, re-sort the containers they touch and record a history
// batch (history_batch) an Undo puts back, like every other edit.
function fieldAction(verb, changesFor) {
  return async (ids, value, user) => {
    const result = await applyCopyChanges(user, ids, changesFor(value));
    const skipped = Object.values(result.skipped).reduce((n, v) => n + v, 0);
    // The copies the action applied to, as this answer always counted them: a
    // copy that already had the value is one of them.
    const applied = Math.max(0, result.matched - skipped);
    return {
      message: `${verb} ${applied} card(s)${skipped ? `; ${skipped} skipped` : ''}`,
      affected: applied,
      changed: result.affected,
      skipped: result.skipped,
      history_batch: result.batch_id,
    };
  };
}

// A field action whose value is refused here, before the edit engine reads it,
// and so answered without a code. The lists are the single edit's (./shared),
// which mirror the collection table's CHECK constraints.
function oneOf(allowed, error, action) {
  return async (ids, value, user) => {
    if (!allowed.includes(value)) throw new Refusal(400, error);
    return action(ids, value, user);
  };
}

// Only older apps send this: the current one adds to the Wishlist (lists.js)
// and leaves the copies alone. "Move to wishlist" puts the cards on the
// default Wishlist and the copies in the trash (shared.moveCopiesToWishlist);
// "move to collection" has nothing to do, every copy being in it already.
async function listType(ids, value, user) {
  if (!LIST_TYPES.includes(value)) throw new Refusal(400, 'Invalid list_type');
  if (value === 'wishlist') {
    const { cards, trashed, batchId } = await moveCopiesToWishlist(ids, user.id);
    return {
      message: `Put ${cards} card(s) on your wishlist; ${trashed} cop${trashed === 1 ? 'y' : 'ies'} moved to the trash`,
      affected: trashed, wishlisted: cards, trash_batch: batchId,
    };
  }
  const changes = await db.withTransaction(() => updateOwned('list_type = ?', [value], ids, user.id));
  return { message: `Moved ${changes} card(s) to ${value}`, affected: changes };
}

// Distribute a total price paid (a pack/deck) across the selected entries,
// writing each entry's per-card purchase_price. method 'weighted' splits
// proportional to market value (price_trend); 'equal' splits evenly. Weighted
// falls back to equal when no selected card has a market price.
async function purchaseSplit(ids, value, user) {
  const total = parseFloat(value && value.total);
  const method = value && value.method === 'equal' ? 'equal' : 'weighted';
  if (!(total >= 0)) throw new Refusal(400, 'total must be a non-negative number');
  const rows = await selectOwned(
    `SELECT c.id, c.card_id, c.purchase_price, COALESCE(cc.price_trend, 0) AS price FROM collection c
     LEFT JOIN card_cache cc ON cc.id = c.card_id
     WHERE c.id IN (%IDS%) AND c.user_id = ?`,
    ids, user.id
  );
  if (rows.length === 0) throw new Refusal(400, 'No valid entries');
  const weighted = method === 'weighted' && rows.reduce((s, r) => s + (r.price || 0), 0) > 0;
  const shares = splitPrice(rows.map(r => r.price || 0), total, method);
  const historyBatch = newBatchId();
  await db.withTransaction(async () => {
    await updateEach('purchase_price', new Map(rows.map((r, i) => [r.id, shares[i]])), user.id);
    await recordEvents(user.id, rows.map((r, i) => ({
      entry_id: r.id, card_id: r.card_id, event: 'edited', changes: diff(r, { purchase_price: shares[i] }),
    })).filter(e => Object.keys(e.changes).length), { batchId: historyBatch });
  });
  return { message: `Split $${total.toFixed(2)} across ${rows.length} card(s) (${weighted ? 'by value' : 'evenly'})`, affected: rows.length, history_batch: historyBatch };
}

const ACTIONS = {
  delete: trash,
  move,
  trade: fieldAction('Updated', () => ({ is_trade: true })),
  untrade: fieldAction('Updated', () => ({ is_trade: false })),
  list_type: listType,
  condition: oneOf(CONDITIONS, 'Invalid condition', fieldAction('Set condition on', (value) => ({ condition: value }))),
  printing: oneOf(PRINTINGS, 'Invalid printing', fieldAction('Set printing on', (value) => ({ printing: value }))),
  language: fieldAction('Set language on', (value) => ({ language: value })),
  added_at: fieldAction('Set the date added on', (value) => ({ added_at: value })),
  purchase_split: purchaseSplit,
  add_to_deck: addToDeck,
  set_sealed_unit: setSealedUnit,
  link_sealed_unit: linkSealedUnit,
};
const BULK_ACTIONS = Object.keys(ACTIONS);

// The action and the selection a request names, or a Refusal.
function readRequest({ entry_ids = [], action, value }) {
  if (!Array.isArray(entry_ids) || entry_ids.length === 0) throw new Refusal(400, 'entry_ids is required');
  if (!BULK_ACTIONS.includes(action)) throw new Refusal(400, 'Invalid action');
  const ids = [...new Set(entry_ids.map(n => parseInt(n, 10)).filter(Number.isInteger))];
  if (ids.length === 0) throw new Refusal(400, 'No valid entry_ids');
  return { run: ACTIONS[action], ids, value };
}

async function bulkAction(req, res) {
  try {
    const { run, ids, value } = readRequest(req.body);
    res.json(await run(ids, value, req.user));
  } catch (error) {
    if (error instanceof Refusal) return res.status(error.status).json({ error: error.message });
    if (error instanceof EditRefusal) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error(error);
    res.status(500).json({ error: 'Bulk action failed' });
  }
}

function register(router) {
  router.post('/collection/bulk', bulkAction);
}

module.exports = { register };
