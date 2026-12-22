// PUT /collection/:id's request, read and checked against the copy it edits.
// Nothing here reads or writes the database: everything that can be refused from
// the request alone is, before anything is fetched or written.
const games = require('../../utils/games');
const languages = require('../../utils/languages');
const { readQuantity } = require('../../utils/requestBounds');
const {
  CONDITIONS, PRINTINGS, COPY_FLAGS, LIST_TYPES,
  readPurchasePrice, readAddedAt, readGrading, readMarketValue, printingAllowed,
} = require('./shared');

// A refused edit, with its status and the answer's body. Thrown inside the
// write transaction too, which rolls it back.
class Refusal extends Error {
  constructor(status, body) { super(body.error); this.status = status; this.body = body; }
}
const refuse = (status, error, code, params) => new Refusal(status, { error, code, params });

// A bad number is refused, not rounded into range. Quantity is absolute, not
// additive, and not one of the columns this edit writes: the stack reconcile owns
// that column, so the two can never disagree about how many copies there are.
function readQuantityAsked(raw) {
  const quantity = readQuantity(raw, { fallback: null });
  if (quantity.error) throw refuse(400, quantity.error);
  return quantity.value;
}

// What the copy is, checked in the order the answers have always come in.
function checkDescription({ condition, printing, language, list_type }, entry) {
  if (condition !== undefined && !CONDITIONS.includes(condition)) throw refuse(400, 'Invalid condition');
  if (printing !== undefined && !PRINTINGS.includes(printing)) throw refuse(400, 'Invalid printing');
  // A finish the card's game has, when it changes: a copy already stored with
  // another one (an older install's data) can still be saved as it is.
  if (printing !== undefined && printing !== entry.printing && !printingAllowed(entry.game, printing)) {
    throw refuse(400, `${printing} is not a finish ${entry.game} cards come in.`, 'printing_not_in_game', { printing, game: entry.game });
  }
  if (language !== undefined && language !== entry.language && !languages.LANGUAGES.some(l => l.name === language)) {
    throw refuse(400, 'Invalid language', 'invalid_language');
  }
  // Stored as given, these used to put a copy on a list nothing reads, or under a
  // game nothing groups it with.
  if (list_type !== undefined && !LIST_TYPES.includes(list_type)) {
    throw refuse(400, `Invalid list_type. One of: ${LIST_TYPES.join(', ')}`);
  }
}

// The values that are stored in another form than they are sent in. undefined
// means the request leaves the column alone.
function readValues(body) {
  const { game, purchase_price, added_at, grader, grade, cert_number, market_value, sealed_unit_id } = body;
  const values = {};
  if (game !== undefined && !games.isGame(game)) throw refuse(400, 'Invalid game');
  if (purchase_price !== undefined) {
    const price = readPurchasePrice(purchase_price);
    if (price.error) throw refuse(400, price.error);
    values.purchase_price = price.value;
  }
  // When the copy was added, corrected by its owner: a collection entered long
  // after the cards were bought, or an import that stamped every row today.
  if (added_at !== undefined) {
    const added = readAddedAt(added_at);
    if (added.error) throw refuse(400, added.error, 'invalid_added_at');
    values.added_at = added.value;
  }
  if (grader !== undefined) {
    const grading = readGrading(grader, grade, cert_number);
    // This route has never sent a code for a bad grading.
    if (grading.error) throw refuse(400, grading.error);
    values.grading = grading.value;
  }
  if (market_value !== undefined) {
    const value = readMarketValue(market_value);
    if (value.error) throw refuse(400, value.error, value.code);
    values.market_value = value.value;
  }
  if (sealed_unit_id !== undefined) {
    values.sealed_unit_id = sealed_unit_id === null || sealed_unit_id === '' ? null : Number(sealed_unit_id);
    if (values.sealed_unit_id != null && (!Number.isInteger(values.sealed_unit_id) || values.sealed_unit_id < 1)) {
      throw refuse(404, 'Sealed unit not found');
    }
  }
  return values;
}

// Returns { toWishlist: true }, or { update }: the body with every value checked
// and normalized. Throws a Refusal.
function readUpdate(body, entry) {
  const quantity = readQuantityAsked(body.quantity);
  checkDescription(body, entry);
  // An older app moving this copy to the wishlist. What else the request says is
  // about the copy, which is gone, so it is neither checked nor applied.
  if (body.list_type === 'wishlist') return { toWishlist: true };
  const {
    condition, printing, language, location_id, compartment_id, list_type, is_trade, favorite, game, notes, card_id,
    stack_entry_ids,
  } = body;
  return {
    update: {
      condition, printing, language, location_id, compartment_id, list_type, game, notes, card_id, stack_entry_ids,
      ...readValues(body),
      quantity,
      is_trade: is_trade === undefined ? undefined : (is_trade ? 1 : 0),
      favorite: favorite === undefined ? undefined : (favorite ? 1 : 0),
      // Flags a collector marks a copy with (shared/copyAttributes.mjs COPY_FLAGS).
      flags: Object.fromEntries(COPY_FLAGS.filter(flag => body[flag] !== undefined).map(flag => [flag, body[flag] ? 1 : 0])),
    },
  };
}

module.exports = { readUpdate, Refusal, refuse };
