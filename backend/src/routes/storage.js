const express = require('express');
const db = require('../db');
const {
  recommendSlot,
  compartmentLabel,
  loadCompartments,
  locationAcceptsCard,
  compartmentAcceptsCard,
  rebalanceCompartmentByScheme,
  rebalanceCompartments,
  FilingPlan,
  planResort,
  writePlacements,
  occupancySql,
  normalizeFixedSlots,
  defaultSortOrder, isBinderType
} = require('../utils/compartmentSort');
const { LOCATION_TYPES, MAX_COMPARTMENTS, defaultCompartmentPlan, normalizeRuleConfig } = require('../utils/collectionHelpers');
const sortSchemes = require('../../../shared/sortSchemes.json');
const { route, Refusal } = require('../utils/route');
const { loadCompartmentOrder, renumberCompartmentOrder } = require('../utils/compartmentOrder');
const { trashRows, trashThing } = require('../utils/thingTrash');
const { copyValueSql, valuationOf } = require('../utils/priceHelpers');
const { roundMoney } = require('../utils/fx');
const { planPutAway } = require('../utils/putAway');
const { placesOf, recordMoved } = require('../utils/collectionHistory');
const games = require('../utils/games');

const router = express.Router();

// Ids per statement: a selection can be the whole collection, and one IN (...) per
// id passed SQLite's limit on bound variables at about 32,000.
const ID_CHUNK = 500;
function chunked(list) {
  const out = [];
  for (let i = 0; i < list.length; i += ID_CHUNK) out.push(list.slice(i, i + ID_CHUNK));
  return out;
}

// Rows written on the shared connection since it opened (SQLite's
// total_changes()). Equal before a plan was read and once the write transaction
// holds the connection means nothing was written in between, so the plan still
// holds. Null when it cannot be read, which callers treat as "changed".
async function writeCount() {
  try {
    const row = await db.get(`SELECT total_changes() AS n`);
    return row ? row.n : null;
  } catch {
    return null;
  }
}

// An order made by hand is nowhere but in the cards' places, and is lost once they are filed
// by another. Somebody helping with the collection leaves it to its owner.
const byHand = (place) => (place.sort_order || 'custom') === 'custom';
function leaveHandOrder(req, place) {
  if (req.sharedWith && byHand(place)) throw new Refusal(403, "Only the collection's owner can do this", 'owner_only');
}

// Unfile these copies: no container, no compartment, Unsorted.
async function unfile(entryIds, userId) {
  const before = await placesOf(userId, entryIds);
  for (const part of chunked(entryIds)) {
    await db.run(
      `UPDATE collection SET location_id = NULL, compartment_id = NULL, position = 0
        WHERE user_id = ? AND id IN (${part.map(() => '?').join(',')})`,
      [userId, ...part]
    );
  }
  await recordMoved(userId, before);
}

// The card rows behind a list of collection entry ids, keyed by id.
//
// One query per chunk of ids. Both batch endpoints below used to run this same
// SELECT once per entry inside their loop — filing 200 cards meant 200 round trips
// to fetch data one statement could return — and they carried two near-identical
// copies of the column list, which had already drifted apart (one aliased entry_id
// and selected image_url, the other did neither).
//
// Callers index this by id so they keep iterating entry_ids in the order the client
// sent: placement is sequential, each card filling the slot the one before it left.
async function loadEntries(entryIds, userId) {
  if (!entryIds.length) return new Map();
  const rows = [];
  for (const part of chunked(entryIds)) {
    rows.push(...await db.all(`
      SELECT c.id, c.id AS entry_id, c.card_id, c.quantity, c.condition, c.grader, c.printing, c.language, c.favorite, c.is_trade, c.list_type, c.added_at,
             cc.name, cc.printed_name, cc.set_id, cc.set_name, cc.number, cc.types, cc.subtypes, cc.supertype, cc.rarity, cc.image_url, cc.orientation, c.grade,
             cc.game, cc.cmc, cc.color_identity,
             cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil
      FROM collection c
      JOIN card_cache cc ON c.card_id = cc.id
      WHERE c.user_id = ? AND c.id IN (${part.map(() => '?').join(',')})
    `, [userId, ...part]));
  }
  for (const r of rows) {
    try { r.types = JSON.parse(r.types || '[]'); } catch { r.types = []; }
  }
  return new Map(rows.map(r => [String(r.id), r]));
}

// What a container may be sorted by: Custom, a named scheme, or a list of
// criteria on fields the sort knows. Anything else was stored as given and then
// sorted by nothing, with no word to the user. Returns the value to store, or
// throws with a client-safe message.
const SORT_FIELDS = ['favorite', 'added_at', 'entry_id', 'name', 'price', 'set', 'number', 'printing', 'type', 'language', 'cmc', 'color_identity', 'color', 'rarity'];
function normalizeSortOrder(value) {
  if (value === 'custom' || (typeof value === 'string' && Object.prototype.hasOwnProperty.call(sortSchemes, value))) return value;
  let criteria = value;
  if (typeof value === 'string' && value.startsWith('[') && value.length <= 4000) {
    try { criteria = JSON.parse(value); } catch { criteria = null; }
  }
  const ok = Array.isArray(criteria) && criteria.length > 0 && criteria.length <= 20 && criteria.every(c =>
    c && typeof c === 'object' && SORT_FIELDS.includes(c.by)
    && (c.dir === undefined || c.dir === 'asc' || c.dir === 'desc')
    && (c.divider === undefined || typeof c.divider === 'boolean'));
  if (!ok) throw new Error(`sort_order must be 'custom', a named sort, or a list of { by, dir } on: ${SORT_FIELDS.join(', ')}`);
  return typeof value === 'string' ? value : JSON.stringify(value);
}
const FOIL_SORTINGS = ['normals_first', 'foils_first'];

async function resolveCompartmentInsertPosition(locationId, beforeId = null, afterId = null, idx = null) {
  const ordered = await loadCompartmentOrder(locationId);
  const asIds = ordered.map(c => c.id);
  if (beforeId !== null && beforeId !== undefined) {
    const pos = asIds.findIndex(id => Number(id) === Number(beforeId));
    if (pos === -1) throw new Refusal(400, 'before_id not found in target binder');
    return { ordered, insertAt: pos };
  }
  if (afterId !== null && afterId !== undefined) {
    const pos = asIds.findIndex(id => Number(id) === Number(afterId));
    if (pos === -1) throw new Refusal(400, 'after_id not found in target binder');
    return { ordered, insertAt: pos + 1 };
  }
  if (idx !== null && idx !== undefined && !Number.isNaN(Number(idx))) {
    const target = Math.max(0, Math.min(ordered.length, Number(idx) - 1));
    return { ordered, insertAt: target };
  }
  return { ordered, insertAt: ordered.length };
}

// 1. Get Storage Locations with Compartment Summaries
router.get('/locations', route("Couldn't load your binders and boxes", async (req, res) => {
  // Subqueries, not a joined SUM: joining compartments to collection fans each
  // compartment row out once per card, which inflated total_capacity by the
  // card count. Correlated aggregates keep each sum independent.
  const locations = await db.all(`
    SELECT l.*,
           (SELECT COUNT(*) FROM compartments WHERE location_id = l.id) as compartment_count,
           (SELECT COALESCE(SUM(capacity), 0) FROM compartments WHERE location_id = l.id) as total_capacity,
           -- Measured against total_capacity, which counts slots: on a stacking
           -- container the duplicates sharing a pocket are one occupant, so
           -- counting cards there would report a nine-pocket page as overfull.
           (SELECT ${occupancySql('l.allow_stacking')}
              FROM collection
              WHERE user_id = l.user_id
                AND compartment_id IN (SELECT id FROM compartments WHERE location_id = l.id)) as total_cards
    FROM locations l
    WHERE l.user_id = ?
  `, [req.user.id]);

  // What each one holds, told apart by game and by the currency its prices are quoted in:
  // the client shows them in the reader's, and amounts of two currencies do not add up.
  const held = await db.all(`
    SELECT c.location_id, COALESCE(cc.game, '${games.LEGACY_GAME}') AS game, COALESCE(cc.price_currency, 'USD') AS currency,
           SUM(COALESCE(c.quantity, 1)) AS copies, SUM(COALESCE(c.quantity, 1) * ${copyValueSql(valuationOf(req.user))}) AS worth
      FROM collection c JOIN card_cache cc ON cc.id = c.card_id
     WHERE c.user_id = ? AND c.location_id IS NOT NULL
     GROUP BY 1, 2, 3
  `, [req.user.id]);
  const byId = new Map(locations.map(l => [l.id, Object.assign(l, { copies: 0, games: {}, worth: {} })]));
  for (const { location_id, game, currency, copies, worth } of held) {
    const l = byId.get(location_id);
    if (!l) continue;
    l.copies += copies;
    l.games[game] = (l.games[game] || 0) + copies;
    if (worth > 0) l.worth[currency] = roundMoney((l.worth[currency] || 0) + worth, currency);
  }
  res.json(locations);
}));

// The cards a put-away is about: the ones named that are in no container, in the order
// named, or every such card of the games asked for (?games=), oldest first.
async function looseEntries(req) {
  const { entry_ids } = req.body || {};
  if (entry_ids !== undefined && !Array.isArray(entry_ids)) throw new Refusal(400, 'entry_ids must be a list');
  const asked = games.asked(req.query);
  if (!asked) throw new Refusal(400, 'Invalid game');
  const loose = await db.all(
    `SELECT c.id FROM collection c JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.location_id IS NULL AND c.list_type = 'collection'
        ${asked.length ? `AND cc.game IN (${asked.map(() => '?').join(',')})` : ''}
      ORDER BY c.added_at, c.id`, [req.user.id, ...asked]);
  const isLoose = new Set(loose.map(row => String(row.id)));
  const ids = entry_ids ? [...new Set(entry_ids.map(String))].filter(id => isLoose.has(id)) : loose.map(row => String(row.id));
  const entries = await loadEntries(ids, req.user.id);
  return ids.map(id => entries.get(id)).filter(Boolean);
}

// What the put-away screen reads of a card: a whole row each made the answer for a
// few thousand loose cards several megabytes.
const SHOWN = ['entry_id', 'card_id', 'name', 'printed_name', 'game', 'language', 'supertype', 'set_id', 'set_name', 'number',
  'image_url', 'orientation', 'printing', 'condition', 'grader', 'grade'];
const shown = ({ entry, recommended, choices }) => ({
  entry: Object.fromEntries(SHOWN.map(key => [key, entry[key]])),
  // Why the place was chosen is for the filing rules, not this screen.
  recommended: recommended && { ...recommended, reason: undefined, label: undefined },
  choices,
});

// 1b. Where the cards that are in no container go, across all of them (utils/putAway).
router.post('/locations/put-away', route("Couldn't work out where the cards go", async (req, res) => {
  const { places } = await planPutAway(db, req.user.id, await looseEntries(req));
  res.json({ cards: places.map(shown), obvious: places.filter(p => p.recommended).length });
}));

// The same, done: every card with an obvious place is filed there, the rest stay.
router.post('/locations/put-away/all', route("Couldn't put the cards away", async (req, res) => {
  const result = await db.withTransaction(async () => {
    const { places, plan } = await planPutAway(db, req.user.id, await looseEntries(req));
    const placements = places.filter(p => p.recommended).map(({ entry, recommended }) => ({
      id: entry.entry_id, location_id: recommended.location_id, compartment_id: recommended.compartment_id, position: recommended.position,
    }));
    const before = await placesOf(req.user.id, placements.map(p => p.id));
    await writePlacements(db, placements, req.user.id);
    await rebalanceCompartments(db, plan.touched());
    await recordMoved(req.user.id, before);
    return { filed: placements.length, total: places.length, entry_ids: placements.map(p => p.id) };
  });
  res.json(result);
}));

const RULE_TYPES = ['any', 'alphabetical_range', 'specific_sets', 'compound'];
// Every game in the registry. This list once named only Pokémon and Magic, so a
// container could not be restricted to Lorcana even though the picker offered it.
const GAME_RESTRICTIONS = ['any', ...require('../utils/games').VALUES];

// Binder page width in pockets. null (or '') means automatic: the client lays the
// page out from its capacity. Capped at 12, wider than any common pocket page, so
// a typo can't store a page drawn one microscopic row of 40 across. Throws on
// anything else so the route answers 400 instead of storing it. The client's
// picker (frontend/src/utils/binderLayout.js) offers the same range.
const MAX_PAGE_COLUMNS = 12;
function normalizePageColumns(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  // Number(true) is 1; a boolean is a client bug, not a width.
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_COLUMNS) {
    throw new Error(`page_columns must be a whole number from 1 to ${MAX_PAGE_COLUMNS}, or null for automatic`);
  }
  return n;
}

router.post('/locations', route("Couldn't create it", async (req, res) => {
  const { name, type, sort_order, foil_sorting = 'normals_first', rule_type = 'any', rule_config, compartmentPlan, game = 'any', fixed_slots, page_columns } = req.body;

  if (!name || !type) {
    return res.status(400).json({ error: 'name and type are required' });
  }
  if (typeof name !== 'string' || !LOCATION_TYPES.includes(type)) {
    return res.status(400).json({ error: `name must be text and type one of: ${LOCATION_TYPES.join(', ')}` });
  }
  if (!RULE_TYPES.includes(rule_type)) {
    return res.status(400).json({ error: 'Invalid rule_type' });
  }
  if (!GAME_RESTRICTIONS.includes(game)) {
    return res.status(400).json({ error: 'Invalid game restriction' });
  }
  if (foil_sorting && !FOIL_SORTINGS.includes(foil_sorting)) {
    return res.status(400).json({ error: `foil_sorting must be one of: ${FOIL_SORTINGS.join(', ')}` });
  }
  let sortOrder;
  try {
    sortOrder = normalizeSortOrder(sort_order ?? defaultSortOrder(type));
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  let ruleConfigJson;
  try {
    ruleConfigJson = normalizeRuleConfig(rule_config);
  } catch {
    return res.status(400).json({ error: 'rule_config must be valid JSON' });
  }
  let fixedSlotsJson;
  try {
    fixedSlotsJson = normalizeFixedSlots(fixed_slots);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  let pageColumns;
  try {
    pageColumns = normalizePageColumns(page_columns) ?? null;
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const plan = compartmentPlan || defaultCompartmentPlan(type);
  const compartmentCount = Math.max(1, parseInt(plan.count, 10) || 1);
  // Every page or row is a row inserted while the transaction below holds the
  // database, so the plan is bounded the way a request body is.
  if (compartmentCount > MAX_COMPARTMENTS) {
    return res.status(400).json({ error: `It can have up to ${MAX_COMPARTMENTS} pages or rows` });
  }
  // The container and its compartments land together or not at all: a failure
  // between the two INSERTs used to leave a container with no pages, which
  // nothing could file into and the name check then refused to recreate.
  const locationId = await db.withTransaction(async () => {
    const existing = await db.get(`SELECT id FROM locations WHERE name = ? AND user_id = ?`, [name, req.user.id]);
    if (existing) return null;

    const result = await db.run(`
      INSERT INTO locations (name, type, sort_order, foil_sorting, rule_type, rule_config, game, fixed_slots, page_columns, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [name, type, sortOrder, foil_sorting || 'normals_first', rule_type, ruleConfigJson, game, fixedSlotsJson, pageColumns, req.user.id]);
    await db.createCompartments(result.lastID, compartmentCount, Math.max(1, parseInt(plan.capacity, 10) || 40));
    return result.lastID;
  });
  if (!locationId) {
    return res.status(400).json({ error: 'You already have a binder or box with that name', code: 'location_name_taken' });
  }

  res.status(200).json({ message: 'Binder or box created', id: locationId });
}));

router.get('/locations/:id', route("Couldn't load this binder or box", async (req, res) => {
  const { id } = req.params;
  const loc = await db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!loc) return res.status(404).json({ error: "Couldn't find that binder or box" });
  res.json(loc);
}));

router.put('/locations/:id', route("Couldn't save it", async (req, res) => {
  const { id } = req.params;
  const { name, type, sort_order, foil_sorting, rule_type, rule_config, game, locked, allow_stacking, fixed_slots, page_columns } = req.body;
  if (type !== undefined && !LOCATION_TYPES.includes(type)) {
    return res.status(400).json({ error: 'Invalid location type' });
  }
  if (rule_type !== undefined && !RULE_TYPES.includes(rule_type)) {
    return res.status(400).json({ error: 'Invalid rule_type' });
  }
  if (game !== undefined && !GAME_RESTRICTIONS.includes(game)) {
    return res.status(400).json({ error: 'Invalid game restriction' });
  }
  if (foil_sorting !== undefined && foil_sorting !== null && !FOIL_SORTINGS.includes(foil_sorting)) {
    return res.status(400).json({ error: `foil_sorting must be one of: ${FOIL_SORTINGS.join(', ')}` });
  }
  let sortOrder;
  try {
    sortOrder = sort_order === undefined || sort_order === null ? sort_order : normalizeSortOrder(sort_order);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  let ruleConfigJson;
  try {
    ruleConfigJson = rule_config !== undefined ? normalizeRuleConfig(rule_config) : undefined;
  } catch {
    return res.status(400).json({ error: 'rule_config must be valid JSON' });
  }
  let fixedSlotsJson;
  try {
    fixedSlotsJson = fixed_slots !== undefined ? normalizeFixedSlots(fixed_slots) : undefined;
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  let pageColumns;
  try {
    pageColumns = normalizePageColumns(page_columns);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  // One transaction from the first read to the last eviction: the old scheme is
  // baked in, the settings change and the copies the new rules refuse leave, or
  // none of it happens.
  const outcome = await db.withTransaction(async () => {
    const loc = await db.get(`SELECT id, type, sort_order, foil_sorting, fixed_slots FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (!loc) return { status: 404, body: { error: "Couldn't find that binder or box" } };
    if (sortOrder != null && sortOrder !== 'custom') leaveHandOrder(req, loc);
    if (fixedSlotsJson !== undefined && (fixedSlotsJson || null) !== (loc.fixed_slots || null)) leaveHandOrder(req, loc);
    // The empty pockets of a binder are part of its order, and a box has none.
    if (type && isBinderType(type) !== isBinderType(loc.type)) leaveHandOrder(req, loc);

    if (name) {
      const dup = await db.get(`SELECT id FROM locations WHERE name = ? AND user_id = ? AND id != ?`, [name, req.user.id, id]);
      if (dup) {
        return { status: 400, body: { error: 'You already have a binder or box with that name', code: 'location_name_taken' } };
      }
    }

    // Switching to Custom: bake the outgoing scheme into stored positions so the
    // manual order starts from the currently-sorted layout instead of stale
    // positions (which would render jumbled). Must run before the UPDATE, while
    // loc.sort_order still holds the old scheme.
    if (sortOrder === 'custom' && loc.sort_order && loc.sort_order !== 'custom') {
      const comps = await db.all(`SELECT id FROM compartments WHERE location_id = ?`, [id]);
      for (const c of comps) {
        await rebalanceCompartmentByScheme(db, c.id, loc.sort_order, foil_sorting || loc.foil_sorting);
      }
    }

    await db.run(`
      UPDATE locations
      SET
        name = COALESCE(?, name),
        type = COALESCE(?, type),
        sort_order = COALESCE(?, sort_order),
        foil_sorting = COALESCE(?, foil_sorting),
        rule_type = COALESCE(?, rule_type),
        rule_config = COALESCE(?, rule_config),
        game = COALESCE(?, game),
        locked = COALESCE(?, locked),
        allow_stacking = COALESCE(?, allow_stacking)
      WHERE id = ? AND user_id = ?
    `, [name, type, sortOrder, foil_sorting, rule_type, ruleConfigJson, game,
        locked === undefined ? null : (locked ? 1 : 0),
        allow_stacking === undefined ? null : (allow_stacking ? 1 : 0),
        id, req.user.id]);
    // Its own statement: null is how the client turns it off, which COALESCE can't express.
    if (fixedSlotsJson !== undefined) {
      await db.run(`UPDATE locations SET fixed_slots = ? WHERE id = ? AND user_id = ?`, [fixedSlotsJson, id, req.user.id]);
    }
    // Same reason: null puts the page back on the automatic layout.
    if (pageColumns !== undefined) {
      await db.run(`UPDATE locations SET page_columns = ? WHERE id = ? AND user_id = ?`, [pageColumns, id, req.user.id]);
    }

    const refused = [];
    if (rule_type !== undefined || rule_config !== undefined || game !== undefined) {
      const updated = await db.get(`SELECT id, rule_type, rule_config, game FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
      const stored = await db.all(`
        SELECT c.id as entry_id, c.printing, c.language, c.favorite, c.is_trade, c.list_type,
               cc.name, cc.printed_name, cc.set_name, cc.number, cc.types, cc.subtypes, cc.rarity, cc.supertype, cc.game,
               cc.price_trend, cc.price_normal, cc.price_holofoil, cc.price_reverse_holofoil, cc.cmc, cc.color_identity
        FROM collection c
        JOIN card_cache cc ON c.card_id = cc.id
        WHERE c.location_id = ? AND c.user_id = ?
      `, [id, req.user.id]);
      for (const entry of stored) {
        entry.printing = entry.printing || 'Normal';
        entry.language = entry.language || 'English';
        try { entry.types = JSON.parse(entry.types || '[]'); } catch { entry.types = []; }
        if (!locationAcceptsCard(updated, entry)) refused.push(entry.entry_id);
      }
      await unfile(refused, req.user.id);
    }
    return { status: 200, body: { message: 'Binder or box saved', evicted: refused.length } };
  });
  res.status(outcome.status).json(outcome.body);
}));

router.delete('/locations/:id', route("Couldn't delete it", async (req, res) => {
  const { id } = req.params;
  const batch = await trashThing('place', id, req.user.id);
  if (!batch) return res.status(404).json({ error: "Couldn't find that binder or box" });
  res.json({ message: 'Binder or box deleted. Its cards are in Unsorted.', trash_batch: batch });
}));

// 6b. Manage Compartments
router.get('/locations/:id/compartments', route("Couldn't load the pages", async (req, res) => {
  const { id } = req.params;
  const loc = await db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!loc) return res.status(404).json({ error: "Couldn't find that binder or box" });
  const compartments = await loadCompartments(db, id, req.user.id);
  res.json(compartments.map(c => ({ ...c, display_label: compartmentLabel(c, loc.type) })));
}));

// Cut a container down to its first `count` pages or rows. The rest go to the trash as
// one batch, and what they held to Unsorted.
router.post('/locations/:id/shrink', route("Couldn't remove those pages", async (req, res) => {
  const { id } = req.params;
  const count = Number((req.body || {}).count);
  if (!Number.isInteger(count) || count < 1) return res.status(400).json({ error: 'count must be a positive integer' });
  const outcome = await db.withTransaction(async () => {
    const loc = await db.get(`SELECT id, name FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (!loc) throw new Refusal(404, "Couldn't find that binder or box");
    const removed = (await loadCompartmentOrder(loc.id)).slice(count);
    if (!removed.length) return { removed: 0, moved: 0, trash_batch: null };
    const { n } = await db.get(
      `SELECT COUNT(*) AS n FROM collection WHERE user_id = ? AND compartment_id IN (SELECT value FROM json_each(?))`,
      [req.user.id, JSON.stringify(removed.map(c => c.id))]
    );
    return { removed: removed.length, moved: n, trash_batch: await trashRows('page', removed, req.user.id, { name: loc.name }) };
  });
  res.json(outcome);
}));

router.post('/locations/:id/compartments', route("Couldn't add the page or row", async (req, res) => {
  const { id } = req.params;
  const { before_id, after_id, idx, capacity } = req.body || {};
  const loc = await db.get(`SELECT id, type FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!loc) return res.status(404).json({ error: "Couldn't find that binder or box" });

  // The order is read inside the transaction it is rewritten in: read before it,
  // two pages added at once could each renumber the pages from an order that no
  // longer held the other.
  const created = await db.withTransaction(async () => {
    const existing = await loadCompartmentOrder(id);
    const defaultCapacity = existing.length > 0 ? existing[existing.length - 1].capacity : defaultCompartmentPlan(loc.type).capacity;
    const targetCapacity = Math.max(1, parseInt(capacity, 10) || defaultCapacity);
    const { insertAt } = await resolveCompartmentInsertPosition(id, before_id, after_id, idx);
    const insertResult = await db.run(`INSERT INTO compartments (location_id, idx, capacity) VALUES (?, ?, ?)`, [id, 1000000, targetCapacity]);
    const newOrder = existing.map(c => c.id);
    newOrder.splice(insertAt, 0, insertResult.lastID);
    await renumberCompartmentOrder(id, newOrder);
    return db.get(`SELECT * FROM compartments WHERE id = ?`, [insertResult.lastID]);
  });

  res.status(201).json({ ...created, display_label: compartmentLabel(created, loc.type) });
}));

router.patch('/compartments/:id/reorder', route("Couldn't move the page or row", async (req, res) => {
  const { id } = req.params;
  const { location_id, idx, before_id, after_id } = req.body || {};
  const current = await db.get(`
    SELECT cp.id, cp.location_id, cp.idx, cp.capacity, cp.locked AS compartment_locked, l.user_id, l.type, l.sort_order, l.rule_type, l.rule_config, l.game, l.allow_stacking, l.locked AS container_locked
    FROM compartments cp
    JOIN locations l ON l.id = cp.location_id
    WHERE cp.id = ? AND l.user_id = ?
  `, [id, req.user.id]);
  if (!current) return res.status(404).json({ error: "Couldn't find that page or row" });
  if (current.compartment_locked || current.container_locked) {
    return res.status(400).json({ error: 'This page is locked. Unlock it first.', code: 'page_locked' });
  }

  const targetLocationId = Number(location_id || current.location_id);
  const targetLocation = await db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [targetLocationId, req.user.id]);
  if (!targetLocation) return res.status(404).json({ error: "Couldn't find that binder or box" });
  if (targetLocation.locked) {
    return res.status(400).json({ error: 'That binder is locked. Unlock it first.', code: 'binder_locked' });
  }

  if (current.location_id !== targetLocationId) {
    if (!byHand(targetLocation) || isBinderType(targetLocation.type) !== isBinderType(current.type)) leaveHandOrder(req, current);
    const cards = await db.all(`
      SELECT c.id as entry_id, c.card_id, c.location_id, c.compartment_id, c.position,
             cc.name, cc.printed_name, cc.set_name, cc.number, cc.types, cc.subtypes,
             cc.rarity, cc.supertype, cc.game, cc.color_identity, cc.cmc
      FROM collection c
      JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.compartment_id = ?
    `, [req.user.id, id]);
    const invalid = [];
    for (const entry of cards) {
      const cardMetadata = { ...entry, types: entry.types ? JSON.parse(entry.types || '[]') : [] };
      if (!locationAcceptsCard(targetLocation, cardMetadata)) {
        invalid.push(entry.name || entry.printed_name || `card ${entry.card_id}`);
      }
    }
    if (invalid.length > 0) {
      const preview = invalid.slice(0, 3).map(name => `"${name}"`).join(', ');
      const suffix = invalid.length > 3 ? '…' : '';
      return res.status(400).json({
        error: `That binder doesn't allow some cards on this page: ${preview}${suffix}. Move them first, or pick another binder.`,
        code: 'page_not_allowed',
      });
    }
  }

  const sourceOrder = (await loadCompartmentOrder(current.location_id)).map(c => c.id).filter(compartmentId => compartmentId !== Number(id));
  const destinationOrder = (await loadCompartmentOrder(targetLocationId)).map(c => c.id).filter(compartmentId => compartmentId !== Number(id));

  let insertAt = destinationOrder.length;
  if (before_id !== null && before_id !== undefined) {
    const beforeId = Number(before_id);
    if (beforeId === Number(id)) return res.json({ message: "It's already there", moved: false });
    const found = destinationOrder.findIndex(compartmentId => Number(compartmentId) === beforeId);
    if (found === -1) return res.status(400).json({ error: 'before_id not found in target binder' });
    insertAt = found;
  } else if (after_id !== null && after_id !== undefined) {
    const afterId = Number(after_id);
    if (afterId === Number(id)) return res.json({ message: "It's already there", moved: false });
    const found = destinationOrder.findIndex(compartmentId => Number(compartmentId) === afterId);
    if (found === -1) return res.status(400).json({ error: 'after_id not found in target binder' });
    insertAt = found + 1;
  } else if (idx !== null && idx !== undefined && !Number.isNaN(Number(idx))) {
    const rawIdx = Number(idx);
    insertAt = Math.max(0, Math.min(destinationOrder.length, rawIdx - 1));
  }

  const targetOrder = [...destinationOrder];
  targetOrder.splice(insertAt, 0, Number(id));

  await db.withTransaction(async () => {
    if (current.location_id !== targetLocationId) {
      // The moved row must not keep its old idx when it crosses into a new
      // binder, otherwise SQLite can reject the location_id update because the
      // destination binder already owns that idx value.
      const tempIdx = 2000000 + Number(id);
      await db.run(`UPDATE compartments SET location_id = ?, idx = ? WHERE id = ? AND location_id = ?`, [targetLocationId, tempIdx, id, current.location_id]);
      // collection.location_id is denormalized off compartment_id, not derived
      // from it — left stale, it still names the source binder, so deleting
      // that binder later evicts cards that actually followed the page here.
      await db.run(`UPDATE collection SET location_id = ? WHERE compartment_id = ? AND user_id = ?`, [targetLocationId, id, req.user.id]);
    }
    if (current.location_id === targetLocationId) {
      await renumberCompartmentOrder(current.location_id, targetOrder);
    } else {
      await renumberCompartmentOrder(current.location_id, sourceOrder);
      await renumberCompartmentOrder(targetLocationId, targetOrder);
    }
  });

  res.json({ message: 'Page or row moved', moved: true, location_id: targetLocationId });
}));

router.put('/locations/:id/compartments/:comp_id', route("Couldn't save the page or row", async (req, res) => {
  const { id, comp_id } = req.params;
  const { label, capacity, rule_config, assignedFilters, locked } = req.body;
  const loc = await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!loc) return res.status(404).json({ error: "Couldn't find that binder or box" });
  // The location check alone does not cover comp_id: the assignment rewrite
  // below keys on comp_id only, so a caller pairing their own location with
  // someone else's compartment id would rewrite that compartment's filters.
  const comp = await db.get(`SELECT id FROM compartments WHERE id = ? AND location_id = ?`, [comp_id, id]);
  if (!comp) return res.status(404).json({ error: "Couldn't find that page or row" });

  let ruleConfigJson;
  if (rule_config !== undefined) {
    try {
      ruleConfigJson = normalizeRuleConfig(rule_config);
    } catch {
      return res.status(400).json({ error: 'rule_config must be valid JSON' });
    }
  }

  const updates = [];
  const params = [];
  if (label !== undefined) { updates.push('label = ?'); params.push(label || null); }
  if (capacity !== undefined) { updates.push('capacity = ?'); params.push(Math.max(1, parseInt(capacity, 10) || 1)); }
  if (rule_config !== undefined) { updates.push('rule_config = ?'); params.push(ruleConfigJson); }
  if (locked !== undefined) { updates.push('locked = ?'); params.push(locked ? 1 : 0); }

  // The settings and the filter list are replaced together: a failure between the
  // DELETE and the INSERTs used to leave the page assigned to nothing.
  await db.withTransaction(async () => {
    if (updates.length > 0) {
      params.push(comp_id, id);
      await db.run(`UPDATE compartments SET ${updates.join(', ')} WHERE id = ? AND location_id = ?`, params);
    }
    if (Array.isArray(assignedFilters)) await replaceFilters(comp_id, assignedFilters);
  });

  res.json({ message: 'Page or row saved' });
}));

router.delete('/locations/:id/compartments/:comp_id', route("Couldn't delete the page or row", async (req, res) => {
  const { id, comp_id } = req.params;
  const loc = await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!loc) return res.status(404).json({ error: "Couldn't find that binder or box" });
  // Same pairing as the PUT above: a compartment id from anywhere else is not found.
  const batch = await deletePage(comp_id, req.user.id, loc.id);
  res.json({ message: 'Page or row deleted. Its cards are in Unsorted.', trash_batch: batch });
}));

// Flat compartment routes (compartment id is globally unique). The storage UI
// edits rows/pages by bare compartment id; resolve the owning location for auth.
async function getOwnedCompartment(compId, userId) {
  return db.get(`
    SELECT cp.*, l.id AS loc_id, l.type AS loc_type, l.sort_order, l.foil_sorting
    FROM compartments cp JOIN locations l ON cp.location_id = l.id
    WHERE cp.id = ? AND l.user_id = ?`, [compId, userId]);
}

// Take a page or row out of its container: to the trash, its cards to Unsorted. Answers
// the batch. A container keeps at least one.
function deletePage(compId, userId, locationId = null) {
  return db.withTransaction(async () => {
    const comp = await db.get(`SELECT * FROM compartments WHERE id = ?`, [compId]);
    const loc = comp && await db.get(`SELECT id, name FROM locations WHERE id = ? AND user_id = ?`, [comp.location_id, userId]);
    if (!loc || (locationId !== null && loc.id !== locationId)) throw new Refusal(404, "Couldn't find that page or row");
    const { n } = await db.get(`SELECT COUNT(*) AS n FROM compartments WHERE location_id = ?`, [loc.id]);
    if (n <= 1) throw new Refusal(400, 'It needs at least one page or row', 'last_compartment');
    return trashRows('page', [comp], userId, { name: loc.name });
  });
}

// The categories a compartment is assigned to, replaced wholesale. Callers run it
// inside their transaction.
async function replaceFilters(compartmentId, filters) {
  await db.run(`DELETE FROM compartment_assignments WHERE compartment_id = ?`, [compartmentId]);
  for (const filterVal of filters) {
    if (filterVal) await db.run(`INSERT OR IGNORE INTO compartment_assignments (compartment_id, filter_value) VALUES (?, ?)`, [compartmentId, filterVal]);
  }
}

router.patch('/compartments/:id', route("Couldn't save the page or row", async (req, res) => {
  const { id } = req.params;
  const updateAll = req.query.updateAll === 'true';
  const { label, capacity, rule_config, locked } = req.body;
  const comp = await getOwnedCompartment(id, req.user.id);
  if (!comp) return res.status(404).json({ error: "Couldn't find that page or row" });

  let ruleConfigJson;
  if (rule_config !== undefined) {
    try { ruleConfigJson = normalizeRuleConfig(rule_config); }
    catch { return res.status(400).json({ error: 'rule_config must be valid JSON' }); }
  }

  // One transaction: the new settings and the evictions they cause land together.
  const evicted = await db.withTransaction(async () => {
    if (capacity !== undefined) {
      const cap = Math.max(1, parseInt(capacity, 10) || 1);
      if (updateAll) await db.run(`UPDATE compartments SET capacity = ? WHERE location_id = ?`, [cap, comp.loc_id]);
      else await db.run(`UPDATE compartments SET capacity = ? WHERE id = ?`, [cap, id]);
    }
    if (label !== undefined) await db.run(`UPDATE compartments SET label = ? WHERE id = ?`, [label || null, id]);
    if (locked !== undefined) await db.run(`UPDATE compartments SET locked = ? WHERE id = ?`, [locked ? 1 : 0, id]);
    if (rule_config !== undefined) await db.run(`UPDATE compartments SET rule_config = ? WHERE id = ?`, [ruleConfigJson, id]);

    // Evict cards this row/page no longer accepts after a rule change.
    if (rule_config === undefined) return 0;
    const cfg = ruleConfigJson ? JSON.parse(ruleConfigJson) : null;
    const compForCheck = { ruleConfig: cfg };
    const stored = await db.all(`
      SELECT c.id AS entry_id, c.printing, c.language,
             cc.name, cc.printed_name, cc.set_name, cc.number, cc.types, cc.subtypes, cc.rarity, cc.supertype, cc.game,
             cc.price_trend, cc.cmc, cc.color_identity
      FROM collection c JOIN card_cache cc ON c.card_id = cc.id
      WHERE c.compartment_id = ? AND c.user_id = ?`, [id, req.user.id]);
    const refused = [];
    for (const entry of stored) {
      try { entry.types = JSON.parse(entry.types || '[]'); } catch { entry.types = []; }
      if (!compartmentAcceptsCard(compForCheck, entry)) refused.push(entry.entry_id);
    }
    await unfile(refused, req.user.id);
    return refused.length;
  });
  res.json({ message: 'Page or row saved', evicted });
}));

router.delete('/compartments/:id', route("Couldn't delete the page or row", async (req, res) => {
  const batch = await deletePage(req.params.id, req.user.id);
  res.json({ message: 'Page or row deleted. Its cards are in Unsorted.', trash_batch: batch });
}));

// Recommendation endpoints
router.post('/locations/:id/recommend', route("Couldn't find a spot for this card", async (req, res) => {
  const { id } = req.params;
  const { entry_id, card_id, printing = 'Normal', language = 'English' } = req.body;
  const location = await db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!location) return res.status(404).json({ error: "Couldn't find that binder or box" });

  // A copy the user has (entry_id) is placed by everything the container may sort by,
  // when it was added or whether it is a favorite included.
  const copy = entry_id != null ? (await loadEntries([entry_id], req.user.id)).get(String(entry_id)) : null;
  if (entry_id != null && !copy) return res.status(404).json({ error: "That card isn't in your collection anymore" });
  const cardMetadata = copy || await db.get(`SELECT name, set_id, set_name, number, types, subtypes, price_trend, price_normal, price_holofoil, price_reverse_holofoil, supertype, rarity, game, cmc, color_identity FROM card_cache WHERE id = ?`, [card_id]);
  if (!cardMetadata) return res.status(404).json({ error: "Couldn't find that card" });
  if (!copy) {
    cardMetadata.card_id = card_id;
    cardMetadata.printing = printing;
    cardMetadata.language = language;
    try { cardMetadata.types = JSON.parse(cardMetadata.types || '[]'); } catch { cardMetadata.types = []; }
  }

  if (!locationAcceptsCard(location, cardMetadata)) {
    return res.json({ rejected: true });
  }

  const recommendation = await recommendSlot(db, location, cardMetadata);
  if (!recommendation) return res.json({ full: true });
  res.json(recommendation);
}));

router.post('/locations/:id/recommend-batch', route("Couldn't find spots for these cards", async (req, res) => {
  const { id } = req.params;
  const { entry_ids = [] } = req.body;
  const location = await db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!location) return res.status(404).json({ error: "Couldn't find that binder or box" });
  if (!Array.isArray(entry_ids) || entry_ids.length === 0) return res.status(400).json({ error: 'entry_ids is required' });

  const recommendations = [];
  const entries = await loadEntries(entry_ids, req.user.id);
  // Each card is recommended against the ones recommended before it, in every
  // container it could overflow into: on a stacking container that is what lets
  // the next copy in this same batch find its twin's pocket.
  const plan = await FilingPlan.open(db, location);

  for (const entryId of entry_ids) {
    const entry = entries.get(String(entryId));
    if (!entry) continue;

    if (!locationAcceptsCard(location, entry)) {
      recommendations.push({ entry, recommended: null, rejected: true });
      continue;
    }

    const recommended = await plan.recommend(entry);
    if (!recommended) {
      recommendations.push({ entry, recommended: null, full: true });
      continue;
    }

    recommendations.push({ entry, recommended });
    plan.commit(entry, recommended);
  }

  res.json(recommendations);
}));

router.post('/locations/:id/apply-all', route("Couldn't put the cards away", async (req, res) => {
  const { id } = req.params;
  const { entry_ids = [] } = req.body;
  const location = await db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  if (!location) return res.status(404).json({ error: "Couldn't find that binder or box" });
  if (!Array.isArray(entry_ids) || entry_ids.length === 0) {
    return res.status(400).json({ error: 'entry_ids is required' });
  }

  // One transaction: the slots chosen cannot be taken by another request before
  // they are written, and the batch lands whole or not at all.
  const filed = await db.withTransaction(async () => {
    const entries = await loadEntries(entry_ids, req.user.id);
    for (const part of req.sharedWith ? chunked([...entries.keys()]) : []) {
      const from = await db.all(
        `SELECT DISTINCT l.id, l.sort_order FROM collection c JOIN locations l ON l.id = c.location_id
          WHERE c.user_id = ? AND c.id IN (${part.map(() => '?').join(',')})`, [req.user.id, ...part]
      );
      from.forEach(place => leaveHandOrder(req, place));
    }
    const plan = await FilingPlan.open(db, location);
    const placements = [];
    const seen = new Set();
    for (const entryId of entry_ids) {
      const entry = entries.get(String(entryId));
      if (!entry || seen.has(entry.entry_id)) continue;
      seen.add(entry.entry_id);

      const recommended = await plan.recommend(entry);
      if (!recommended) continue;
      plan.commit(entry, recommended);
      // The container the slot is in: a card that overflowed sits in another one,
      // and filing it under this one made deleting this container evict it.
      placements.push({
        id: entry.entry_id,
        location_id: recommended.location_id || Number(id),
        compartment_id: recommended.compartment_id,
        position: recommended.position,
      });
    }
    const before = await placesOf(req.user.id, placements.map(p => p.id));
    await writePlacements(db, placements, req.user.id);
    // Each position above is the copy's place among the cards already there, so
    // one filed between two cards shares a number with the next until its
    // compartment is renumbered (filing 200 cards left 200 pockets holding two).
    await rebalanceCompartments(db, plan.touched());
    await recordMoved(req.user.id, before);
    return placements.length;
  });

  res.json({ message: `${filed}/${entry_ids.length} put away`, filed, total: entry_ids.length });
}));

// What a re-sort puts in the history: only a copy that left the container, or lost
// its place in it. Every other copy changes pocket each time, which would bury the
// rest of a card's history.
const leftItsPlace = (was, now) => was.location_id !== now.location_id
  || (was.compartment_id == null) !== (now.compartment_id == null);

router.post('/locations/:id/resort', route("Couldn't sort the cards", async (req, res) => {
  const { id } = req.params;
  const locate = () => db.get(`SELECT * FROM locations WHERE id = ? AND user_id = ?`, [id, req.user.id]);
  // Planned before the write transaction, so the database is free while it runs:
  // the plan reads the container once and files every card in one pass
  // (planResort). This used to re-read and re-sort the whole container for each
  // card inside the transaction, and 1,000 cards held every other request,
  // health checks included, for half a minute.
  const mark = await writeCount();
  const location = await locate();
  if (!location) return res.status(404).json({ error: "Couldn't find that binder or box" });
  leaveHandOrder(req, location);
  let resort = await planResort(db, location);

  // One transaction for every write. The re-sort empties every slot before
  // refilling them, so an error part way used to leave the rest of the
  // container's cards in it with no slot at all.
  const results = await db.withTransaction(async () => {
    // Anything written since the plan was read — a card filed, a price updated —
    // could change it. Plan again, now that nothing else can write.
    if (mark === null || (await writeCount()) !== mark) {
      const current = await locate();
      if (!current) return null;
      leaveHandOrder(req, current);
      resort = await planResort(db, current);
    }
    const { placed, plan } = resort;
    if (placed.length === 0) return [];
    const before = await db.all(
      `SELECT id, card_id, location_id, compartment_id, position FROM collection WHERE location_id = ? AND user_id = ?`, [id, req.user.id]
    );
    const was = new Map(before.map(c => [c.id, { compartment_id: c.compartment_id, position: c.position }]));

    await db.run(`UPDATE collection SET compartment_id = NULL, position = 0 WHERE location_id = ? AND user_id = ?`, [id, req.user.id]);
    // A card with no place here any more (the container is full, or its rules changed)
    // goes to Unsorted. Left in the container without a page, no view showed it.
    const out = placed.filter(p => !p.recommended).map(p => p.entry.entry_id);
    await db.run(
      `UPDATE collection SET location_id = NULL WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`,
      [req.user.id, JSON.stringify(out)]
    );
    await writePlacements(db, placed.filter(p => p.recommended).map(p => ({
      id: p.entry.entry_id,
      location_id: p.recommended.location_id || Number(id),
      compartment_id: p.recommended.compartment_id,
      position: p.recommended.position,
    })), req.user.id);
    // This container is refilled in order, so its own positions are final. Cards
    // that overflowed were filed into another container's order: renumber those
    // compartments by their own scheme, as any other add into them is.
    const own = new Set(plan.primary.comps.map(c => c.id));
    await rebalanceCompartments(db, plan.touched().filter(compId => !own.has(compId)));
    await recordMoved(req.user.id, before, leftItsPlace);
    return placed.map(p => ({ ...p, was: was.get(p.entry.entry_id) }));
  });
  if (!results) return res.status(404).json({ error: "Couldn't find that binder or box" });

  res.json(results);
}));

// Take a re-sort back: { copies: [{ id, was, now }] }, each with the place it had and the
// one the re-sort gave it, both { compartment_id, position } as /resort answered them.
// All of it or nothing: with a copy filed, moved or added since, the old slots may be taken.
router.post('/locations/:id/resort/undo', route("Couldn't undo the sorting", async (req, res) => {
  const copies = Array.isArray(req.body?.copies) ? req.body.copies : [];
  const placed = (place) => place && (place.compartment_id === null || Number.isInteger(place.compartment_id)) && Number.isFinite(place.position);
  if (!copies.length || !copies.every(c => c && Number.isInteger(c.id) && placed(c.was) && placed(c.now))) return res.status(400).json({ error: 'copies must say where each copy was and is' });
  const restored = await db.withTransaction(async () => {
    const loc = await db.get(`SELECT id, sort_order FROM locations WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id]);
    if (!loc) throw new Refusal(404, "Couldn't find that binder or box");
    leaveHandOrder(req, loc); // the places to go back to are the caller's word
    const changed = () => new Refusal(409, "Cards here have moved since, so the old order can't be restored", 'resort_changed');
    const pages = new Set((await loadCompartmentOrder(loc.id)).map(c => c.id));
    if (copies.some(c => c.was.compartment_id !== null && !pages.has(c.was.compartment_id))) throw changed();
    const byId = new Map(copies.map(c => [c.id, c]));
    const here = await db.all(`SELECT id, compartment_id, position FROM collection WHERE location_id = ? AND user_id = ?`, [loc.id, req.user.id]);
    for (const copy of here) {
      const { now } = byId.get(copy.id) || {};
      if (!now || now.compartment_id !== copy.compartment_id || (now.compartment_id !== null && now.position !== copy.position)) throw changed();
      byId.delete(copy.id);
    }
    // The rest went on to another container, which has its own order, or to Unsorted.
    const over = await db.all(
      `SELECT id, location_id, compartment_id FROM collection WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`,
      [req.user.id, JSON.stringify([...byId.keys()])]
    );
    if (over.some(copy => copy.compartment_id !== byId.get(copy.id).now.compartment_id || (copy.compartment_id === null && copy.location_id !== null))) throw changed();
    const still = new Set([...here, ...over].map(copy => copy.id));
    const before = await placesOf(req.user.id, [...still]);
    await writePlacements(db, copies.filter(c => still.has(c.id)).map(c => ({ id: c.id, location_id: loc.id, ...c.was })), req.user.id);
    await rebalanceCompartments(db, [...new Set(over.map(copy => copy.compartment_id).filter(comp => comp !== null))]);
    await recordMoved(req.user.id, before, leftItsPlace);
    return still.size;
  });
  res.json({ restored });
}));

module.exports = router;
