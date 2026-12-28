// Deleting copies recoverably.
//
// A deleted row MOVES to collection_trash rather than gaining a deleted_at flag:
// dozens of queries read the collection table, a flag would need every one of
// them to filter, and one miss would leave a deleted card counting toward a deck,
// the collection value or a container's fill. A row that has moved out cannot be
// counted by a query that forgot about it.
//
// What a trashed row keeps:
// - every collection column, as JSON (grading, notes, market value, sealed link,
//   placement — and any column added later, without this file changing);
// - the rows of any table that references collection(id), such as deck_allocations
//   or an upgraded install's collection_tags. Deleting the copy cascades those away,
//   so they are snapshotted first and put back with it. A reference that is ON
//   DELETE SET NULL instead (a trade's record of the copy) leaves its row in place,
//   and the restore only puts the link back.
//
// It comes back under its original id, which is what keeps those links valid.
// AUTOINCREMENT never reissues an id, so the id is still free.
//
// What the copy itself pointed at can go while it sits in the trash: the sealed
// purchase it was opened from, the record of the trade that brought it in, the
// sender's whole account. The copy comes back without that link rather than not
// at all. Which links those are is read from the schema, like the dependent
// tables above, so one added later is covered too.
const crypto = require('crypto');
const db = require('../db');
const { isBinderType, stackKey, rebalanceCompartmentByScheme } = require('./compartmentSort');
const { wantCards } = require('./defaultWishlist');
const { insertRows } = require('./insertRows');

const TRASH_DAYS = 30;
const BATCH_ID = /^[0-9a-f-]{36}$/;
const CHUNK = 500;
// Copies placed and written together by restoreBatch.
const RESTORE_AT_ONCE = 100;
const UNSORTED = { location_id: null, compartment_id: null, position: 0 };
// The columns a restored copy takes from placementFor() and the request, not
// from its trashed row: already known to name rows that exist.
const PLACED = new Set(['user_id', 'location_id', 'compartment_id']);

const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

function chunks(list) {
  const out = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

// Every (table, column) whose foreign key points at collection.id. Read from the
// schema rather than listed, so a table added by a later migration is covered —
// and remembered against PRAGMA schema_version, which any schema change bumps:
// walking every table's foreign keys took some 40 statements for each delete.
let dependentTablesMemo = null;
async function dependentTables() {
  const { schema_version: version } = await db.get(`PRAGMA schema_version`);
  if (dependentTablesMemo && dependentTablesMemo.version === version) return dependentTablesMemo.deps;
  const deps = await readDependentTables();
  dependentTablesMemo = { version, deps };
  return deps;
}

async function readDependentTables() {
  const tables = await db.all(
    `SELECT name FROM sqlite_master
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('collection', 'collection_trash')`
  );
  const deps = [];
  for (const { name } of tables) {
    const fks = await db.all(`PRAGMA foreign_key_list(${quoteIdent(name)})`);
    for (const fk of fks) {
      if (fk.table === 'collection' && (fk.to == null || fk.to === 'id')) deps.push({ table: name, column: fk.from });
    }
  }
  return deps;
}

// The foreign keys `table` holds, one entry per constraint: its columns (`from`),
// the table and columns they point at, what a delete there does to them, and
// whether they can be cleared (none NOT NULL). Remembered against schema_version,
// as dependentTables() is.
const referencesMemo = new Map();
async function referencesOf(table) {
  const { schema_version: version } = await db.get(`PRAGMA schema_version`);
  const memo = referencesMemo.get(table);
  if (memo && memo.version === version) return memo.refs;
  const refs = await readReferences(table);
  referencesMemo.set(table, { version, refs });
  return refs;
}

async function readReferences(table) {
  const notNull = new Set((await db.all(`PRAGMA table_info(${quoteIdent(table)})`)).filter(c => c.notnull).map(c => c.name));
  const byConstraint = new Map();
  const fks = (await db.all(`PRAGMA foreign_key_list(${quoteIdent(table)})`)).sort((a, b) => a.id - b.id || a.seq - b.seq);
  for (const fk of fks) {
    if (!byConstraint.has(fk.id)) {
      byConstraint.set(fk.id, { table: fk.table, from: [], to: [], onDelete: String(fk.on_delete || '').toUpperCase() });
    }
    byConstraint.get(fk.id).from.push(fk.from);
    byConstraint.get(fk.id).to.push(fk.to);
  }
  const refs = [];
  for (const ref of byConstraint.values()) {
    const parent = await db.all(`PRAGMA table_info(${quoteIdent(ref.table)})`);
    // Written without its columns, a reference names the parent's primary key.
    if (ref.to.some(c => c == null)) {
      ref.to = parent.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
      if (ref.to.length !== ref.from.length) continue;   // SQLite could not enforce it either
    }
    refs.push({ ...ref, parentGone: parent.length === 0, clearable: ref.from.every(c => !notNull.has(c)) });
  }
  return refs;
}

// Clear each reference in `row` (`refs`, from referencesOf its table) to a row that
// no longer exists, before the row goes back. A NULL anywhere in a reference
// already satisfies it; one that cannot be cleared (NOT NULL) means the row cannot
// go back at all: false. `vouched` names columns the caller has checked itself.
// `known` remembers what was found (rememberParents), for a caller with many rows.
async function clearDanglingReferences(refs, row, vouched = new Set(), known = null) {
  for (const ref of refs) {
    if (ref.from.every(c => vouched.has(c))) continue;
    const key = ref.from.map(c => row[c]);
    if (key.some(v => v == null)) continue;
    const found = !ref.parentGone && (known?.has(parentKey(ref, key)) || await db.get(
      `SELECT 1 FROM ${quoteIdent(ref.table)} WHERE ${ref.to.map(c => `${quoteIdent(c)} = ?`).join(' AND ')} LIMIT 1`,
      key
    ));
    if (found) continue;
    if (!ref.clearable) return false;
    for (const c of ref.from) row[c] = null;
  }
  return true;
}

const parentKey = (ref, key) => JSON.stringify([ref.table, ref.to, key]);

// Look up in one query each what the single-column references of `rows` point at.
// Only what is there is remembered; the rest is asked about row by row.
async function rememberParents(refs, rows, known = new Set()) {
  for (const ref of refs) {
    if (ref.parentGone || ref.from.length !== 1) continue;
    const values = [...new Set(rows.map(r => r[ref.from[0]]).filter(v => v != null))];
    const column = quoteIdent(ref.to[0]);
    for (const part of chunks(values)) {
      const found = new Set((await db.all(
        `SELECT ${column} AS v FROM ${quoteIdent(ref.table)} WHERE ${column} IN (${part.map(() => '?').join(',')})`, part
      )).map(r => r.v));
      for (const v of part) if (found.has(v)) known.add(parentKey(ref, [v]));
    }
  }
  return known;
}

// Move the user's copies with these ids into the trash as one batch. Ids that are
// not the user's are ignored, exactly as a DELETE scoped by user_id ignores them.
// `event` is what the copies' history calls it: 'deleted', or 'sold' and 'traded'
// for copies that left in a deal.
async function trashEntries(entryIds, userId, { event = 'deleted' } = {}) {
  const ids = [...new Set((entryIds || []).map(n => parseInt(n, 10)).filter(Number.isInteger))];
  if (ids.length === 0) return { batchId: null, trashed: 0 };

  return db.withTransaction(async () => {
    const rows = [];
    for (const part of chunks(ids)) {
      rows.push(...await db.all(
        `SELECT * FROM collection WHERE id IN (${part.map(() => '?').join(',')}) AND user_id = ?`,
        [...part, userId]
      ));
    }
    if (rows.length === 0) return { batchId: null, trashed: 0 };
    const owned = rows.map(r => r.id);

    // Snapshot what the delete is about to cascade away.
    const links = new Map(owned.map(id => [id, {}]));
    for (const { table, column } of await dependentTables()) {
      for (const part of chunks(owned)) {
        const children = await db.all(
          `SELECT * FROM ${quoteIdent(table)} WHERE ${quoteIdent(column)} IN (${part.map(() => '?').join(',')})`,
          part
        );
        for (const child of children) {
          const bucket = links.get(child[column]);
          (bucket[table] = bucket[table] || []).push(child);
        }
      }
    }

    const batchId = crypto.randomUUID();
    await insertRows('collection_trash', rows.map((row) => {
      const rowLinks = links.get(row.id);
      return {
        entry_id: row.id, batch_id: batchId, user_id: userId, card_id: row.card_id, row_json: JSON.stringify(row),
        links_json: Object.keys(rowLinks).length ? JSON.stringify(rowLinks) : null,
      };
    }));
    for (const part of chunks(owned)) {
      await db.run(`DELETE FROM collection WHERE id IN (${part.map(() => '?').join(',')}) AND user_id = ?`, [...part, userId]);
    }
    await require('./collectionHistory').recordEvents(userId, rows.map(row => ({
      entry_id: row.id, card_id: row.card_id, event, changes: { trash_batch: [null, batchId] },
    })));
    return { batchId, trashed: rows.length };
  });
}

// The containers copies go back into, each read once and then kept up to date as
// copies are placed, so a large undo does not ask again for every copy.
function placeView(userId) {
  const locations = new Map();
  const comps = new Map();
  return {
    async location(id) {
      if (!locations.has(id)) {
        locations.set(id, await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [id, userId]) || null);
      }
      return locations.get(id);
    },
    // The page or row, with `copies` (what is in it), or null when it is gone.
    async comp(id) {
      if (!comps.has(id)) {
        const comp = await db.get(
          `SELECT c.id, c.capacity, l.id AS loc_id, l.type AS loc_type, l.allow_stacking, l.sort_order, l.foil_sorting
             FROM compartments c JOIN locations l ON l.id = c.location_id
            WHERE c.id = ? AND l.user_id = ?`,
          [id, userId]
        );
        if (comp) {
          comp.copies = await db.all(
            `SELECT card_id, printing, language, position, quantity FROM collection WHERE compartment_id = ? AND user_id = ?`,
            [id, userId]
          );
        }
        comps.set(id, comp || null);
      }
      return comps.get(id);
    },
    // Read again what has been asked: an insert failed after its copy was placed.
    forget() { comps.clear(); },
  };
}

// Where a restored copy goes: back to its old slot when that slot can still take
// it, otherwise Unsorted. Called row by row, after the rows before it went back,
// so two copies from one batch cannot both claim the last free slot.
//
// `resort`: undoing a move. A binder page that sorts itself closed the gap the copy
// left, so its old slot holds the next card; the copy goes back in front of that one
// and the page is sorted again.
async function placementFor(row, userId, { resort = false, view = placeView(userId) } = {}) {
  if (!row.compartment_id) {
    if (!row.location_id) return UNSORTED;
    const loc = await view.location(row.location_id);
    return loc ? { location_id: loc.id, compartment_id: null, position: row.position || 0 } : UNSORTED;
  }

  const comp = await view.comp(row.compartment_id);
  if (!comp) return UNSORTED;

  const key = stackKey(row);
  const stacks = !!comp.allow_stacking && comp.copies.some(c => stackKey(c) === key);
  if (!stacks) {
    // As occupancySql counts it: pockets used when stacking, else copies.
    const used = comp.allow_stacking
      ? new Set(comp.copies.map(stackKey)).size
      : comp.copies.reduce((n, c) => n + (Number(c.quantity) || 0), 0);
    if (used >= comp.capacity) return UNSORTED;
  }

  const inOrder = {
    location_id: comp.loc_id, compartment_id: comp.id, position: (Number(row.position) || 0) - 0.5,
    rebalance: { sort_order: comp.sort_order, foil_sorting: comp.foil_sorting }
  };
  if (isBinderType(comp.loc_type)) {
    // A binder slot is its position (slot * 1000). Taken by a different card, or
    // past the end of a page that has since shrunk: the copy goes to Unsorted.
    const position = Number(row.position) || 0;
    if (position < 1000 || position > comp.capacity * 1000) return UNSORTED;
    const occupants = comp.copies.filter(c => Number(c.position) === position);
    if (occupants.some(o => !comp.allow_stacking || stackKey(o) !== key)) {
      return resort && comp.sort_order !== 'custom' ? inOrder : UNSORTED;
    }
    return { location_id: comp.loc_id, compartment_id: comp.id, position };
  }

  // A box row is an order, not a grid. Just before its old position puts the copy
  // back ahead of the card that followed it, whether or not the row was renumbered
  // since; the rebalance afterwards turns that into a clean position.
  return inOrder;
}

// A deck allocation only comes back if the deck is still checked out and still
// short of that card: the user may have returned the deck, or checked it out
// again with another copy, while this one sat in the trash. What the deck wants of
// the card is its copies in both boards, as checkout holds them.
async function allocationWanted(alloc, userId) {
  const deck = await db.get(`SELECT checked_out FROM decks WHERE id = ? AND user_id = ?`, [alloc.deck_id, userId]);
  if (!deck || !deck.checked_out) return false;
  const need = await db.get(
    `SELECT COALESCE(SUM(quantity), 0) AS quantity FROM deck_cards WHERE deck_id = ? AND card_id = ?`,
    [alloc.deck_id, alloc.card_id]
  );
  const held = await db.get(
    `SELECT COALESCE(SUM(quantity), 0) AS n FROM deck_allocations WHERE deck_id = ? AND card_id = ?`,
    [alloc.deck_id, alloc.card_id]
  );
  return need.quantity > 0 && held.n + (alloc.quantity || 1) <= need.quantity;
}

// Put back what pointed at each copy, from the rows snapshotted when it was
// trashed (`copies`: { links, entryId }, in the order they went back). A row the
// delete cascaded away comes back whole, less any link of its own whose row has
// gone meanwhile. A row the delete only unlinked (ON DELETE SET NULL: a trade's or
// a deal's record of the copy, shared with another account in a trade) is still
// there and gets the link back, unless it points somewhere else by now; inserting
// that row again would at best do nothing, and at worst bring back a record that
// was deleted since.
async function restoreLinks(copies, userId) {
  const byTable = new Map();
  for (const { links, entryId } of copies) {
    for (const [table, rows] of Object.entries(links || {})) {
      if (!byTable.has(table)) byTable.set(table, []);
      for (const child of rows) byTable.get(table).push({ child, entryId });
    }
  }
  for (const [table, children] of byTable) {
    const info = await db.all(`PRAGMA table_info(${quoteIdent(table)})`);
    if (info.length === 0) continue; // table dropped since
    const cols = new Set(info.map(c => c.name));
    const key = info.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
    const refs = await referencesOf(table);
    const unlinked = refs
      .filter(ref => ref.table === 'collection' && ref.from.length === 1 && ref.onDelete === 'SET NULL')
      .map(ref => ref.from[0]);
    const known = await rememberParents(refs, children.map(c => c.child));
    const back = [];
    for (const { child, entryId } of children) {
      const relink = unlinked.filter(c => child[c] === entryId);
      if (relink.length) {
        await relinkRow(table, key, child, relink, entryId);
        continue;
      }
      // Each allocation counts the ones before it, so these go in one at a time.
      if (table === 'deck_allocations' && !(await allocationWanted(child, userId))) continue;
      const row = {};
      for (const c of Object.keys(child)) if (cols.has(c)) row[c] = child[c];
      // Its other parent (a deck, a tag) is gone: the link has nothing to point at.
      if (!(await clearDanglingReferences(refs, row, undefined, known))) continue;
      if (table === 'deck_allocations') await insertLinks(table, [row]);
      else back.push(row);
    }
    await insertLinks(table, back);
  }
}

// All at once, or where one is refused, each by itself so it alone is dropped.
async function insertLinks(table, rows) {
  if (!rows.length) return;
  try {
    await db.withTransaction(() => insertRows(table, rows, 'INSERT OR IGNORE'));
  } catch (err) {
    if (rows.length === 1) console.warn(`Trash restore: dropped a ${table} link:`, err.message);
    else for (const row of rows) await insertLinks(table, [row]);
  }
}

// Point `columns` of one row of `table`, found by its primary key, back at the
// restored copy, where nothing has replaced the link since.
async function relinkRow(table, key, child, columns, entryId) {
  if (key.length === 0 || key.some(c => child[c] == null)) return;   // no way to find the row again
  const where = key.map(c => `${quoteIdent(c)} = ?`).join(' AND ');
  for (const column of columns) {
    try {
      await db.withTransaction(() => db.run(
        `UPDATE ${quoteIdent(table)} SET ${quoteIdent(column)} = ? WHERE ${where} AND ${quoteIdent(column)} IS NULL`,
        [entryId, ...key.map(c => child[c])]
      ));
    } catch (err) {
      console.warn(`Trash restore: could not relink ${table}.${column}:`, err.message);
    }
  }
}

// Put a batch back. Only ever the requesting user's rows: another user's batch id
// finds nothing and restores nothing.
//
// A row deleted while the collection still kept wanted cards (list_type
// 'wishlist') is a want, not a copy: its card goes back on the default Wishlist
// (utils/defaultWishlist.js) and no collection row is made. `wishlisted` counts
// those cards.
async function restoreBatch(batchId, userId) {
  if (!BATCH_ID.test(String(batchId || ''))) return { found: false, restored: 0, skipped: 0, unsorted: 0, wishlisted: 0 };

  return db.withTransaction(async () => {
    const trashed = await db.all(
      `SELECT * FROM collection_trash WHERE batch_id = ? AND user_id = ? ORDER BY entry_id`,
      [batchId, userId]
    );
    if (trashed.length === 0) return { found: false, restored: 0, skipped: 0, unsorted: 0, wishlisted: 0 };

    const columns = new Set((await db.all(`PRAGMA table_info(collection)`)).map(c => c.name));
    const references = await referencesOf('collection');
    const view = placeView(userId);
    const touched = new Map();
    let restored = 0;
    let skipped = 0;
    let unsorted = 0;
    const wanted = [];
    const left = [];       // skipped, by entry id
    const homeless = [];   // their binder or box is not there now

    const copies = [];
    for (const t of trashed) {
      const row = JSON.parse(t.row_json);
      if (row.list_type === 'wishlist') {
        wanted.push({ card_id: row.card_id, quantity: row.quantity, notes: row.notes, added_at: row.added_at });
      } else {
        copies.push({ t, row });
      }
    }
    const known = await rememberParents(references.filter(ref => !ref.from.every(c => PLACED.has(c))), copies.map(c => c.row));

    // Place a few copies and write them together. When the database refuses one
    // (the same slab was added again since, so its cert is taken), those few are
    // done again one by one, so it does not keep the rest out.
    const putBack = async (part) => {
      const ready = [];
      let dropped = 0;
      for (const { t, row } of part) {
        const place = await placementFor(row, userId, { view });
        const values = { ...row, id: t.entry_id, user_id: userId, location_id: place.location_id, compartment_id: place.compartment_id, position: place.position };
        // A sealed purchase deleted meanwhile, a trade's record removed: keep the
        // card, drop the link (top of this file). Placement is checked already.
        if (!(await clearDanglingReferences(references, values, PLACED, known))) {
          console.warn(`Trash restore: entry ${t.entry_id} could not be restored: a row it cannot do without is gone`);
          dropped++;
          left.push(t.entry_id);
          continue;
        }
        if (place.compartment_id) (await view.comp(place.compartment_id)).copies.push(values);
        ready.push({ t, row, place, values: Object.fromEntries(Object.entries(values).filter(([c]) => columns.has(c))) });
      }
      try {
        // Its own savepoint, so a refusal undoes these copies alone.
        await db.withTransaction(() => insertRows('collection', ready.map(c => c.values)));
      } catch (err) {
        view.forget();
        if (part.length > 1) {
          for (const one of part) await putBack([one]);
          return;
        }
        console.warn(`Trash restore: entry ${part[0].t.entry_id} could not be restored:`, err.message);
        skipped++;
        left.push(part[0].t.entry_id);
        return;
      }
      skipped += dropped;
      restored += ready.length;
      await require('./collectionHistory').recordEvents(userId, ready.map(({ t, row }) => ({ entry_id: t.entry_id, card_id: row.card_id, event: 'restored' })));
      for (const { t, row, place } of ready) {
        if (row.compartment_id && !place.compartment_id) unsorted++;
        if (place.rebalance) touched.set(place.compartment_id, place.rebalance);
        const gone = row.compartment_id
          ? !place.compartment_id && !(await view.comp(row.compartment_id))
          : !!row.location_id && !place.location_id;
        if (gone) homeless.push({ ...row, id: t.entry_id });
      }
      await restoreLinks(ready.filter(c => c.t.links_json).map(c => ({ links: JSON.parse(c.t.links_json), entryId: c.t.entry_id })), userId);
    };
    for (let i = 0; i < copies.length; i += RESTORE_AT_ONCE) await putBack(copies.slice(i, i + RESTORE_AT_ONCE));
    if (homeless.length) await require('./thingTrash').awaitPlace(homeless, userId);

    for (const [compId, scheme] of touched) {
      await rebalanceCompartmentByScheme(db, compId, scheme.sort_order, scheme.foil_sorting);
    }
    let wishlisted = 0;
    if (wanted.length) {
      const { added, merged, missing } = await wantCards(userId, wanted);
      wishlisted = added + merged;
      skipped += wanted.filter(w => missing.includes(w.card_id)).length;
    }
    // Skipped rows stay for their 30 days: the slab's new entry, which is in the way of the
    // old one, may be deleted yet, and it does not have what was written on the old one.
    await db.run(
      `DELETE FROM collection_trash WHERE batch_id = ? AND user_id = ? AND entry_id NOT IN (SELECT value FROM json_each(?))`,
      [batchId, userId, JSON.stringify(left)]
    );
    return { found: true, restored, skipped, unsorted, wishlisted };
  });
}

// The user's batches, newest first, each with a few of its cards to recognise it by.
async function listTrash(userId, previewSize = 6) {
  const batches = await db.all(
    `SELECT batch_id, MAX(deleted_at) AS deleted_at, COUNT(*) AS count,
            DATETIME(MAX(deleted_at), '+${TRASH_DAYS} days') AS expires_at
       FROM collection_trash WHERE user_id = ?
      GROUP BY batch_id ORDER BY MAX(deleted_at) DESC, batch_id DESC`,
    [userId]
  );
  const cards = await db.all(
    `SELECT t.batch_id, t.entry_id, t.card_id, cc.name, cc.set_name, cc.number, cc.image_url, cc.game
       FROM collection_trash t LEFT JOIN card_cache cc ON cc.id = t.card_id
      WHERE t.user_id = ? ORDER BY t.entry_id`,
    [userId]
  );
  const byBatch = new Map(batches.map(b => [b.batch_id, { ...b, cards: [] }]));
  for (const c of cards) {
    const batch = byBatch.get(c.batch_id);
    if (batch.cards.length < previewSize) {
      batch.cards.push({ entry_id: c.entry_id, card_id: c.card_id, name: c.name, set_name: c.set_name, number: c.number, image_url: c.image_url, game: c.game });
    }
  }
  return [...byBatch.values()];
}

// Delete for good: one batch, or (no batchId) all of the user's trash.
async function emptyTrash(userId, batchId = null) {
  if (batchId !== null && !BATCH_ID.test(String(batchId))) return 0;
  const result = batchId === null
    ? await db.run(`DELETE FROM collection_trash WHERE user_id = ?`, [userId])
    : await db.run(`DELETE FROM collection_trash WHERE user_id = ? AND batch_id = ?`, [userId, batchId]);
  return result.changes;
}

// Everyone's batches past the retention window.
async function purgeExpiredTrash(days = TRASH_DAYS) {
  const result = await db.run(`DELETE FROM collection_trash WHERE deleted_at <= DATETIME('now', ?)`, [`-${days} days`]);
  return result.changes;
}

module.exports = { TRASH_DAYS, clearDanglingReferences, referencesOf, trashEntries, placementFor, restoreBatch, listTrash, emptyTrash, purgeExpiredTrash, dependentTables };
