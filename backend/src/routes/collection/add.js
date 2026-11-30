// Adding cards. addCardToCollection is the one path every add takes — the
// single add, the bulk add, and the sealed-unit opener in routes/sealed.js —
// so one card and two hundred travel exactly the same way.
const db = require('../../db');
const tcgdexApi = require('../../tcgdexApi');
const cardApi = require('../../utils/cardApi');
const games = require('../../utils/games');
const { recordPrice, copyValue, valuationOf } = require('../../utils/priceHelpers');
const { recordEvents } = require('../../utils/collectionHistory');
const { rebalanceCompartments } = require('../../utils/compartmentSort');
const { placeCopies, describePlacement } = require('../../utils/collectionHelpers');
const { readQuantity } = require('../../utils/requestBounds');
const { wantCards } = require('../../utils/defaultWishlist');
const { AddCardError, GRADERS, CONDITIONS, PRINTINGS, COPY_FLAGS, LIST_TYPES, readPurchasePrice, ownsSealedUnit, printingAllowed } = require('./shared');

// The provider-facing half of an add: hydrate a thin cached row, fetch an
// uncached card, swap to the printing in `language`, learn its English name.
// Every one of these may make an HTTP request, so a caller that adds cards
// inside a write transaction (opening a sealed unit) runs this first, outside
// the transaction, and passes the result in as `resolvedCard`.
async function resolveCardForAdd(user, { card_id, game = 'pokemon', language = 'English' }) {
  if (!card_id) throw new AddCardError(400, 'card_id is required');
  // A card matched by a set-scoped scan was cached from a TCGdex set brief:
  // name, number and art only. Fill it in before it enters the collection, or it
  // is stored with no price, no marketplace link and a defaulted rarity — which
  // is what it then shows in the inspector forever.
  await cardApi.hydrate(card_id);

  let card = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [card_id]);
  if (!card) {
    card = await cardApi.getCardById(card_id, { game, tcgApiKey: user.tcg_api_key });
    if (!card) {
      throw new AddCardError(404, `Card ID ${card_id} not found.`, 'card_not_found');
    }
  }

  // File the copy against the printing it actually IS. The card was picked in
  // whatever language the search ran in, but `language` is set separately — Quick
  // Add's dropdown, a scan the English catalog answered — so a Japanese copy
  // routinely arrived pointing at the English row, and then showed the English
  // name, art and price in every view. Null (never printed in that language, or a
  // pokemontcg.io id that cannot be localized) keeps the row that was picked.
  let cardId = card_id;
  const localized = await cardApi.printingInLanguage(card, language);
  if (localized) {
    card = localized;
    cardId = localized.id;
  }
  // A localized row can be short an English name (TCGdex publishes only one name
  // per language). Learn it here so the collection stays searchable in English
  // while displaying the name the card is actually printed with.
  card = await tcgdexApi.learnEnglishName(card);
  return { card, cardId };
}

// Everything an add can be refused for without reading anything: the bulk add
// checks each card with it before fetching any of them.
function checkAddBody(body) {
  const {
    card_id,
    quantity = 1,
    condition = 'Near Mint',
    printing = 'Normal',
    list_type = 'collection',
    purchase_price = null,
    grader = 'Raw',
    grade = null,
    cert_number = null,
  } = body;

  if (!card_id) {
    throw new AddCardError(400, 'card_id is required');
  }
  if (typeof card_id !== 'string') {
    throw new AddCardError(400, 'card_id must be a string');
  }
  if (!CONDITIONS.includes(condition)) {
    throw new AddCardError(400, `Invalid condition. One of: ${CONDITIONS.join(', ')}`);
  }
  if (!PRINTINGS.includes(printing)) {
    throw new AddCardError(400, `Invalid printing. One of: ${PRINTINGS.join(', ')}`);
  }
  if (!LIST_TYPES.includes(list_type)) {
    throw new AddCardError(400, `Invalid list_type. One of: ${LIST_TYPES.join(', ')}`);
  }
  const price = readPurchasePrice(purchase_price);
  if (price.error) throw new AddCardError(400, price.error);
  const qty = readQuantity(quantity);
  if (qty.error) throw new AddCardError(400, qty.error);

  // Grading, validated here rather than at the two call sites, so the single add
  // and the bulk add cannot disagree about what a slab is.
  if (!GRADERS.includes(grader)) {
    throw new AddCardError(400, `Invalid grader. One of: ${GRADERS.join(', ')}`);
  }
  const gradeNum = grade == null || grade === '' ? null : Number(grade);
  if (gradeNum != null && !(gradeNum > 0 && gradeNum <= 10)) {
    throw new AddCardError(400, 'grade must be between 0 and 10');
  }
  const cert = cert_number ? String(cert_number).trim() : null;
  // A raw card has no grade and no cert by definition. Silently keeping either
  // would leave a row that reads as raw in one column and graded in another, and
  // every downstream check would then depend on which column it happened to read.
  const isGraded = grader !== 'Raw';
  return {
    qty: qty.value,
    // null: the add named no price paid, so the owner's default applies (below).
    purchasePrice: price.value,
    certValue: isGraded ? cert : null,
    gradeValue: isGraded ? gradeNum : null,
    flags: Object.fromEntries(COPY_FLAGS.map(flag => [flag, body[flag] ? 1 : 0])),
  };
}

// What a copy added without a price paid is recorded as having cost: nothing, or
// (the owner's default, users.default_price_paid) what the copy is worth the day
// it is added, so its gain starts at zero instead of at its whole value. Never for
// a copy opened from a sealed unit, whose cost is the unit's, shared out when it
// is linked (utils/sealedCostAllocation).
function defaultPricePaid(user, card, copy) {
  if (copy.sealed_unit_id != null) return 0;
  if (user && user.default_price_paid != null && !Number(user.default_price_paid)) return 0;
  return copyValue({ ...card, ...copy, market_value: null }, valuationOf(user)) || 0;
}

// A copy is always on the collection: an add that says list_type 'wishlist' wants
// the card rather than holds it, and the routes below send it to the default
// Wishlist instead (wantInstead), never here.
async function addCardToCollection(user, body, { resolvedCard = null } = {}) {
  const {
    card_id,
    condition = 'Near Mint',
    printing = 'Normal',
    language = 'English',
    location_id = null,
    is_trade = 0,
    game = 'pokemon',
    grader = 'Raw',
    sealed_unit_id = null
  } = body;
  const req = { user, body };

  const { qty, purchasePrice, certValue, gradeValue, flags } = checkAddBody(body);

  // Checked before the insert purely for the message: the unique index in db.js is
  // what actually enforces this, and still catches a race between two requests.
  // Without the check the user gets 'Failed to add card' and no idea why.
  if (certValue) {
    const dup = await db.get(
      `SELECT c.id, cc.name FROM collection c JOIN card_cache cc ON cc.id = c.card_id
        WHERE c.user_id = ? AND c.grader = ? AND c.cert_number = ?`,
      [user.id, grader, certValue]
    );
    if (dup) {
      throw new AddCardError(409, `${grader} cert ${certValue} is already in your collection as ${dup.name}.`, 'cert_in_use', { grader, cert: certValue, name: dup.name });
    }
  }

  // Ownership before anything is fetched or written: the unit must be this
  // user's, or the link would expose another user's purchase through
  // GET /collection. 404, like any other id the user cannot see.
  const sealedUnitId = sealed_unit_id == null || sealed_unit_id === '' ? null : Number(sealed_unit_id);
  if (sealedUnitId != null
      && (!Number.isInteger(sealedUnitId) || sealedUnitId < 1 || !(await ownsSealedUnit(sealedUnitId, user.id)))) {
    throw new AddCardError(404, 'Sealed unit not found');
  }

  const { card, cardId } = resolvedCard || await resolveCardForAdd(user, { card_id, game, language });

  // The card's own game, not the request's: the request used to win whenever it
  // named anything but Pokémon, so a client could file a Pokémon card as Magic.
  // It is only a fallback for a row that carries no game, and only for a game
  // the id does not contradict.
  const effectiveGame = (games.isGame(card.game) ? card.game : null)
    || cardApi.gameOf(cardId, req.body.game)
    || games.LEGACY_GAME;
  // A finish the card's game has: a Magic card is never a Reverse Holofoil.
  if (!printingAllowed(effectiveGame, printing)) {
    throw new AddCardError(400, `${printing} is not a finish ${effectiveGame} cards come in.`, 'printing_not_in_game', { printing, game: effectiveGame });
  }
  const paid = purchasePrice != null
    ? purchasePrice
    : defaultPricePaid(user, card, { printing, condition, grader, sealed_unit_id: sealedUnitId, ...flags });

  // Every write below is one transaction, so the copies land together or not at
  // all and each commit is not paid per copy. Inside a bigger write (opening a
  // sealed unit) it is a savepoint in that one.
  return db.withTransaction(async () => {
    if (location_id) {
      const loc = await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [location_id, req.user.id]);
      if (!loc) {
        throw new AddCardError(400, 'Invalid location ID');
      }
    }

    // A cert number names ONE physical slab, so a quantity above 1 is not a
    // request for more of them — it is a mistake that the per-user unique index on
    // (grader, cert_number) would reject on the second insert anyway, after the
    // first had already been written. Collapse it here so the request succeeds with
    // the row the user actually meant.
    const count = certValue ? 1 : qty;
    // Each copy is filed on its own, against the ones before it: copies that do not
    // fit are added to Unsorted rather than all piled into the one slot found for
    // the first.
    const { placements, plan } = await placeCopies({
      locationId: location_id,
      userId: req.user.id,
      copies: Array.from({ length: count }, () => ({ card_id: cardId, printing, language })),
    });

    let lastInsertedId = null;
    let lastPlacedId = null;
    const insertedIds = [];
    for (const place of placements) {
      const result = await db.run(`
        INSERT INTO collection (
          card_id, user_id, quantity, condition, printing, language, purchase_price,
          location_id, compartment_id, position, is_trade, list_type, game,
          grader, grade, cert_number, sealed_unit_id, signed, altered, misprint, proxy
        ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'collection', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        cardId, req.user.id, condition, printing, language, paid,
        place.compartment_id ? (place.location_id ?? location_id) : null, place.compartment_id, place.compartment_id ? place.position : 0,
        is_trade ? 1 : 0, effectiveGame,
        grader, gradeValue, certValue, sealedUnitId, flags.signed, flags.altered, flags.misprint, flags.proxy
      ]);
      lastInsertedId = result.lastID;
      if (place.compartment_id) lastPlacedId = lastInsertedId;
      insertedIds.push(lastInsertedId);
    }

    if (plan) await rebalanceCompartments(db, plan.touched());

    await recordPrice(cardId, card.price_trend);
    await recordEvents(req.user.id, insertedIds.map(entryId => ({
      entry_id: entryId, card_id: cardId, event: sealedUnitId != null ? 'opened' : 'added',
      changes: { printing: [null, printing], condition: [null, condition], purchase_price: [null, paid] },
    })));

    const noRoom = placements.filter(p => p.full).length;
    return {
      message: 'Card added to collection',
      id: lastInsertedId,
      // All rows created by this request, so a caller that added N copies can
      // undo/manage each one individually rather than only the last insert.
      ids: insertedIds,
      placement: lastPlacedId ? await describePlacement(db, lastPlacedId, req.user.id) : null,
      container_full: noRoom > 0,
      rule_rejected: placements.some(p => p.rejected),
      // Copies left in Unsorted because the container had no room for them.
      unplaced: noRoom,
    };
  });
}

// An add asking for list_type 'wishlist' (the API took it before wanted cards
// moved to the Lists feature): the card goes on the default Wishlist, with the
// quantity asked for as the copies wanted, and no collection row is made. The
// answer keeps an add's shape, with no ids since nothing was added.
async function wantInstead(user, body) {
  const { qty } = checkAddBody(body);
  const { cardId } = await resolveCardForAdd(user, body);
  const { missing } = await wantCards(user.id, [{ card_id: cardId, quantity: qty }]);
  if (missing.length) throw new AddCardError(404, `Card ID ${cardId} not found.`, 'card_not_found');
  return { message: 'Card added to your wishlist', wishlisted: true, id: null, ids: [], placement: null, container_full: false, rule_rejected: false, unplaced: 0 };
}

// 3. Add Card to Collection
async function addCard(req, res) {
  try {
    if (req.body && req.body.list_type === 'wishlist') return res.status(200).json(await wantInstead(req.user, req.body));
    res.status(200).json(await addCardToCollection(req.user, req.body));
  } catch (error) {
    if (error instanceof AddCardError) {
      return res.status(error.status).json({ error: error.message, code: error.code, params: error.params });
    }
    console.error(error);
    res.status(500).json({ error: 'Failed to add card', code: 'add_failed' });
  }
}

// 3b. Bulk add: one shared condition/printing/quantity across many cards, so a
// set browse can be added in one action instead of one drawer per card.
const BULK_ADD_MAX = 250;
const BULK_ADD_MAX_COPIES = 10 * BULK_ADD_MAX;
async function bulkAdd(req, res) {
  const { card_ids = [], ...shared } = req.body;
  if (!Array.isArray(card_ids) || card_ids.length === 0) {
    return res.status(400).json({ error: 'card_ids is required' });
  }
  if (!card_ids.every(id => typeof id === 'string' && id)) {
    return res.status(400).json({ error: 'card_ids must be a list of card id strings' });
  }
  if (card_ids.length > BULK_ADD_MAX) {
    return res.status(400).json({ error: `Cannot add more than ${BULK_ADD_MAX} cards at once.` });
  }
  // Every field in `shared` is applied to every card, which a cert number cannot
  // survive: it identifies one slab. Rejected rather than dropped, because silently
  // discarding it would add the cards ungraded and look like it worked.
  if (shared.cert_number) {
    return res.status(400).json({ error: 'A certification number applies to a single card. Add graded cards one at a time.' });
  }
  // Checked once here rather than failing every card the same way, and with the
  // product bounded too: 250 cards at 9,999 each is 2.5 million rows.
  const qty = readQuantity(shared.quantity, { fallback: 1 });
  if (qty.error) return res.status(400).json({ error: qty.error });
  if (card_ids.length * qty.value > BULK_ADD_MAX_COPIES) {
    return res.status(400).json({ error: `That is ${card_ids.length * qty.value} copies. Add at most ${BULK_ADD_MAX_COPIES} at once.` });
  }
  const added = [];
  const failed = [];
  const failure = (card_id, error) => {
    if (!(error instanceof AddCardError)) console.error(error);
    failed.push({ card_id, error: error instanceof AddCardError ? error.message : 'Failed to add card', status: error instanceof AddCardError ? error.status : 500 });
  };
  // Every card is checked and looked up first, outside any transaction: a provider
  // fetch must not hold the one connection. A card refused here is never fetched.
  const ready = [];
  for (const card_id of card_ids) {
    try {
      checkAddBody({ ...shared, card_id });
      ready.push({ card_id, resolvedCard: await resolveCardForAdd(req.user, { card_id, game: shared.game, language: shared.language }) });
    } catch (error) {
      failure(card_id, error);
    }
  }
  // A bulk add to the wishlist (see wantInstead): the cards go on the default
  // Wishlist, and no copies are made.
  if (shared.list_type === 'wishlist') {
    try {
      const { missing } = await db.withTransaction(() => wantCards(req.user.id,
        ready.map(({ resolvedCard }) => ({ card_id: resolvedCard.cardId, quantity: qty.value }))));
      for (const { card_id, resolvedCard } of ready) {
        if (missing.includes(resolvedCard.cardId)) failure(card_id, new AddCardError(404, `Card ID ${card_id} not found.`, 'card_not_found'));
        else added.push({ card_id, id: null });
      }
    } catch (error) {
      console.error('Bulk add to the wishlist failed:', error);
      return res.status(500).json({ error: 'Failed to add cards', code: 'add_failed' });
    }
    return res.status(added.length || !failed.length ? 200 : failed[0].status).json({
      message: `Added ${added.length} card${added.length === 1 ? '' : 's'} to your wishlist.${failed.length ? ` ${failed.length} failed.` : ''}`,
      added: added.length,
      failed,
    });
  }
  // Then every add in one transaction, sequentially — placement resolves against
  // the rows already inserted — and each in its own savepoint, so a card that fails
  // does not take the others with it.
  try {
    await db.withTransaction(async () => {
      for (const { card_id, resolvedCard } of ready) {
        try {
          const result = await addCardToCollection(req.user, { ...shared, card_id }, { resolvedCard });
          added.push({ card_id, id: result.id });
        } catch (error) {
          failure(card_id, error);
        }
      }
    });
  } catch (error) {
    console.error('Bulk add failed:', error);
    return res.status(500).json({ error: 'Failed to add cards', code: 'add_failed' });
  }
  // Nothing added: answer with the failures' own status when they all agree it
  // was the request (a 400 for a bad condition), not a blanket 500.
  const allClient = failed.every(f => f.status < 500);
  res.status(failed.length && !added.length ? (allClient ? failed[0].status : 500) : 200).json({
    message: failed.length
      ? `Added ${added.length} of ${card_ids.length} cards; ${failed.length} failed.`
      : `Added ${added.length} card${added.length === 1 ? '' : 's'}${qty.value > 1 ? ` (x${qty.value} each)` : ''} to collection.`,
    added: added.length,
    failed
  });
}

function register(router) {
  router.post('/collection', addCard);
  router.post('/collection/bulk-add', bulkAdd);
}

module.exports = { register, addCardToCollection, resolveCardForAdd };
