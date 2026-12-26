// Deals with people outside Bindarr: a friend at the league, a shop, someone online.
// A member records what they gave and what they got against a contact they keep, and
// the copies move in their own collection only: given copies go to the trash (so a
// mistaken record loses nothing for 30 days), received ones arrive unsorted and
// traced to the deal (collection.acquired_via_external_item_id).
//
// A sale is a deal too: copies given for money, to a buyer who may be a contact, a
// name typed for that sale, or nobody in particular. Each copy's line records what
// it fetched (sale_price) beside what it cost (purchase_cost); utils/sales.js adds
// them up, for the deal history and the realized gain on the dashboard.
//
// One member's own record, so the phone runs it too (routes/mounts.js): nothing here
// may reach for a Node API outside embedded/aliases.js. What it shares with the
// offers between members is utils/transferAssets.js, including the error codes.
'use strict';

const express = require('express');
const db = require('../db');
const { withTransaction } = require('../db');
const { trashThing } = require('../utils/thingTrash');
const cardApi = require('../utils/cardApi');
const games = require('../utils/games');
const { splitPrice } = require('../utils/splitPrice');
const { resolveCardPrice, recordPrice, copyValue, valuationOf } = require('../utils/priceHelpers');
const { convert, pickUnit } = require('../utils/fx');
const fxRates = require('../fxRates');
const { trashEntries } = require('../utils/collectionTrash');
const { recordEvents } = require('../utils/collectionHistory');
const { realizedGains, saleSummary, backInCollectionSql, cents, money } = require('../utils/sales');
const { resolveCardForAdd } = require('./collection/add');
const { AddCardError, CONDITIONS, PRINTINGS } = require('./collection/shared');
const T = require('../utils/transferAssets');
const { cardEntryJson, sealedEntryJson } = require('../utils/saleEntry');

const DEAL_TYPES = ['gift', 'trade', 'sale'];

const router = express.Router();
router.use('/transfers/external', T.refuseApiKeys);

function optionalText(value, label, maxLength) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw T.invalid(`${label} must be a string of at most ${maxLength} characters`);
  }
  return value.trim() || null;
}

// The day a sale was made, for one written down later. Null is now. Kept as noon UTC, which
// is that same day nearly everywhere; tomorrow is allowed, as it is that already in the east.
function readDay(value, label) {
  if (value == null || value === '') return null;
  const day = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? new Date(`${value}T12:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) throw T.invalid(`${label} must be a day, as YYYY-MM-DD`);
  if (day.getTime() > Date.now() + 36 * 3600 * 1000) throw T.invalid(`${label} is in the future`);
  return `${value} 12:00:00`;
}

const nameTaken = () => new T.TransferError(409, 'name_taken', 'You already have a contact with that name');

// A member's contact names are unique, ignoring case (the unique index is on
// user_id, name COLLATE NOCASE). Looked up before the write, so a taken name is a
// 409 whatever SQLite is underneath. `exceptId`: the contact being renamed.
async function assertContactNameFree(userId, name, exceptId = null) {
  const taken = await db.get(
    `SELECT id FROM external_contacts
      WHERE user_id = ? AND name = ? COLLATE NOCASE${exceptId == null ? '' : ' AND id != ?'}`,
    exceptId == null ? [userId, name] : [userId, name, exceptId]
  );
  if (taken) throw nameTaken();
}

// The index refusing a write all the same. Read from the message, not the code:
// node-sqlite3 sets code SQLITE_CONSTRAINT, but the phone's SQLite plugin rejects
// with a bare message (Android: "Run: " + the SQLite message) and no code at all,
// which made a taken name a 500 there.
function refuseDuplicateContact(error) {
  const message = String((error && error.message) || '');
  if (/UNIQUE constraint failed/i.test(message) && /external_contacts\b/.test(message)) throw nameTaken();
  throw error;
}

// Every game the registry knows (utils/games): absent means the legacy game, an
// unknown one is refused rather than guessed.
function readGame(value) {
  const game = games.parseGame(value);
  if (!game) throw T.invalid(`game must be one of: ${games.VALUES.join(', ')}`);
  return game;
}

function parseReceivedItems(items) {
  if (!Array.isArray(items) || items.length > T.MAX_ENTRIES) {
    throw T.invalid(`received_items must be an array of at most ${T.MAX_ENTRIES} entries`);
  }
  const parsed = items.map(item => {
    if (!item || !['card', 'sealed'].includes(item.type)) {
      throw T.invalid('received_items entries must have type card or sealed');
    }
    const quantity = T.positiveInt(item.quantity ?? 1, 'received item quantity');
    const game = readGame(item.game);
    if (item.type === 'card') {
      const cardId = optionalText(item.card_id, 'card_id', 200);
      if (!cardId) throw T.invalid('card_id is required for received cards');
      // The collection's own lists (routes/collection/shared.js), which mirror its
      // CHECK constraints.
      const condition = item.condition || 'Near Mint';
      const printing = item.printing || 'Normal';
      if (!CONDITIONS.includes(condition)) throw T.invalid(`Invalid condition. One of: ${CONDITIONS.join(', ')}`);
      if (!PRINTINGS.includes(printing)) throw T.invalid(`Invalid printing. One of: ${PRINTINGS.join(', ')}`);
      return {
        type: 'card',
        card_id: cardId,
        quantity,
        game,
        condition,
        printing,
        language: optionalText(item.language || 'English', 'language', 40) || 'English',
      };
    }

    const productName = optionalText(item.product_name, 'product_name', 200);
    if (!productName) throw T.invalid('product_name is required for received sealed products');
    return {
      type: 'sealed',
      product_id: item.product_id == null || item.product_id === ''
        ? null
        : T.positiveInt(item.product_id, 'product_id'),
      product_name: productName,
      set_name: optionalText(item.set_name, 'set_name', 200),
      sealed_type: optionalText(item.sealed_type, 'sealed_type', 80),
      game,
      image_url: optionalText(item.image_url, 'image_url', 1000),
      origin_product_name: optionalText(item.origin_product_name, 'origin_product_name', 200),
      origin_unit_number: item.origin_unit_number == null || item.origin_unit_number === ''
        ? null
        : T.positiveInt(item.origin_unit_number, 'origin_unit_number'),
      quantity,
    };
  });
  if (parsed.reduce((sum, item) => sum + item.quantity, 0) > T.MAX_COPIES) {
    throw T.invalid(`received_items cannot contain more than ${T.MAX_COPIES} copies`);
  }
  return parsed;
}

// An amount typed for a sale, in the owner's display currency (no currency is
// stored with it, as none is with a price paid): a number from 0 to a billion,
// kept to the cent.
const MAX_AMOUNT = 1e9;
function readAmount(value, label) {
  const parsed = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_AMOUNT) {
    throw T.invalid(`${label} must be a number from 0 to ${MAX_AMOUNT}`);
  }
  return money(cents(parsed));
}

const present = (value) => value != null && value !== '';

// How a sale is priced: `sale_price` on every given item (what each of its copies
// fetched), or one `sale_total` for the whole sale, split across the copies by what
// they are worth. Never both, so nothing has to decide which of the two wins. Only
// a sale has prices. `rawItems` is the request's given_items, in the order
// T.parseItems read them.
function readSalePricing(type, rawItems, saleTotal) {
  const priced = rawItems.map(item => !!item && present(item.sale_price));
  if (type !== 'sale') {
    if (present(saleTotal) || priced.some(Boolean)) throw T.invalid('Only a sale has a sale_total or sale prices');
    return null;
  }
  if (present(saleTotal)) {
    if (priced.some(Boolean)) throw T.invalid('Give every item a sale_price, or the sale a sale_total, not both');
    return { total: readAmount(saleTotal, 'sale_total') };
  }
  if (!rawItems.length || !priced.every(Boolean)) {
    throw T.invalid('A sale needs a sale_price on every given item, or a sale_total');
  }
  return { each: rawItems.map(item => readAmount(item.sale_price, 'sale_price')) };
}

// What each copy of a sale fetched, by asset (T.assetKey) in the order its copies
// are recorded. Prices given per item follow the items as listed, so an entry named
// twice keeps each line's price for its own copies. A total is split across the
// copies by what each is worth to its owner (copyValue: by condition when they value
// that way, nothing for a proxy) or, for a sealed unit, its market value; splitPrice
// falls back to an even split when nothing has a value. Values quoted in different
// currencies are compared at the day's rate where one is known.
async function salePrices(user, assets, items, pricing) {
  const prices = new Map();
  if (pricing.each) {
    items.forEach((item, index) => {
      const key = T.assetKey(item.type, item.id);
      if (!prices.has(key)) prices.set(key, []);
      for (let copy = 0; copy < item.quantity; copy++) prices.get(key).push(pricing.each[index]);
    });
    return prices;
  }

  const valuation = valuationOf(user);
  const copies = [];
  for (const asset of assets) {
    const value = asset.item_type === 'card'
      ? { amount: copyValue(asset.row, valuation), currency: asset.row.price_currency || 'USD' }
      : { amount: asset.market_value, currency: 'USD' };
    for (let copy = 0; copy < asset.quantity; copy++) copies.push({ asset, value });
  }
  const fx = await fxRates.latestRates();
  const unit = pickUnit(new Set(copies.filter(c => c.value.amount > 0).map(c => c.value.currency)), 'USD', fx);
  const weight = ({ amount, currency }) => (unit ? convert(amount, currency, unit, fx) ?? amount : amount);
  const shares = splitPrice(copies.map(c => weight(c.value)), pricing.total);
  copies.forEach(({ asset }, index) => {
    const key = assetKeyOf(asset);
    if (!prices.has(key)) prices.set(key, []);
    prices.get(key).push(shares[index]);
  });
  return prices;
}

const assetKeyOf = (asset) => T.assetKey(asset.item_type,
  asset.item_type === 'card' ? asset.source_collection_id : asset.source_sealed_unit_id);

// The cards received, resolved the way every add resolves one (routes/collection/add
// resolveCardForAdd: hydrate, fetch if uncached, the printing in the copy's
// language). It may reach a provider, so it runs before the write transaction.
async function resolveReceivedCards(user, items) {
  const resolved = new Map();
  for (const item of items) {
    if (item.type !== 'card') continue;
    const key = JSON.stringify([item.card_id, item.game, item.language]);
    if (!resolved.has(key)) {
      let found;
      try {
        found = await resolveCardForAdd(user, { card_id: item.card_id, game: item.game, language: item.language });
      } catch (error) {
        if (error instanceof AddCardError) {
          throw new T.TransferError(error.status, error.status === 404 ? 'not_found' : 'invalid', error.message);
        }
        throw error;
      }
      const { card, cardId } = found;
      // The card's own game, as addCardToCollection decides it.
      const game = (games.isGame(card.game) ? card.game : null) || cardApi.gameOf(cardId, item.game) || games.LEGACY_GAME;
      resolved.set(key, { card, cardId, game });
    }
    item.resolved = resolved.get(key);
  }
}

// `quantity` of an entry's copies as an entry of their own, so they can go to the
// trash without the rest. The entry keeps the others, and any deck that holds them.
async function splitOff(entryId, quantity, userId) {
  const row = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [entryId, userId]);
  const columns = Object.keys(row).filter(column => column !== 'id');
  const copy = await db.run(
    `INSERT INTO collection (${columns.map(column => `"${column}"`).join(', ')})
     VALUES (${T.holes(columns)})`,
    columns.map(column => (column === 'quantity' ? quantity : row[column]))
  );
  await db.run(`UPDATE collection SET quantity = quantity - ? WHERE id = ? AND user_id = ?`, [quantity, entryId, userId]);
  return copy.lastID;
}

// `rawGiven` is the request's given_items as sent, for a sale's prices on them;
// `buyerName`, a sale's buyer typed for that sale alone, when no contact is named.
// `contactName` instead of contactId: that contact, made if there is none. `also` runs last
// in the same transaction, with the new entries of the received cards in order.
async function saveExternalTransaction(user, {
  contactId, contactName = null, buyerName, type, message, givenItems, receivedItems, rawGiven, saleTotal, completedAt = null, also = null,
}) {
  if (!DEAL_TYPES.includes(type)) throw T.invalid(`transaction_type must be one of: ${DEAL_TYPES.join(', ')}`);
  if (type === 'trade' && (!givenItems.length || !receivedItems.length)) {
    throw T.invalid('A trade must include items both given and received');
  }
  if (type === 'gift' && (givenItems.length > 0) === (receivedItems.length > 0)) {
    throw T.invalid('A gift must be either given or received, not both');
  }
  if (type === 'sale' && (!givenItems.length || receivedItems.length)) {
    throw T.invalid('A sale has items given and none received');
  }
  const pricing = readSalePricing(type, rawGiven, saleTotal);
  // Only a sale may name no contact.
  if (contactId != null) {
    const knownContact = await db.get(`SELECT id FROM external_contacts WHERE id = ? AND user_id = ?`, [contactId, user.id]);
    if (!knownContact) throw T.notFound("Couldn't find that contact");
  }
  await resolveReceivedCards(user, receivedItems);

  return withTransaction(async () => {
    let contact = { id: null, name: buyerName || '' };
    if (contactName) {
      await db.run(
        `INSERT INTO external_contacts (user_id, name) SELECT ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM external_contacts WHERE user_id = ? AND name = ? COLLATE NOCASE)`,
        [user.id, contactName, user.id, contactName]
      );
      contact = await db.get(`SELECT id, name FROM external_contacts WHERE user_id = ? AND name = ? COLLATE NOCASE`, [user.id, contactName]);
    } else if (contactId != null) {
      contact = await db.get(`SELECT id, name FROM external_contacts WHERE id = ? AND user_id = ?`, [contactId, user.id]);
      if (!contact) throw T.notFound("Couldn't find that contact");
    }

    // What leaves is the member's own, checked the way an offer is: theirs under the
    // claim rule, unopened, and not held by a checked-out deck.
    const given = [];
    for (const item of T.mergeItems(givenItems)) given.push(await T.loadAsset(user.id, item, { asOwner: true }));
    const sold = pricing ? await salePrices(user, given, givenItems, pricing) : null;

    const received = [];
    for (const item of receivedItems) {
      for (let copy = 0; copy < item.quantity; copy++) received.push(item);
    }

    // A gift costs nothing. A trade's received copies share what the given ones cost,
    // weighted by market value (splitPrice's default); one unknown cost makes them
    // unknown. A sale receives nothing.
    let costs;
    if (type !== 'trade') {
      costs = received.map(() => 0);
    } else if (given.some(asset => asset.purchase_cost == null)) {
      costs = received.map(() => null);
    } else {
      const total = given.reduce((sum, asset) => sum + Number(asset.purchase_cost || 0) * asset.quantity, 0);
      costs = splitPrice(received.map(item => (item.type === 'card'
        ? resolveCardPrice({ ...item.resolved.card, printing: item.printing, market_value: null }) || 0
        : 0)), total);
    }

    const warnings = await T.deckWarnings(given
      .filter(asset => asset.item_type === 'card')
      .map(asset => ({ userId: user.id, cardId: asset.row.card_id, name: asset.snapshot.name, quantity: asset.quantity })));

    // The row each card's copies leave as: its whole entry, or those copies split off
    // it. Split before the deal is recorded, so a line names the copies that left
    // (the ones an Undo brings back), not the ones that stay.
    for (const asset of given) {
      if (asset.item_type !== 'card') continue;
      asset.leaving_id = asset.quantity === asset.row.quantity
        ? asset.source_collection_id
        : await splitOff(asset.source_collection_id, asset.quantity, user.id);
    }

    // A sale's total is what its copies fetched, added in cents.
    const saleTotalFetched = sold
      ? money([...sold.values()].flat().reduce((sum, price) => sum + cents(price), 0))
      : null;
    const transaction = await db.run(
      `INSERT INTO external_transactions
         (user_id, contact_id, contact_name_snapshot, transaction_type, message, sale_total, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`,
      [user.id, contact.id, contact.name, type, message, saleTotalFetched, completedAt]
    );
    const transactionId = transaction.lastID;

    // Recorded before the copies leave, while the rows they point at still exist.
    // entry_json keeps the whole copy and its lot for good (utils/saleEntry).
    for (const asset of given) {
      const prices = sold ? sold.get(assetKeyOf(asset)) : null;
      const entryJson = asset.item_type === 'card'
        ? await cardEntryJson(asset.leaving_id, user.id, asset.source_collection_id)
        : await sealedEntryJson(asset.source_sealed_unit_id, asset.row.purchase_id);
      for (let copy = 0; copy < asset.quantity; copy++) {
        await db.run(
          `INSERT INTO external_transaction_items
             (transaction_id, direction, item_type, source_collection_id, source_sealed_unit_id,
              quantity, purchase_cost, sale_price, item_snapshot, entry_json)
           VALUES (?, 'given', ?, ?, ?, 1, ?, ?, ?, ?)`,
          [transactionId, asset.item_type, asset.item_type === 'card' ? asset.leaving_id : null,
            asset.source_sealed_unit_id, asset.purchase_cost, prices ? prices[copy] : null,
            JSON.stringify(asset.snapshot), entryJson]
        );
      }
    }

    // Given cards go to the trash, one batch for the deal, restorable for 30 days
    // (utils/collectionTrash); their history says sold for a sale and traded for the
    // rest. A sealed unit has no trash: it leaves its purchase.
    const leaving = [];
    for (const asset of given) {
      if (asset.item_type === 'card') {
        leaving.push(asset.leaving_id);
      } else {
        await db.run(`DELETE FROM sealed_units WHERE id = ?`, [asset.source_sealed_unit_id]);
        await db.run(`UPDATE sealed_purchases SET quantity = MAX(0, quantity - 1) WHERE id = ?`, [asset.row.purchase_id]);
      }
    }
    const { batchId } = leaving.length
      ? await trashEntries(leaving, user.id, { event: type === 'sale' ? 'sold' : 'traded' })
      : { batchId: null };

    // Received copies arrive unsorted, each traced to its line of the deal. Where a
    // sealed product came from is the deal itself (GET /sealed/purchases reads it),
    // not English written into its store and notes.
    const prices = new Map();
    const arrived = [];
    for (let index = 0; index < received.length; index++) {
      const item = received[index];
      const receivedCost = costs[index];
      if (item.type === 'card') {
        const { card, cardId, game } = item.resolved;
        const snapshot = {
          card_id: cardId,
          name: card.printed_name || card.name,
          set_name: card.set_name,
          number: card.number,
          rarity: card.rarity,
          image_url: card.image_url,
          game,
          condition: item.condition,
          printing: item.printing,
          language: item.language,
        };
        const copy = await db.run(
          `INSERT INTO collection
             (card_id, user_id, quantity, condition, printing, language, purchase_price,
              location_id, compartment_id, position, game)
           VALUES (?, ?, 1, ?, ?, ?, ?, NULL, NULL, 0, ?)`,
          [cardId, user.id, item.condition, item.printing, item.language, receivedCost, game]
        );
        const line = await db.run(
          `INSERT INTO external_transaction_items
             (transaction_id, direction, item_type, source_collection_id, quantity, received_cost, item_snapshot)
           VALUES (?, 'received', 'card', ?, 1, ?, ?)`,
          [transactionId, copy.lastID, receivedCost, JSON.stringify(snapshot)]
        );
        await db.run(
          `UPDATE collection SET acquired_via_external_item_id = ? WHERE id = ? AND user_id = ?`,
          [line.lastID, copy.lastID, user.id]
        );
        await recordEvents(user.id, [{ entry_id: copy.lastID, card_id: cardId, event: 'received' }]);
        arrived.push(copy.lastID);
        prices.set(cardId, card.price_trend);
      } else {
        const snapshot = {
          product_id: item.product_id,
          product_name: item.product_name,
          set_name: item.set_name,
          sealed_type: item.sealed_type,
          game: item.game,
          image_url: item.image_url,
          origin_product_name: item.origin_product_name,
          origin_unit_number: item.origin_unit_number,
        };
        const purchase = await db.run(
          `INSERT INTO sealed_purchases
             (user_id, product_id, product_name, set_name, sealed_type, game, image_url,
              store, purchase_date, unit_price, quantity, notes, source_product_name,
              source_unit_number)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, DATE('now'), ?, 1, NULL, ?, ?)`,
          [user.id, item.product_id, item.product_name, item.set_name, item.sealed_type,
            item.game, item.image_url, receivedCost, item.origin_product_name, item.origin_unit_number]
        );
        const unit = await db.run(`INSERT INTO sealed_units (purchase_id) VALUES (?)`, [purchase.lastID]);
        await db.run(
          `INSERT INTO external_transaction_items
             (transaction_id, direction, item_type, source_sealed_unit_id, quantity, received_cost, item_snapshot)
           VALUES (?, 'received', 'sealed', ?, 1, ?, ?)`,
          [transactionId, unit.lastID, receivedCost, JSON.stringify(snapshot)]
        );
      }
    }
    for (const [cardId, price] of prices) await recordPrice(cardId, price);
    if (also) await also(arrived);

    return { transactionId, warnings, trashBatch: batchId };
  });
}

// The same for a trade a friend agreed to (friends/trading.js), with items as a request
// would name them. A gift when only one side has any.
const recordDeal = (user, { contactName, message, given, received, also }) => saveExternalTransaction(user, {
  contactName, message, type: given.length && received.length ? 'trade' : 'gift',
  givenItems: T.parseItems(given, 'given_items'), receivedItems: parseReceivedItems(received), rawGiven: [], saleTotal: null, also,
});

const TRANSACTION_SELECT = `
  SELECT id, contact_name_snapshot AS contact_name, transaction_type, message, sale_total, created_at, completed_at
    FROM external_transactions`;

// Deals with their lines, in two queries however many deals (this was one per deal).
// A sale also carries its takings (`sale`, utils/sales saleSummary), and each copy it
// sold says whether it has been brought back since (`returned`). `userId` owns them.
async function hydrateTransactions(transactions, userId) {
  if (transactions.length === 0) return [];
  const rows = [];
  for (const part of T.chunks(transactions.map(transaction => transaction.id))) {
    rows.push(...await db.all(
      `SELECT i.id, i.transaction_id, i.direction, i.item_type, i.quantity, i.purchase_cost, i.received_cost,
              i.sale_price, i.item_snapshot,
              CASE WHEN ${backInCollectionSql('i', '?')} THEN 1 ELSE 0 END AS back_in_collection
         FROM external_transaction_items i WHERE i.transaction_id IN (${T.holes(part)}) ORDER BY i.id`,
      [userId, ...part]
    ));
  }
  const sales = new Set(transactions.filter(transaction => transaction.transaction_type === 'sale').map(transaction => transaction.id));
  const byTransaction = new Map();
  for (const row of rows) {
    const { transaction_id: transactionId, back_in_collection: back, ...item } = row;
    const line = { ...item, item_snapshot: JSON.parse(item.item_snapshot) };
    if (sales.has(transactionId) && item.direction === 'given') line.returned = !!back;
    if (!byTransaction.has(transactionId)) byTransaction.set(transactionId, []);
    byTransaction.get(transactionId).push(line);
  }
  return transactions.map((transaction) => {
    const items = byTransaction.get(transaction.id) || [];
    return sales.has(transaction.id) ? { ...transaction, items, sale: saleSummary(items) } : { ...transaction, items };
  });
}

router.get('/transfers/external/contacts', T.tradeRoute("Couldn't load your contacts", async (req, res) => {
  const contacts = await db.all(
    `SELECT c.id, c.name, c.created_at,
            (SELECT COUNT(*) FROM external_transactions t WHERE t.user_id = c.user_id AND t.contact_id = c.id) AS deals
       FROM external_contacts c WHERE c.user_id = ? ORDER BY c.name COLLATE NOCASE`,
    [req.user.id]
  );
  res.json({ contacts });
}));

// The name check and the write in one transaction, so nothing else on this
// connection can take the name in between; the constraint is the backstop.
router.post('/transfers/external/contacts', T.tradeRoute("Couldn't create the contact", async (req, res) => {
  const name = optionalText(req.body?.name, 'name', 100);
  if (!name) throw T.invalid('name is required');
  const result = await withTransaction(async () => {
    await assertContactNameFree(req.user.id, name);
    return db.run(`INSERT INTO external_contacts (user_id, name) VALUES (?, ?)`, [req.user.id, name])
      .catch(refuseDuplicateContact);
  });
  res.status(201).json({ contact: { id: result.lastID, name } });
}));

router.put('/transfers/external/contacts/:id', T.tradeRoute("Couldn't save the contact", async (req, res) => {
  const id = T.positiveInt(req.params.id, 'contact id');
  const name = optionalText(req.body?.name, 'name', 100);
  if (!name) throw T.invalid('name is required');
  await withTransaction(async () => {
    const contact = await db.get(`SELECT id FROM external_contacts WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (!contact) throw T.notFound("Couldn't find that contact");
    // Its own name in another case is a rename, not a clash.
    await assertContactNameFree(req.user.id, name, id);
    await db.run(`UPDATE external_contacts SET name = ? WHERE id = ? AND user_id = ?`, [name, id, req.user.id])
      .catch(refuseDuplicateContact);
  });
  res.json({ contact: { id, name } });
}));

// The deals keep the name the contact had then (contact_name_snapshot).
router.delete('/transfers/external/contacts/:id', T.tradeRoute("Couldn't delete the contact", async (req, res) => {
  const id = T.positiveInt(req.params.id, 'contact id');
  const batch = await trashThing('person', id, req.user.id);
  if (!batch) throw T.notFound("Couldn't find that contact");
  res.json({ message: 'Contact deleted', trash_batch: batch });
}));

// The member's deals, newest first, paged (utils/transferAssets readPage). A deal is
// settled the moment it is recorded, so there is nothing open to carry on page one.
// `type=sale` asks for the sales only, `type=deal` for the trades and gifts.
router.get('/transfers/external', T.tradeRoute("Couldn't load your trades and sales", async (req, res) => {
  const { limit, cursor } = T.readPage(req.query, T.idCursor.parse);
  const { type } = req.query;
  if (type !== undefined && type !== 'sale' && type !== 'deal') throw T.invalid('type must be sale or deal');
  const only = !type ? '' : `AND transaction_type ${type === 'sale' ? '=' : '<>'} 'sale'`;
  const rows = await db.all(
    `${TRANSACTION_SELECT} WHERE user_id = ? ${only} ${cursor ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ?`,
    [req.user.id, ...(cursor ? [cursor.id] : []), limit + 1]
  );
  const { page, nextCursor } = T.pageOf(rows, limit, T.idCursor.make);
  res.json({ transactions: await hydrateTransactions(page, req.user.id), next_cursor: nextCursor });
}));

// The sales in a line: how many there are, and what those since `since` (a UTC time;
// without it, all of them) fetched and gained. A copy brought back is not counted.
router.get('/transfers/external/sales', T.tradeRoute("Couldn't add up the sales", async (req, res) => {
  const { since } = req.query;
  if (since !== undefined && Number.isNaN(Date.parse(since))) throw T.invalid('since must be a time');
  const { sales } = await db.get(`SELECT COUNT(*) AS sales FROM external_transactions WHERE user_id = ? AND transaction_type = 'sale'`, [req.user.id]);
  const { sold, proceeds, gain } = await realizedGains(req.user.id, [], { since: since && new Date(since).toISOString().slice(0, 19).replace('T', ' ') });
  res.json({ sales, sold, proceeds, gain });
}));

// Record a deal. `trash_batch` names the given cards' trash batch, for an Undo
// (POST /api/collection/trash/:batch/restore).
//
// A sale ({ transaction_type: 'sale' }) gives items and receives none. Its buyer is
// optional: contact_id names a saved contact, else contact_name (optional) is kept
// as typed. It is priced by sale_price on every given item (each copy's price) or
// by sale_total, split across the copies by what they are worth (readSalePricing).
// sold_on ('YYYY-MM-DD') is the day it was made, if not today.
router.post('/transfers/external', T.tradeRoute("Couldn't record it", async (req, res) => {
  const type = req.body?.transaction_type;
  const contactId = type === 'sale' && !present(req.body?.contact_id)
    ? null
    : T.positiveInt(req.body?.contact_id, 'contact_id');
  const buyerName = type === 'sale' ? optionalText(req.body?.contact_name, 'contact_name', 100) : null;
  const message = optionalText(req.body?.message, 'message', 1000);
  const givenItems = req.body?.given_items == null || (Array.isArray(req.body.given_items) && !req.body.given_items.length)
    ? []
    : T.parseItems(req.body.given_items, 'given_items', { required: true });
  const receivedItems = parseReceivedItems(req.body?.received_items ?? []);
  const result = await saveExternalTransaction(req.user, {
    contactId,
    buyerName,
    type,
    message,
    givenItems,
    receivedItems,
    rawGiven: givenItems.length ? req.body.given_items : [],
    saleTotal: req.body?.sale_total,
    completedAt: type === 'sale' ? readDay(req.body?.sold_on, 'sold_on') : null,
  });
  const [transaction] = await hydrateTransactions(
    await db.all(`${TRANSACTION_SELECT} WHERE id = ?`, [result.transactionId]),
    req.user.id
  );
  res.status(201).json({ transaction, warnings: result.warnings, trash_batch: result.trashBatch });
}));

module.exports = router;
module.exports.recordDeal = recordDeal;
