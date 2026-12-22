// One collection entry at a time: list, read, edit, price, delete. Adding lives
// in add.js, placement in placement.js, many-at-once in bulk.js.
const db = require('../../db');
const tcgdexApi = require('../../tcgdexApi');
const gradedPrices = require('../../gradedPrices');
const pokeinvestApi = require('../../pokeinvestApi');
const { GRADED_PRICE_PROVIDERS, readGradedPriceProvider } = require('../../../../shared/gradedPriceProviders.mjs');
const cardApi = require('../../utils/cardApi');
const games = require('../../utils/games');
const { searchLimiter } = require('../../middleware/auth');
const { resolveCardPrice, parseCardRow, recordPrice, copyValue, valuationOf } = require('../../utils/priceHelpers');
const { recordEvents, diff, newBatchId } = require('../../utils/collectionHistory');
const { compartmentLabel, rebalanceCompartmentByScheme } = require('../../utils/compartmentSort');
const { checkedOutAllocation, resolveCompartmentAndPosition, describePlacement, reconcileIdenticalRows, setTileQuantity, tileMembers, ownedLocation, ownedCompartment } = require('../../utils/collectionHelpers');
const { readQuantity } = require('../../utils/requestBounds');
const { trashEntries } = require('../../utils/collectionTrash');
const { conflictingSealedLinks, GRADERS, CONDITIONS, PRINTINGS, COPY_FLAGS, LIST_TYPES, moveCopiesToWishlist, readPurchasePrice, readAddedAt, ownsSealedUnit, cardIdForLanguage, printingAllowed } = require('./shared');

// A refusal decided inside updateEntry's transaction: thrown so the transaction
// rolls back, answered with its own status and body.
class Refusal extends Error {
  constructor(status, body) { super(body.error); this.status = status; this.body = body; }
}

// A copy's tags, as a comma-separated list of tag ids (formatCollectionRows turns
// it into an array). The primary key (collection_id, tag_id) answers it per row.
const TAG_IDS_SQL = `(SELECT group_concat(ct.tag_id) FROM collection_tags ct WHERE ct.collection_id = c.id)`;

// 2. Get User's Collection
//
// One row per physical entry, newest first. Optional knobs exist for the
// collection grid and Storage, which at 20,000 rows spent seconds downloading
// and parsing a response they mostly did not draw:
//
//   fields=grid      only the columns a tile, the grid's filters and its sort
//                    read: no notes, slab cert, marketplace links, container
//                    labels or purchase details. The card popup asks for the
//                    full row when it opens (GET /collection/:id).
//   fields=storage   what Storage draws a container and its Unsorted queue with:
//                    the grid's card columns less rules text and sealed links,
//                    plus where a copy sits (compartment_id, location_id,
//                    position) and what was paid for it.
//   location_id      one container's copies (its id), or `none`: the copies in
//                    no container, Storage's Unsorted queue.
//   limit, offset    one page, with the unpaged total in X-Total-Count. Order is
//                    added_at DESC then id DESC, so rows added in the same second
//                    (a bulk add) still have one fixed order, and consecutive
//                    pages never repeat or skip a row.
//
// Without any, the response is what it always was: every row, every column.
// The checkout guide still reads one compartment that way.
const COLLECTION_FULL_COLUMNS = `
        c.id as entry_id,
        c.card_id,
        c.quantity,
        c.condition,
        c.printing,
        c.language,
        c.purchase_price,
        c.compartment_id,
        c.position,
        c.added_at,
        c.is_trade,
        c.favorite,
        c.list_type,
        c.notes,
        c.grader,
        c.grade,
        c.cert_number,
        c.market_value,
        c.market_value_source,
        c.market_value_at,
        c.signed, c.altered, c.misprint, c.proxy,
        ${TAG_IDS_SQL} AS tag_ids,
        su.id AS sealed_unit_id,
        c.acquired_via_transfer_item_id,
        c.acquired_via_historical_trade_item_id,
        c.acquired_via_external_item_id,
        acquired_transfer.id AS acquired_transfer_id,
        acquired_transfer.transfer_type AS acquired_transfer_type,
        acquired_transfer.completed_at AS acquired_transfer_completed_at,
        -- The partner's name now, or as it was then if their account is gone.
        COALESCE(transfer_partner.username, CASE
          WHEN acquired_transfer.proposer_id = c.user_id THEN acquired_transfer.recipient_name
          ELSE acquired_transfer.proposer_name
        END) AS acquired_transfer_partner,
        external_item.id AS acquired_external_transaction_item_id,
        external_transaction.id AS acquired_external_transaction_id,
        external_transaction.transaction_type AS acquired_external_transaction_type,
        external_transaction.contact_name_snapshot AS acquired_external_contact,
        external_transaction.completed_at AS acquired_external_completed_at,
        historical_trade.id AS acquired_historical_trade_id,
        historical_trade.completed_at AS acquired_historical_trade_completed_at,
        COALESCE(historical_partner.username, CASE
          WHEN historical_trade.creator_id = c.user_id THEN historical_trade.recipient_name
          ELSE historical_trade.creator_name
        END) AS acquired_historical_trade_partner,
        sp.id AS sealed_purchase_id,
        sp.product_id AS sealed_product_id,
        sp.product_name AS sealed_product_name,
        sp.set_name AS sealed_product_set_name,
        sp.sealed_type AS sealed_product_type,
        sp.game AS sealed_product_game,
        sp.image_url AS sealed_product_image_url,
        sp.store AS sealed_product_store,
        sp.purchase_date AS sealed_product_date,
        sp.unit_price AS sealed_product_unit_price,
        sp.quantity AS sealed_product_quantity,
        sp.notes AS sealed_product_notes,
        sp.expected_packs AS sealed_product_expected_packs,
        sp.expected_cards AS sealed_product_expected_cards,
        sp.contents_note AS sealed_product_contents_note,
        sp.market_value AS sealed_product_market_value,
        sp.market_value_source AS sealed_product_market_value_source,
        sp.market_value_at AS sealed_product_market_value_at,
        su.opened_at AS sealed_unit_opened_at,
        CASE WHEN su.id IS NULL THEN NULL ELSE (SELECT COUNT(*) FROM sealed_units unit_order
          WHERE unit_order.purchase_id = su.purchase_id AND unit_order.id <= su.id) END AS sealed_unit_number,
        cc.name,
        -- The localized name for a non-English printing, so every view that
        -- renders a collection card can show it as the card actually reads.
        cc.printed_name,
        cc.supertype,
        cc.subtypes,
        cc.types,
        cc.cmc,
        cc.color_identity,
        cc.rarity,
        cc.set_id,
        cc.set_name,
        cc.number,
        cc.image_url, cc.orientation, cc.attributes, cc.card_text, cc.artist,
        cc.image_url_back,
        -- Magic rules text, for filtering the collection in Scryfall syntax.
        cc.type_line,
        cc.oracle_text,
        cc.mana_cost,
        cc.power,
        cc.toughness,
        cc.loyalty,
        cc.keywords,
        cc.price_trend,
        cc.price_normal,
        cc.price_holofoil,
        cc.price_reverse_holofoil,
        cc.price_1st_edition,
        cc.price_etched,
        cc.price_currency,
        cc.price_source,
        cc.game,
        cc.tcgplayer_url,
        cc.cardmarket_url,
        cc.tcgplayer_product_id,
        l.id as location_id,
        l.name as location_name,
        l.type as location_type,
        cp.idx as compartment_idx,
        cp.label as compartment_label,
        cp.capacity as compartment_capacity`;

// What CollectionList draws, filters and sorts on. The sealed product's name,
// store and date stay because the "linked sealed purchase" filter labels its
// options with them. market_value and the per-printing prices are read only to
// resolve price_trend, and are dropped from the response afterwards.
const COLLECTION_GRID_COLUMNS = `
        c.id as entry_id,
        c.card_id,
        c.quantity,
        c.condition,
        c.printing,
        c.language,
        c.location_id,
        c.added_at,
        c.is_trade,
        c.favorite,
        c.list_type,
        c.grader,
        c.grade,
        c.market_value,
        -- What the table view, the gain filters and the notes search read.
        c.purchase_price,
        c.notes,
        c.signed, c.altered, c.misprint, c.proxy,
        ${TAG_IDS_SQL} AS tag_ids,
        su.id AS sealed_unit_id,
        sp.product_name AS sealed_product_name,
        sp.store AS sealed_product_store,
        sp.purchase_date AS sealed_product_date,
        CASE WHEN su.id IS NULL THEN NULL ELSE (SELECT COUNT(*) FROM sealed_units unit_order
          WHERE unit_order.purchase_id = su.purchase_id AND unit_order.id <= su.id) END AS sealed_unit_number,
        cc.name,
        cc.printed_name,
        cc.supertype,
        cc.subtypes,
        cc.types,
        cc.cmc,
        cc.color_identity,
        cc.rarity,
        cc.set_id,
        cc.set_name,
        cc.number,
        cc.image_url,
        -- A Riftbound battlefield is drawn on its side (CardImage reads it).
        cc.orientation,
        cc.attributes,
        -- What the Scryfall-syntax search box matches the loaded rows against.
        cc.type_line,
        cc.oracle_text,
        cc.mana_cost,
        cc.power,
        cc.toughness,
        cc.loyalty,
        cc.keywords,
        cc.price_trend,
        cc.price_normal,
        cc.price_holofoil,
        cc.price_reverse_holofoil,
        cc.price_1st_edition,
        cc.price_etched,
        cc.price_currency,
        cc.game`;
const GRID_PRICE_INPUTS = ['price_normal', 'price_holofoil', 'price_reverse_holofoil', 'price_1st_edition', 'price_etched'];
// What Storage draws, files and sorts by: the grid's card columns less the ones
// only the grid's Scryfall-syntax search and sealed filter read (rules text,
// stats, the sealed link), plus the slot a copy sits in and the "paid" its
// focused card shows (CompartmentView). The card popup reads the full row.
const COLLECTION_STORAGE_COLUMNS = `
        c.id as entry_id,
        c.card_id,
        c.quantity,
        c.condition,
        c.printing,
        c.language,
        c.location_id,
        c.compartment_id,
        c.position,
        c.added_at,
        c.is_trade,
        c.favorite,
        c.list_type,
        c.grader,
        c.grade,
        c.purchase_price,
        c.market_value,
        c.signed, c.altered, c.misprint, c.proxy,
        ${TAG_IDS_SQL} AS tag_ids,
        cc.name,
        cc.printed_name,
        cc.supertype,
        cc.subtypes,
        cc.types,
        cc.cmc,
        cc.color_identity,
        cc.rarity,
        cc.set_id,
        cc.set_name,
        cc.number,
        cc.image_url,
        cc.orientation,
        cc.price_trend,
        cc.price_normal,
        cc.price_holofoil,
        cc.price_reverse_holofoil,
        cc.price_1st_edition,
        cc.price_etched,
        cc.price_currency,
        cc.game`;
const COLUMN_SETS = { grid: COLLECTION_GRID_COLUMNS, storage: COLLECTION_STORAGE_COLUMNS };

// Owner-scoped: every write checks that a link names the user's own unit, but
// the read does not rely on that. A row pointing at another user's unit gets no
// sealed details at all, not that user's. "Own" is the rule the writes apply
// (utils/sealedOwnership OWNED_UNIT_WHERE): the unit's claimant, else the buyer.
// Requiring the buyer here gave a card from a unit this user had claimed no
// sealed link at all, so the link picker offered it as unlinked.
const COLLECTION_SEALED_JOINS = `
      LEFT JOIN sealed_units su ON su.id = c.sealed_unit_id
        AND EXISTS (SELECT 1 FROM sealed_purchases owner
                     WHERE owner.id = su.purchase_id
                       AND COALESCE(su.claimed_by_user_id, owner.user_id) = c.user_id)
      LEFT JOIN sealed_purchases sp ON sp.id = su.purchase_id`;

// Where a copy came from: a transfer between members, a deal with someone outside
// Bindarr, or a trade recorded after the fact. Each is the acquired_via_* column the
// hand-over wrote on the copy (indexed), and only ever the copy owner's own history.
const COLLECTION_TRADE_JOINS = `
      LEFT JOIN user_transfer_items acquired_transfer_item
        ON acquired_transfer_item.id = c.acquired_via_transfer_item_id
       AND acquired_transfer_item.to_user_id = c.user_id
      LEFT JOIN user_transfers acquired_transfer
        ON acquired_transfer.id = acquired_transfer_item.transfer_id
      LEFT JOIN users transfer_partner
        ON transfer_partner.id = CASE
          WHEN acquired_transfer.proposer_id = c.user_id THEN acquired_transfer.recipient_id
          ELSE acquired_transfer.proposer_id
        END
      LEFT JOIN external_transaction_items external_item
        ON external_item.id = c.acquired_via_external_item_id AND external_item.direction = 'received'
      LEFT JOIN external_transactions external_transaction
        ON external_transaction.id = external_item.transaction_id
       AND external_transaction.user_id = c.user_id
      LEFT JOIN historical_trade_items historical_trade_item
        ON historical_trade_item.id = c.acquired_via_historical_trade_item_id
       AND historical_trade_item.to_user_id = c.user_id
      LEFT JOIN historical_trades historical_trade
        ON historical_trade.id = historical_trade_item.trade_id
       AND historical_trade.status = 'confirmed'
      LEFT JOIN users historical_partner
        ON historical_partner.id = CASE
          WHEN historical_trade.creator_id = c.user_id THEN historical_trade.recipient_id
          ELSE historical_trade.creator_id
        END`;

const COLLECTION_PAGE_MAX = 5000;

// `price_trend` on a copy is what the copy is worth to its owner (copyValue: by
// condition when they value that way, nothing for a proxy, their own value when
// they set one); `market_price` is its finish's market price as quoted.
function formatCollectionRows(rows, alloc, grid, valuation) {
  return rows.map(row => {
    const card = {
      ...parseCardRow(row),
      market_price: resolveCardPrice({ ...row, market_value: null }),
      price_trend: copyValue(row, valuation),
      checked_out_qty: alloc.get(row.entry_id) || 0,
      tag_ids: row.tag_ids ? String(row.tag_ids).split(',').map(Number) : [],
    };
    if (grid) {
      for (const key of GRID_PRICE_INPUTS) delete card[key];
      return card;
    }
    card.compartment_display_label = row.compartment_id
      ? compartmentLabel({ idx: row.compartment_idx, label: row.compartment_label }, row.location_type)
      : null;
    card.sub_location = row.compartment_id
      ? `${row.location_type === 'Binder' ? 'Page' : 'Row'} ${row.compartment_idx}`
      : '';
    return card;
  });
}

// A non-negative integer from the query string, the fallback when absent, and
// null for anything else (which the caller answers with a 400).
function readPagingInt(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

async function listCollection(req, res) {
  try {
    const listType = req.query.list_type || 'collection';
    const isTrade = req.query.is_trade;
    const compId = req.query.compartment_id;
    const locationId = req.query.location_id;
    const game = req.query.game;
    const fields = req.query.fields;
    if (fields !== undefined && !Object.prototype.hasOwnProperty.call(COLUMN_SETS, fields)) {
      return res.status(400).json({ error: 'fields must be "grid" or "storage" when given' });
    }
    if (locationId !== undefined && locationId !== 'none' && !/^\d+$/.test(String(locationId))) {
      return res.status(400).json({ error: 'location_id must be a container id or "none"' });
    }
    const slim = fields !== undefined;

    const paged = req.query.limit !== undefined || req.query.offset !== undefined;
    const limit = readPagingInt(req.query.limit, COLLECTION_PAGE_MAX);
    const offset = readPagingInt(req.query.offset, 0);
    if (paged && (limit == null || limit < 1 || limit > COLLECTION_PAGE_MAX || offset == null)) {
      return res.status(400).json({ error: `limit must be 1-${COLLECTION_PAGE_MAX} and offset a non-negative integer` });
    }

    let filterSql = `WHERE c.user_id = ? AND c.list_type = ?`;
    const filterParams = [req.user.id, listType];

    if (isTrade !== undefined) {
      filterSql += ` AND c.is_trade = ?`;
      filterParams.push(isTrade === 'true' || isTrade === '1' ? 1 : 0);
    }
    if (compId !== undefined) {
      filterSql += ` AND c.compartment_id = ?`;
      filterParams.push(compId);
    }
    // A container that is not the user's simply holds none of their copies.
    if (locationId === 'none') {
      filterSql += ` AND c.location_id IS NULL`;
    } else if (locationId !== undefined) {
      filterSql += ` AND c.location_id = ?`;
      filterParams.push(Number(locationId));
    }
    // The deck builder has always sent ?game= and been handed every game back.
    // A card cached before multi-game support carries no game, and every one of
    // those is Pokémon, the same default the clients apply to item.game.
    if (game) {
      filterSql += ` AND COALESCE(cc.game, 'pokemon') = ?`;
      filterParams.push(String(game));
    }

    // The grid's "in a deck / in no deck" filter: how many of the user's decks list
    // each card, worked out once per request rather than once per row.
    const deckCounts = fields === 'grid';
    const query = `
      SELECT ${slim ? COLUMN_SETS[fields] : COLLECTION_FULL_COLUMNS}${deckCounts ? ', COALESCE(dk.n, 0) AS deck_count' : ''}
      FROM collection c
      JOIN card_cache cc ON c.card_id = cc.id
      ${deckCounts ? `LEFT JOIN (SELECT dc.card_id, COUNT(DISTINCT dc.deck_id) AS n FROM deck_cards dc
        JOIN decks d ON d.id = dc.deck_id WHERE d.user_id = ? GROUP BY dc.card_id) dk ON dk.card_id = c.card_id` : ''}
      ${slim ? '' : `LEFT JOIN locations l ON c.location_id = l.id
      LEFT JOIN compartments cp ON c.compartment_id = cp.id`}
      ${fields === 'storage' ? '' : COLLECTION_SEALED_JOINS}
      ${slim ? '' : COLLECTION_TRADE_JOINS}
      ${filterSql}
      ORDER BY c.added_at DESC, c.id DESC
      ${paged ? 'LIMIT ? OFFSET ?' : ''}
    `;
    const params = [...(deckCounts ? [req.user.id] : []), ...filterParams, ...(paged ? [limit, offset] : [])];
    const rows = await db.all(query, params);

    if (paged) {
      const counted = await db.get(
        `SELECT COUNT(*) AS n FROM collection c JOIN card_cache cc ON c.card_id = cc.id ${filterSql}`,
        filterParams
      );
      // Header, not the body: a page is still the bare array every caller reads.
      res.set('X-Total-Count', String(counted.n));
      res.set('Access-Control-Expose-Headers', 'X-Total-Count');
    }

    const alloc = await checkedOutAllocation(req.user.id);
    res.json(formatCollectionRows(rows, alloc, slim, valuationOf(req.user)));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch collection' });
  }
}

// 2a. One entry with every column: what the card popup shows when the grid it
// was opened from loaded only the grid's columns. A plain :id rather than
// Express's :id(\\d+), because the on-device router (embedded/router.js) has no
// inline patterns: anything not a number is passed on to whichever route owns
// that /collection/<word>.
async function getEntry(req, res, next) {
  if (!/^\d+$/.test(req.params.id)) return next();
  try {
    const row = await db.get(`
      SELECT ${COLLECTION_FULL_COLUMNS}
      FROM collection c
      JOIN card_cache cc ON c.card_id = cc.id
      LEFT JOIN locations l ON c.location_id = l.id
      LEFT JOIN compartments cp ON c.compartment_id = cp.id
      ${COLLECTION_SEALED_JOINS}
      ${COLLECTION_TRADE_JOINS}
      WHERE c.id = ? AND c.user_id = ?
    `, [req.params.id, req.user.id]);
    if (!row) return res.status(404).json({ error: 'Collection entry not found' });
    const alloc = await checkedOutAllocation(req.user.id);
    res.json(formatCollectionRows([row], alloc, false, valuationOf(req.user))[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch collection entry' });
  }
}

// 2b. Several entries with every column, in the order asked: the card popup on a
// stack reads all of its copies at once to show what they are (finish, condition,
// container, price paid...) and edit some of them. Other users' ids are dropped.
const LOOKUP_MAX = 2000;
async function lookupEntries(req, res) {
  const raw = req.body && req.body.entry_ids;
  if (!Array.isArray(raw) || raw.length === 0) return res.status(400).json({ error: 'entry_ids is required' });
  if (raw.length > LOOKUP_MAX) return res.status(400).json({ error: `Look up at most ${LOOKUP_MAX} entries at once` });
  const ids = [...new Set(raw.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))];
  try {
    const rows = await db.all(`
      SELECT ${COLLECTION_FULL_COLUMNS}
      FROM collection c
      JOIN json_each(?) sel ON sel.value = c.id
      JOIN card_cache cc ON c.card_id = cc.id
      LEFT JOIN locations l ON c.location_id = l.id
      LEFT JOIN compartments cp ON c.compartment_id = cp.id
      ${COLLECTION_SEALED_JOINS}
      ${COLLECTION_TRADE_JOINS}
      WHERE c.user_id = ?
      ORDER BY sel.key
    `, [JSON.stringify(ids), req.user.id]);
    const alloc = await checkedOutAllocation(req.user.id);
    res.json(formatCollectionRows(rows, alloc, false, valuationOf(req.user)));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch collection entries' });
  }
}

// 4. Update Collection Entry
async function updateEntry(req, res) {
  const { id } = req.params;
  const {
    quantity, condition, printing, language, purchase_price,
    location_id, compartment_id, list_type, is_trade, favorite, game, notes,
    grader, grade, cert_number, market_value, card_id, sealed_unit_id, added_at
  } = req.body;
  // Flags a collector marks a copy with (shared/copyAttributes.mjs COPY_FLAGS).
  const flags = Object.fromEntries(COPY_FLAGS.filter(flag => req.body[flag] !== undefined).map(flag => [flag, req.body[flag] ? 1 : 0]));

  try {
    const entry = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (!entry) return res.status(404).json({ error: 'Collection entry not found', code: 'entry_not_found' });

    // Everything that can be refused without reading anything, before anything is
    // fetched or written. A bad number is refused, not rounded into range.
    //
    // Quantity is absolute, not additive: see the reconcile below. Deliberately
    // NOT part of the UPDATE — the reconcile owns the quantity column so the two
    // can never disagree about how many copies the row stands for.
    const qty = readQuantity(quantity, { fallback: null });
    if (qty.error) return res.status(400).json({ error: qty.error });
    const requestedQty = qty.value;
    if (condition !== undefined && !CONDITIONS.includes(condition)) return res.status(400).json({ error: 'Invalid condition' });
    if (printing !== undefined && !PRINTINGS.includes(printing)) return res.status(400).json({ error: 'Invalid printing' });
    // A finish the card's game has, when it changes: a copy already stored with
    // another one (an older install's data) can still be saved as it is.
    if (printing !== undefined && printing !== entry.printing && !printingAllowed(entry.game, printing)) {
      return res.status(400).json({ error: `${printing} is not a finish ${entry.game} cards come in.`, code: 'printing_not_in_game', params: { printing, game: entry.game } });
    }
    // Stored as given, these used to put a copy on a list nothing reads, or under a
    // game nothing groups it with.
    if (list_type !== undefined && !LIST_TYPES.includes(list_type)) {
      return res.status(400).json({ error: `Invalid list_type. One of: ${LIST_TYPES.join(', ')}` });
    }
    // An older app moving this copy to the wishlist: the card goes on the default
    // Wishlist and the copy to the trash (shared.moveCopiesToWishlist). What else
    // the request says is about the copy, which is gone, so it is not applied.
    if (list_type === 'wishlist') {
      const moved = await moveCopiesToWishlist([entry.id], req.user.id);
      if (moved.trashed === 0) return res.status(422).json({ error: 'This card could not be put on your wishlist.', code: 'wishlist_failed' });
      return res.json({ message: 'Card moved to your wishlist', wishlisted: moved.cards, trash_batch: moved.batchId });
    }
    if (game !== undefined && !games.isGame(game)) return res.status(400).json({ error: 'Invalid game' });
    const price = purchase_price === undefined ? null : readPurchasePrice(purchase_price);
    if (price && price.error) return res.status(400).json({ error: price.error });
    // When the copy was added, corrected by its owner: a collection entered long
    // after the cards were bought, or an import that stamped every row today.
    const addedAt = added_at === undefined ? null : readAddedAt(added_at);
    if (addedAt && addedAt.error) return res.status(400).json({ error: addedAt.error, code: 'invalid_added_at' });
    // Grading. The three columns move together on purpose: sending grader:'Raw'
    // must clear the grade and cert in the same statement, or the row keeps a grade
    // it no longer claims to have. Cracking a slab is a real thing people do.
    let grading = null;
    if (grader !== undefined) {
      if (!GRADERS.includes(grader)) return res.status(400).json({ error: `Invalid grader. One of: ${GRADERS.join(', ')}` });
      const raw = grader === 'Raw';
      const g = raw || grade == null || grade === '' ? null : Number(grade);
      if (g != null && !(g > 0 && g <= 10)) return res.status(400).json({ error: 'grade must be between 0 and 10' });
      grading = { grader, grade: g, cert: raw || !cert_number ? null : String(cert_number).trim() };
    }
    // What this copy is worth, typed by the owner. Empty string and null both mean
    // "drop it and go back to the provider price" — the field is a text input, and
    // clearing it has to be possible or a mistyped 10000 is permanent.
    let marketValue;
    if (market_value !== undefined && market_value !== null && market_value !== '') {
      marketValue = Number(market_value);
      if (!Number.isFinite(marketValue) || marketValue < 0) {
        return res.status(400).json({ error: 'market_value must be a number of 0 or more', code: 'invalid_market_value' });
      }
    }
    const unitId = sealed_unit_id === undefined || sealed_unit_id == null || sealed_unit_id === '' ? null : Number(sealed_unit_id);
    if (unitId != null && (!Number.isInteger(unitId) || unitId < 1)) return res.status(404).json({ error: 'Sealed unit not found' });

    // The card provider, before the write transaction: a request to one must not
    // hold the one connection.
    //
    // A language change moves the copy to that language's printing when one exists.
    const languageCardId = language !== undefined && language !== entry.language
      ? await cardIdForLanguage(entry.card_id, language)
      : entry.card_id;
    // Re-file this copy under another printing of the SAME card: a scan or search
    // that found the right card in the wrong set. Same game and same name is the
    // whole invariant — anything else is a different card, which is a delete and
    // an add, not an edit. No merge with copies already on that printing: rows are
    // per copy, and identical rows are summed into one stack by every view, the
    // same way a language switch or a second add lands.
    let swappedCard = null;
    if (card_id !== undefined && card_id !== entry.card_id) {
      const target = String(card_id || '');
      const current = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [entry.card_id]);
      // Same lookup as an add: fill a thin cached row, else fetch and cache it.
      if (target) await cardApi.hydrate(target);
      let next = target && (await db.get(`SELECT * FROM card_cache WHERE id = ?`, [target]));
      if (target && !next) next = await cardApi.getCardById(target, { tcgApiKey: req.user.tcg_api_key });
      if (!next) return res.status(404).json({ error: `Card ID ${target} not found.`, code: 'card_not_found' });
      if ((next.game || cardApi.gameOf(next.id)) !== (entry.game || cardApi.gameOf(entry.card_id))) {
        return res.status(400).json({ error: 'A printing can only be changed to one from the same game.', code: 'printing_other_game' });
      }
      next = await tcgdexApi.learnEnglishName(next);
      const names = (c) => [c && c.name, c && c.printed_name].filter(Boolean).map(n => String(n).trim().toLowerCase());
      if (current && !names(next).some(n => names(current).includes(n))) {
        return res.status(400).json({ error: `${next.name} is a different card. Pick a printing of ${current.name}.` });
      }
      swappedCard = next;
    }

    // Every read and write of the edit in one transaction: where the copy goes,
    // the checks on what it links to, the update, the rebalances and the quantity
    // reconcile land together or not at all, and no other request can file into
    // the slot this one chose before it is written.
    const result = await db.withTransaction(async () => {
      const row = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [id, req.user.id]);
      if (!row) throw new Refusal(404, { error: 'Collection entry not found', code: 'entry_not_found' });

      let isMoving = location_id !== undefined && location_id !== row.location_id;
      let finalCompartmentId = row.compartment_id;
      let finalLocationId = row.location_id;
      let finalPosition = row.position;
      let resolvedFull = false;
      let resolvedRejected = false;

      if (isMoving) {
        if (location_id === null || location_id === '') {
          finalLocationId = null;
          finalCompartmentId = null;
          finalPosition = 0;
        } else {
          if (!(await ownedLocation(location_id, req.user.id))) throw new Refusal(404, { error: 'Location not found' });
          const resolved = await resolveCompartmentAndPosition({
            locationId: location_id,
            userId: req.user.id,
            cardId: row.card_id,
            printing: printing !== undefined ? printing : row.printing,
            language: language !== undefined ? language : row.language
          });
          if (resolved.full) {
            // No room there. The copy stays where it is rather than being pulled
            // out of its slot into Unsorted; container_full says why it did not move.
            resolvedFull = true;
            isMoving = false;
          } else {
            finalCompartmentId = resolved.compartment_id;
            finalLocationId = resolved.compartment_id ? (resolved.location_id ?? location_id) : null;
            finalPosition = resolved.position;
            resolvedRejected = !!resolved.rejected;
          }
        }
      } else if (compartment_id !== undefined) {
        // Goes straight into the row, so it has to be one of the user's own
        // compartments — and the copy takes that compartment's container with it,
        // so location_id can never name a different one.
        const comp = compartment_id === null ? null : await ownedCompartment(compartment_id, req.user.id);
        if (compartment_id !== null && !comp) throw new Refusal(404, { error: 'Compartment not found' });
        finalCompartmentId = comp ? comp.id : null;
        if (comp) finalLocationId = comp.location_id;
      }

      // The copies the quantity covers when it is a stacked tile's (see
      // tileMembers), taken from the row as it is now, before the edit changes it.
      const tile = requestedQty === null ? null : await tileMembers(db, req.user.id, row, req.body.stack_entry_ids);
      if (tile && tile.error) throw new Refusal(400, { error: tile.error });

      const updates = [];
      const params = [];
      if (condition !== undefined) { updates.push('condition = ?'); params.push(condition); }
      if (printing !== undefined) { updates.push('printing = ?'); params.push(printing); }
      if (language !== undefined) {
        updates.push('language = ?');
        params.push(language);
        if (language !== row.language && languageCardId !== row.card_id) {
          updates.push('card_id = ?');
          params.push(languageCardId);
        }
      }
      // Pushed after the language block so an explicit printing wins over the
      // implicit one (rightmost SET wins).
      if (swappedCard) { updates.push('card_id = ?'); params.push(swappedCard.id); }
      if (purchase_price !== undefined) { updates.push('purchase_price = ?'); params.push(price.value); }
      if (sealed_unit_id !== undefined) {
        // Ownership before the link: the unit must be this user's, or the link
        // would expose another user's purchase through GET /collection.
        if (unitId != null && !(await ownsSealedUnit(unitId, req.user.id))) {
          throw new Refusal(404, { error: 'Sealed unit not found' });
        }
        if (unitId != null && unitId !== Number(row.sealed_unit_id)) {
          const conflicts = await conflictingSealedLinks([id], req.user.id, unitId);
          if (conflicts.length) {
            const products = [...new Set(conflicts.map(c => c.product_name))].join(', ');
            throw new Refusal(409, { error: `This card is already linked to another sealed product${products ? ` (${products})` : ''}. Unlink it first before linking to this one.` });
          }
        }
        updates.push('sealed_unit_id = ?');
        params.push(unitId);
      }
      if (isMoving || compartment_id !== undefined) {
        updates.push('location_id = ?', 'compartment_id = ?', 'position = ?');
        params.push(finalLocationId, finalCompartmentId, finalPosition);
      }
      if (list_type !== undefined) { updates.push('list_type = ?'); params.push(list_type); }
      if (is_trade !== undefined) { updates.push('is_trade = ?'); params.push(is_trade ? 1 : 0); }
      if (favorite !== undefined) { updates.push('favorite = ?'); params.push(favorite ? 1 : 0); }
      for (const [flag, value] of Object.entries(flags)) { updates.push(`${flag} = ?`); params.push(value); }
      if (game !== undefined) { updates.push('game = ?'); params.push(game); }
      if (notes !== undefined) { updates.push('notes = ?'); params.push(notes); }
      if (addedAt) { updates.push('added_at = ?'); params.push(addedAt.value); }
      if (grading) {
        if (grading.cert) {
          const dup = await db.get(
            `SELECT id FROM collection WHERE user_id = ? AND grader = ? AND cert_number = ? AND id != ?`,
            [req.user.id, grading.grader, grading.cert, id]
          );
          if (dup) {
            throw new Refusal(409, { error: `${grading.grader} cert ${grading.cert} is already in your collection.`, code: 'cert_in_use', params: { grader: grading.grader, cert: grading.cert } });
          }
        }
        updates.push('grader = ?', 'grade = ?', 'cert_number = ?');
        params.push(grading.grader, grading.grade, grading.cert);
      }
      if (market_value !== undefined) {
        if (marketValue === undefined) {
          updates.push('market_value = ?', 'market_value_source = ?', 'market_value_at = ?');
          params.push(null, null, null);
        } else {
          updates.push('market_value = ?', 'market_value_source = ?', "market_value_at = CURRENT_TIMESTAMP");
          params.push(marketValue, 'manual');
        }
      }

      if (updates.length > 0) {
        params.push(id, req.user.id);
        await db.run(`UPDATE collection SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`, params);
      }
      const after = updates.length ? await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [id, req.user.id]) : row;

      if (isMoving && finalCompartmentId && finalLocationId) {
        const loc = await db.get(`SELECT sort_order, foil_sorting FROM locations WHERE id = ? AND user_id = ?`, [finalLocationId, req.user.id]);
        if (loc) await rebalanceCompartmentByScheme(db, finalCompartmentId, loc.sort_order, loc.foil_sorting);
      }
      if (isMoving && row.compartment_id && row.compartment_id !== finalCompartmentId) {
        const oldLoc = await db.get(`SELECT sort_order, foil_sorting FROM locations WHERE id = ? AND user_id = ?`, [row.location_id, req.user.id]);
        if (oldLoc) await rebalanceCompartmentByScheme(db, row.compartment_id, oldLoc.sort_order, oldLoc.foil_sorting);
      }
      // Same slot, new set and number: a binder sorted by set has to re-sort around it.
      if (swappedCard) {
        await recordPrice(swappedCard.id, swappedCard.price_trend);
        if (!isMoving && row.compartment_id && row.location_id) {
          const loc = await db.get(`SELECT sort_order, foil_sorting FROM locations WHERE id = ? AND user_id = ?`, [row.location_id, req.user.id]);
          if (loc) await rebalanceCompartmentByScheme(db, row.compartment_id, loc.sort_order, loc.foil_sorting);
        }
      }

      // A container can be sorted by date added, finish, language or favourites
      // first, so a copy that stays in its slot with a new one of those has to be
      // re-sorted around too. Printing and language used to be left out, so a
      // binder sorted foils-first kept a copy made foil among the normals.
      const resorts = (addedAt && addedAt.value !== row.added_at)
        || (printing !== undefined && printing !== row.printing)
        || (language !== undefined && language !== row.language)
        || (favorite !== undefined && (favorite ? 1 : 0) !== Number(row.favorite || 0));
      if (resorts && !isMoving && !swappedCard && row.compartment_id && row.location_id) {
        const loc = await db.get(`SELECT sort_order, foil_sorting FROM locations WHERE id = ? AND user_id = ?`, [row.location_id, req.user.id]);
        if (loc) await rebalanceCompartmentByScheme(db, row.compartment_id, loc.sort_order, loc.foil_sorting);
      }

      // Quantity is absolute — it is how many copies the user says they own, and
      // in the stacked collection view the number in the form is the total across
      // the rows of the tile, not this row alone. So reconcile the whole stack to
      // it, up or down: the tile's rows when the popup named them, else the
      // identical rows. It used to only ever insert (quantity - 1) extra rows,
      // which made lowering the number a no-op and made every save duplicate the
      // entry instead of editing it. Copies past the room their compartment has
      // go to Unsorted, and unplaced_copies says how many.
      let tileIds;
      let unplacedCopies = 0;
      let quantityTrash = null;
      let quantityAdded = null;
      if (requestedQty !== null) {
        const reconciled = tile
          ? await setTileQuantity(db, req.user.id, id, requestedQty, tile.ids)
          : await reconcileIdenticalRows(db, req.user.id, id, requestedQty);
        if (tile) tileIds = reconciled.ids;
        unplacedCopies = reconciled.unplaced || 0;
        quantityTrash = reconciled.trash_batch || null;
        quantityAdded = reconciled.history_batch || null;
        if (reconciled.change !== 0) {
          const after = await db.get(`SELECT compartment_id, location_id FROM collection WHERE id = ? AND user_id = ?`, [id, req.user.id]);
          if (after && after.compartment_id && after.location_id) {
            const loc = await db.get(`SELECT sort_order, foil_sorting FROM locations WHERE id = ? AND user_id = ?`, [after.location_id, req.user.id]);
            if (loc) await rebalanceCompartmentByScheme(db, after.compartment_id, loc.sort_order, loc.foil_sorting);
          }
        }
      }

      // The edit in the copy's history, as one batch an Undo can put back. A
      // quantity change records its own copies (reconcileStack).
      const historyBatch = newBatchId();
      const changed = diff(row, after, [
        'condition', 'printing', 'language', 'card_id', 'purchase_price', 'notes', 'is_trade', 'favorite', 'added_at',
        'signed', 'altered', 'misprint', 'proxy', 'grader', 'grade', 'cert_number', 'market_value', 'market_value_source',
        'market_value_at', 'location_id', 'compartment_id', 'position', 'sealed_unit_id',
      ]);
      const placementOnly = Object.keys(changed).every(f => ['location_id', 'compartment_id', 'position'].includes(f));
      if (Object.keys(changed).length) {
        await recordEvents(req.user.id, [{ entry_id: row.id, card_id: after.card_id, event: placementOnly ? 'moved' : 'edited', changes: changed }], { batchId: historyBatch });
      }

      const finalPlacement = isMoving && finalCompartmentId ? await describePlacement(db, id, req.user.id) : null;
      return {
        history_batch: Object.keys(changed).length ? historyBatch : null,
        message: 'Collection entry updated successfully',
        placement: finalPlacement,
        container_full: resolvedFull,
        rule_rejected: resolvedRejected,
        stack_entry_ids: tileIds,
        unplaced_copies: unplacedCopies,
        // Copies a lower quantity sent to the trash, and the batch of copies a higher
        // one made: what an Undo restores or takes away again.
        trash_batch: quantityTrash,
        added_batch: quantityAdded,
      };
    });
    res.json(result);
  } catch (error) {
    if (error instanceof Refusal) return res.status(error.status).json(error.body);
    console.error(error);
    res.status(500).json({ error: 'Failed to update entry', code: 'update_failed' });
  }
}

// 4a. Fetch this copy's value from its owner's price service and store it.
//
// Deliberately one entry per request and never automatic: both services that
// publish slab prices meter their free tier (PokemonPriceTracker per day,
// PokeInvest per month), and a sweep over a collection would spend weeks of it in
// one boot. The button is the budget.
//
// Which service is the owner's choice in Settings (users.graded_price_provider,
// shared/gradedPriceProviders.mjs), each on the owner's own key. PokemonPriceTracker
// prices slabs only; PokeInvest also prices an ungraded copy from what copies in
// its condition sold for.
async function fetchMarketValue(req, res) {
  try {
    const entry = await db.get(`
      SELECT c.id, c.grade, c.grader, c.condition, cc.name, cc.set_name, cc.number, cc.game, cc.tcgplayer_product_id,
             cc.price_currency
      FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.id = ? AND c.user_id = ?`, [req.params.id, req.user.id]);
    if (!entry) return res.status(404).json({ error: 'Collection entry not found', code: 'entry_not_found' });
    const provider = readGradedPriceProvider(req.user.graded_price_provider);
    const graded = !!entry.grader && entry.grader !== 'Raw';
    if (!graded && !GRADED_PRICE_PROVIDERS[provider].pricesRaw) {
      return res.status(400).json({ error: 'This copy is not graded. Graded prices apply to slabs only.' });
    }
    // market_value is read in the card's own currency, so a USD sale price is
    // converted to it here (a 409 when there is no exchange rate yet).
    const currency = entry.price_currency || undefined;

    const result = provider === 'pokeinvest'
      ? await pokeinvestApi.fetchPokeInvestPrice({
        game: entry.game,
        name: entry.name,
        grader: entry.grader,
        grade: entry.grade,
        condition: entry.condition,
        // PokeInvest looks a card up by its TCGplayer product id and nothing else
        // Bindarr has, so a card without one is refused before a call is spent.
        tcgPlayerId: entry.tcgplayer_product_id,
        apiKey: req.user.pokeinvest_api_key,
        currency,
      })
      : await gradedPrices.fetchGradedPrice({
        game: entry.game,
        name: entry.name,
        setName: entry.set_name,
        number: entry.number,
        grader: entry.grader,
        grade: entry.grade,
        // The exact-card lookup: one card returned instead of a page of them, which
        // is the difference between 2 credits and a hundred.
        tcgPlayerId: entry.tcgplayer_product_id,
        apiKey: req.user.graded_price_api_key,
        currency,
      });

    await db.run(
      `UPDATE collection SET market_value = ?, market_value_source = ?, market_value_at = CURRENT_TIMESTAMP
       WHERE id = ? AND user_id = ?`,
      [result.price, result.source, req.params.id, req.user.id]
    );
    res.json({ market_value: result.price, source: result.source, basis: result.basis, currency: result.currency });
  } catch (error) {
    // A refusal from either price module (a GradedPriceError) carries its own
    // status and a message written for the user. Anything else is ours, and its
    // text (a SQLite message, say) is logged, not sent.
    if (error.status) {
      if (error.status >= 500) console.error('graded price fetch failed:', error.message);
      return res.status(error.status).json({ error: error.message || 'Failed to fetch graded price' });
    }
    console.error('graded price fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch graded price' });
  }
}

// 5. Delete Card from Collection
// Into the trash, so it can be undone (utils/collectionTrash.js). ?trash=0 skips
// the trash, for a client undoing its own add: that copy never existed as far as
// the user is concerned, and listing it in the trash would only be noise.
async function deleteEntry(req, res) {
  const { id } = req.params;
  try {
    if (req.query.trash === '0') {
      const result = await db.run(`DELETE FROM collection WHERE id = ? AND user_id = ?`, [id, req.user.id]);
      if (result.changes === 0) return res.status(404).json({ error: 'Collection entry not found', code: 'entry_not_found' });
      return res.json({ message: 'Card removed from collection' });
    }
    const { batchId, trashed } = await trashEntries([id], req.user.id);
    if (trashed === 0) {
      return res.status(404).json({ error: 'Collection entry not found', code: 'entry_not_found' });
    }
    res.json({ message: 'Card removed from collection', trash_batch: batchId });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to remove card', code: 'delete_failed' });
  }
}

function register(router) {
  router.get('/collection', listCollection);
  router.get('/collection/:id', getEntry);
  router.post('/collection/lookup', lookupEntries);
  router.put('/collection/:id', updateEntry);
  router.post('/collection/:id/market-value/fetch', searchLimiter, fetchMarketValue);
  router.delete('/collection/:id', deleteEntry);
}

module.exports = { register };
