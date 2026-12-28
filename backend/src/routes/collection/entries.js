// One collection entry at a time: list, read, edit, price, delete. Adding lives
// in add.js, placement in placement.js, many-at-once in bulk.js.
const db = require('../../db');
const gradedPrices = require('../../gradedPrices');
const pokeinvestApi = require('../../pokeinvestApi');
const { GRADED_PRICE_PROVIDERS, readGradedPriceProvider } = require('../../../../shared/gradedPriceProviders.mjs');
const { searchLimiter } = require('../../middleware/auth');
const { resolveCardPrice, parseCardRow, copyValue, valuationOf } = require('../../utils/priceHelpers');
const { compartmentLabel, isBinderType } = require('../../utils/compartmentSort');
const { checkedOutAllocation } = require('../../utils/collectionHelpers');
const { trashEntries } = require('../../utils/collectionTrash');
const { updateEntry } = require('./updateEntry');
const { route } = require('../../utils/route');
const { recordEvents, diff, newBatchId } = require('../../utils/collectionHistory');
const { hideDealings } = require('../../members/privacy');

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
//   card_id          the copies of one card, wherever they are.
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

// What CopyList draws, filters and sorts on. The sealed product's name,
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
        cc.game,
        -- Which pocket or row the copy sits in; the container is known by its id.
        c.position,
        cp.idx AS compartment_idx,
        cp.label AS compartment_label`;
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
      ? `${isBinderType(row.location_type) ? 'Page' : 'Row'} ${row.compartment_idx}`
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

const listCollection = route("Couldn't load your collection", async (req, res) => {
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
  if (req.query.card_id !== undefined) {
    filterSql += ` AND c.card_id = ?`;
    filterParams.push(String(req.query.card_id));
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
    ${fields === 'grid' ? 'LEFT JOIN compartments cp ON c.compartment_id = cp.id' : ''}
    ${fields === 'storage' ? '' : COLLECTION_SEALED_JOINS}
    ${slim ? '' : COLLECTION_TRADE_JOINS}
    ${filterSql}
    ORDER BY c.added_at DESC, c.id DESC
    ${paged ? 'LIMIT ? OFFSET ?' : ''}
  `;
  const params = [...(deckCounts ? [req.user.id] : []), ...filterParams, ...(paged ? [limit, offset] : [])];
  const rows = await db.all(query, params);
  // Few pages have a name of their own, and there can be 20,000 rows.
  if (fields === 'grid') for (const row of rows) if (!row.compartment_label) delete row.compartment_label;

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
  res.json(formatCollectionRows(hideDealings(req, rows), alloc, slim, valuationOf(req.user)));
});

// 2a. One entry with every column: what the card popup shows when the grid it
// was opened from loaded only the grid's columns. A plain :id rather than
// Express's :id(\\d+), because the on-device router (embedded/router.js) has no
// inline patterns: anything not a number is passed on to whichever route owns
// that /collection/<word>.
const getEntry = route("Couldn't load the card", async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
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
  if (!row) return res.status(404).json({ error: "That card isn't in your collection anymore" });
  const alloc = await checkedOutAllocation(req.user.id);
  res.json(formatCollectionRows(hideDealings(req, [row]), alloc, false, valuationOf(req.user))[0]);
});

// 2b. Several entries with every column, in the order asked: the card popup on a
// stack reads all of its copies at once to show what they are (finish, condition,
// container, price paid...) and edit some of them. Other users' ids are dropped.
const LOOKUP_MAX = 2000;
const lookupEntries = route("Couldn't load the cards", async (req, res) => {
  const raw = req.body && req.body.entry_ids;
  if (!Array.isArray(raw) || raw.length === 0) return res.status(400).json({ error: 'entry_ids is required' });
  if (raw.length > LOOKUP_MAX) return res.status(400).json({ error: `Look up at most ${LOOKUP_MAX} entries at once` });
  const ids = [...new Set(raw.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))];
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
  res.json(formatCollectionRows(hideDealings(req, rows), alloc, false, valuationOf(req.user)));
});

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
const fetchMarketValue = route("Couldn't load the graded price", async (req, res) => {
  const entry = await db.get(`
    SELECT c.id, c.card_id, c.market_value, c.market_value_source, c.market_value_at, c.grade, c.grader, c.condition, cc.name, cc.set_name, cc.number, cc.game, cc.tcgplayer_product_id,
           cc.price_currency
    FROM collection c JOIN card_cache cc ON cc.id = c.card_id
    WHERE c.id = ? AND c.user_id = ?`, [req.params.id, req.user.id]);
  if (!entry) return res.status(404).json({ error: "That card isn't in your collection anymore", code: 'entry_not_found' });
  const provider = readGradedPriceProvider(req.user.graded_price_provider);
  const graded = !!entry.grader && entry.grader !== 'Raw';
  if (!graded && !GRADED_PRICE_PROVIDERS[provider].pricesRaw) {
    return res.status(400).json({ error: "This copy isn't graded, so it has no graded price" });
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
  // The value in its place may be one the owner typed.
  if (req.sharedWith) {
    const now = await db.get(`SELECT market_value, market_value_source, market_value_at FROM collection WHERE id = ?`, [entry.id]);
    if (now) await recordEvents(req.user.id, [{ entry_id: entry.id, card_id: entry.card_id, event: 'edited', changes: diff(entry, now, Object.keys(now)) }], { batchId: newBatchId() });
  }
  res.json({ market_value: result.price, source: result.source, basis: result.basis, currency: result.currency });
});

// 5. Delete Card from Collection
// Into the trash, so it can be undone (utils/collectionTrash.js). ?trash=0 skips
// the trash, for a client undoing its own add: that copy never existed as far as
// the user is concerned, and listing it in the trash would only be noise. Not for
// somebody helping with the collection: what they take out, its owner can put back.
const deleteEntry = route({ error: "Couldn't delete the card", code: 'delete_failed' }, async (req, res) => {
  const { id } = req.params;
  if (req.query.trash === '0' && !req.sharedWith) {
    const result = await db.run(`DELETE FROM collection WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (result.changes === 0) return res.status(404).json({ error: "That card isn't in your collection anymore", code: 'entry_not_found' });
    return res.json({ message: 'Card deleted' });
  }
  const { batchId, trashed } = await trashEntries([id], req.user.id);
  if (trashed === 0) {
    return res.status(404).json({ error: "That card isn't in your collection anymore", code: 'entry_not_found' });
  }
  res.json({ message: 'Card deleted', trash_batch: batchId });
});

function register(router) {
  router.get('/collection', listCollection);
  router.get('/collection/:id', getEntry);
  router.post('/collection/lookup', lookupEntries);
  router.put('/collection/:id', updateEntry);
  router.post('/collection/:id/market-value/fetch', searchLimiter, fetchMarketValue);
  router.delete('/collection/:id', deleteEntry);
}

module.exports = { register };
