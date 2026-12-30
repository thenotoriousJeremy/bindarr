// Deleting a deck, a list, a note, a tag, a view, a container or anything else that
// is not a copy, recoverably. (Copies have a trash of their own, collectionTrash.js:
// they come back to a slot, not just to a table.)
//
// One delete is one row of trash_items: the row that was deleted and everything that
// hung on it, as JSON, in the order it has to go back. What hung on it is read from
// the schema's foreign keys, not listed here, so a table a later migration adds is
// covered too:
// - ON DELETE CASCADE rows (a deck's cards, a container's pages) went with it, and
//   so did theirs;
// - ON DELETE SET NULL rows (a trade's record of a person) stayed and only lost the
//   link, which is put back where nothing has replaced it since;
// - copies in a deleted container or page went to Unsorted. Each goes back to its
//   slot unless it has been filed somewhere else meanwhile.
//
// Everything comes back under its own id, so old links to it work again:
// AUTOINCREMENT never reissues one.
const crypto = require('crypto');
const db = require('../db');
const { TRASH_DAYS, clearDanglingReferences, referencesOf } = require('./collectionTrash');
const { loadCompartmentOrder, renumberCompartmentOrder } = require('./compartmentOrder');
const { isBinderType, stackKey } = require('./compartmentSort');
const { Refusal } = require('./route');
const { helper } = require('../members/actor');

const BATCH_ID = /^[0-9a-f-]{36}$/;
const quoteIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

const sum = (rows, table, column) => rows.filter(r => r.table === table).reduce((n, r) => n + (Number(r.row[column]) || 0), 0);
const count = (rows, table) => rows.filter(r => r.table === table).length;
const firstLine = (text) => String(text || '').trim().split('\n')[0].slice(0, 80);

// Per kind: its table, what it is called in the trash, and how many cards it had.
// `unique` is where its name may be taken by the time it comes back.
const KINDS = {
  deck: { table: 'decks', cards: (rows) => sum(rows, 'deck_cards', 'quantity') },
  list: { table: 'card_lists', cards: (rows) => count(rows, 'card_list_items') },
  note: { table: 'notes', name: (row) => firstLine(row.title) || firstLine(row.body) },
  tag: { table: 'tags', cards: (rows) => count(rows, 'collection_tags'), unique: 40 },
  view: { table: 'saved_views', unique: 60 },
  place: { table: 'locations', cards: (rows, placed) => placed.length, unique: 100 },
  page: { table: 'compartments', cards: (rows, placed) => placed.length },
  purchase: { table: 'sealed_purchases', name: (row) => row.product_name },
  person: { table: 'external_contacts', unique: 100 },
  channel: { table: 'notification_channels', name: (row) => row.name || row.type },
  artwork: { table: 'binder_art_layers' },
};

// Links the database of an old install may hold without a foreign key saying so.
const UNDECLARED = [
  { parent: 'decks', table: 'deck_cards', column: 'deck_id' },
  { parent: 'decks', table: 'deck_allocations', column: 'deck_id' },
  { parent: 'tags', table: 'collection_tags', column: 'tag_id' },
];

// Which rows point at a table's rows: parent table -> [{ table, column, to, onDelete }].
// Read once for each version of the schema.
let graphMemo = null;
async function childGraph() {
  const { schema_version: version } = await db.get(`PRAGMA schema_version`);
  if (graphMemo && graphMemo.version === version) return graphMemo.graph;
  const graph = new Map();
  const add = (parent, child) => {
    const list = graph.get(parent) || graph.set(parent, []).get(parent);
    if (!list.some(c => c.table === child.table && c.column === child.column)) list.push(child);
  };
  const tables = await db.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
  const names = new Set(tables.map(t => t.name));
  for (const { name } of tables) {
    for (const fk of await db.all(`PRAGMA foreign_key_list(${quoteIdent(name)})`)) {
      add(fk.table, { table: name, column: fk.from, to: fk.to || 'id', onDelete: String(fk.on_delete || '').toUpperCase() });
    }
  }
  for (const { parent, table, column } of UNDECLARED) {
    if (names.has(table)) add(parent, { table, column, to: 'id', onDelete: 'CASCADE' });
  }
  graphMemo = { version, graph };
  return graph;
}

async function keyColumns(table) {
  return (await db.all(`PRAGMA table_info(${quoteIdent(table)})`)).filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
}

// `row` of `table`, and all that goes, comes loose or is unfiled when it is deleted.
async function gather(graph, table, row, out) {
  if (!out.keys.has(table)) out.keys.set(table, await keyColumns(table));
  const key = out.keys.get(table).map(c => row[c]);
  const id = `${table}:${JSON.stringify(key)}`;
  if (out.seen.has(id)) return;
  out.seen.add(id);
  out.rows.push({ table, row });
  for (const child of graph.get(table) || []) {
    const value = row[child.to];
    if (value == null) continue;
    if (child.table === 'collection' && (table === 'locations' || table === 'compartments')) {
      const copies = await db.all(`SELECT id, location_id, compartment_id, position FROM collection WHERE ${quoteIdent(child.column)} = ?`, [value]);
      for (const copy of copies) out.placed.set(copy.id, copy);
      continue;
    }
    if (child.onDelete !== 'CASCADE' && child.onDelete !== 'SET NULL') continue;
    const rows = await db.all(`SELECT * FROM ${quoteIdent(child.table)} WHERE ${quoteIdent(child.column)} = ?`, [value]);
    if (child.onDelete === 'CASCADE') {
      for (const r of rows) await gather(graph, child.table, r, out);
    } else if (rows.length) {
      const columns = await keyColumns(child.table);
      for (const r of rows) out.links.push({ table: child.table, column: child.column, value, key: Object.fromEntries(columns.map(c => [c, r[c]])) });
    }
  }
}

// Move `rows` (whole rows of the kind's table, which the caller has checked are the
// user's) to the trash as one batch, and answer its id. Call it inside the
// transaction that read them.
async function trashRows(kind, rows, userId, { name } = {}) {
  const spec = KINDS[kind];
  const graph = await childGraph();
  return db.withTransaction(async () => {
    const out = { rows: [], links: [], placed: new Map(), seen: new Set(), keys: new Map() };
    for (const row of rows) await gather(graph, spec.table, row, out);
    const placed = [...out.placed.values()];
    const batchId = crypto.randomUUID();
    const [first] = rows;
    await db.run(
      `INSERT INTO trash_items (batch_id, user_id, kind, item_id, name, game, card_count, rows_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [batchId, userId, kind, first.id, name ?? (spec.name ? spec.name(first) : first.name) ?? '', first.game || null,
        spec.cards ? spec.cards(out.rows, placed) : null, JSON.stringify({ roots: rows.map(r => r.id), rows: out.rows, links: out.links, placed })]
    );
    // A page's copies keep naming the container unless told otherwise.
    for (const copy of placed) {
      await db.run(`UPDATE collection SET location_id = NULL, compartment_id = NULL, position = 0 WHERE id = ?`, [copy.id]);
    }
    // Last first, so what an old install's schema would not cascade goes too.
    for (const { table, row } of [...out.rows].reverse()) {
      const key = out.keys.get(table);
      if (key.length) await db.run(`DELETE FROM ${quoteIdent(table)} WHERE ${key.map(c => `${quoteIdent(c)} = ?`).join(' AND ')}`, key.map(c => row[c]));
    }
    return batchId;
  });
}

// The user's one row `id` of a kind whose table says whose it is. Null when there is
// no such row of theirs.
async function trashThing(kind, id, userId, options) {
  return db.withTransaction(async () => {
    const row = await db.get(`SELECT * FROM ${KINDS[kind].table} WHERE id = ? AND user_id = ?`, [id, userId]);
    return row ? trashRows(kind, [row], userId, options) : null;
  });
}

// Copies that came back from the trash while their binder or box, or their page,
// was still in it went to Unsorted. They are written down on that batch, so that
// restoring it files them as it does the ones it unfiled itself.
async function awaitPlace(copies, userId) {
  const items = await db.all(
    `SELECT batch_id, kind, rows_json FROM trash_items WHERE user_id = ? AND kind IN ('place', 'page')`, [userId]
  );
  for (const item of items) {
    const data = JSON.parse(item.rows_json);
    const idsOf = (table) => new Map(data.rows.filter(r => r.table === table).map(r => [r.row.id, r.row]));
    const places = idsOf('locations');
    const pages = idsOf('compartments');
    const here = copies.filter(c => (c.compartment_id ? pages.has(c.compartment_id) : places.has(c.location_id)));
    if (!here.length) continue;
    let added = 0;
    for (const copy of here) {
      // A binder pocket the delete took another card out of is not shared.
      const page = pages.get(copy.compartment_id);
      if (page) {
        const place = places.get(page.location_id) || await db.get(`SELECT type FROM locations WHERE id = ?`, [page.location_id]);
        const there = data.placed.filter(p => p.compartment_id === copy.compartment_id && p.position === copy.position);
        if (there.length && isBinderType(place?.type)) {
          const rows = await db.all(
            `SELECT card_id, printing, language FROM collection WHERE id IN (${there.map(() => '?').join(',')})`, there.map(p => p.id)
          );
          if (rows.some(row => stackKey(row) !== stackKey(copy))) continue;
        }
      }
      const { id, location_id, compartment_id, position } = copy;
      data.placed.push({ id, location_id, compartment_id, position });
      added++;
    }
    await db.run(
      `UPDATE trash_items SET rows_json = ?, card_count = ? WHERE batch_id = ?`,
      [JSON.stringify(data), data.placed.length, item.batch_id]
    );
  }
}

// `name`, or with a number after it when something of the user's is called that now.
async function freeName(table, name, userId, longest) {
  const taken = (wanted) => db.get(`SELECT 1 FROM ${table} WHERE user_id = ? AND name = ? COLLATE NOCASE`, [userId, wanted]);
  let wanted = name;
  for (let n = 2; await taken(wanted); n++) wanted = `${name.slice(0, longest - String(n).length - 1)} ${n}`;
  return wanted;
}

// What has to be settled before a deleted row can go back among what there is now.
async function makeRoom(kind, roots, userId) {
  const spec = KINDS[kind];
  for (const row of roots) {
    // Deleting it took it off the share link and out of the users' offers. Only the owner
    // puts it back there.
    if (helper()) for (const open of ['shared', 'available_to_all', 'is_default']) if (open in row) row[open] = 0;
    if (spec.unique) row.name = await freeName(spec.table, row.name, userId, spec.unique);
    // One default list each, and there is a new one.
    if (kind === 'list' && row.is_default && await db.get(`SELECT 1 FROM card_lists WHERE user_id = ? AND is_default = 1`, [userId])) row.is_default = 0;
    if (kind === 'page' && !(await db.get(`SELECT 1 FROM locations WHERE id = ? AND user_id = ?`, [row.location_id, userId]))) {
      throw new Refusal(409, 'Its binder or box is in the trash too. Restore that first.', 'trash_place_gone');
    }
    if (kind === 'artwork') {
      if (!(await db.get(`SELECT 1 FROM compartments WHERE id = ?`, [row.compartment_id]))) {
        throw new Refusal(409, 'Its page is in the trash too. Restore that first.', 'trash_page_gone');
      }
      if (await db.get(`SELECT 1 FROM binder_art_layers WHERE compartment_id = ?`, [row.compartment_id])) {
        throw new Refusal(409, 'That page has new artwork. Remove it first.', 'trash_art_taken');
      }
    }
  }
}

// Pages go back between the ones they were between, which may have been renumbered.
async function orderOfPages(roots) {
  const [{ location_id }] = roots;
  const there = await loadCompartmentOrder(location_id);
  const used = new Set(there.map(c => c.idx));
  if (!roots.some(r => used.has(r.idx))) return null;
  const wanted = [...there.map(c => ({ id: c.id, idx: c.idx })), ...roots.map(r => ({ id: r.id, idx: r.idx - 0.5 }))];
  roots.forEach((r, i) => { r.idx = 3000000 + i; });
  return () => renumberCompartmentOrder(location_id, wanted.sort((a, b) => a.idx - b.idx).map(c => c.id));
}

// Put a batch back. Null when it is not one of the user's.
async function restoreThing(batchId, userId) {
  if (!BATCH_ID.test(String(batchId || ''))) return null;
  return db.withTransaction(async () => {
    const item = await db.get(`SELECT * FROM trash_items WHERE batch_id = ? AND user_id = ?`, [batchId, userId]);
    if (!item) return null;
    const { roots: ids, rows, links, placed } = JSON.parse(item.rows_json);
    const { table } = KINDS[item.kind];
    const roots = rows.filter(r => r.table === table && ids.includes(r.row.id)).map(r => r.row);
    await makeRoom(item.kind, roots, userId);
    const reorder = item.kind === 'page' ? await orderOfPages(roots) : null;

    const columns = new Map();
    for (const { table: into, row } of rows) {
      if (!columns.has(into)) columns.set(into, new Set((await db.all(`PRAGMA table_info(${quoteIdent(into)})`)).map(c => c.name)));
      const known = columns.get(into);
      const values = Object.fromEntries(Object.entries(row).filter(([c]) => known.has(c)));
      // The other end of a link is gone: a tagged copy, a card no longer known.
      if (!(await clearDanglingReferences(await referencesOf(into), values))) continue;
      const names = Object.keys(values);
      if (!names.length) continue;
      const isRoot = roots.includes(row);
      await db.run(
        `INSERT ${isRoot ? '' : 'OR IGNORE '}INTO ${quoteIdent(into)} (${names.map(quoteIdent).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        names.map(c => values[c])
      );
    }
    if (reorder) await reorder();
    for (const copy of placed) {
      await db.run(
        `UPDATE collection SET location_id = ?, compartment_id = ?, position = ?
          WHERE id = ? AND user_id = ? AND location_id IS NULL AND compartment_id IS NULL`,
        [copy.location_id, copy.compartment_id, copy.position, copy.id, userId]
      );
    }
    for (const link of links) {
      const key = Object.keys(link.key);
      if (!key.length || !(await db.all(`PRAGMA table_info(${quoteIdent(link.table)})`)).some(c => c.name === link.column)) continue;
      await db.run(
        `UPDATE ${quoteIdent(link.table)} SET ${quoteIdent(link.column)} = ? WHERE ${quoteIdent(link.column)} IS NULL AND ${key.map(c => `${quoteIdent(c)} = ?`).join(' AND ')}`,
        [link.value, ...key.map(c => link.key[c])]
      );
    }
    // Copies it held may be out with another deck by now, or gone.
    if (item.kind === 'deck') await require('./deckAllocation').syncDeckAllocation(item.item_id, userId);
    await db.run(`DELETE FROM trash_items WHERE batch_id = ?`, [batchId]);
    return { kind: item.kind, id: item.item_id, name: roots[0]?.name ?? item.name };
  });
}

async function listThings(userId) {
  return db.all(
    `SELECT batch_id, kind, item_id, name, game, card_count, deleted_at, DATETIME(deleted_at, '+${TRASH_DAYS} days') AS expires_at
       FROM trash_items WHERE user_id = ? ORDER BY deleted_at DESC, batch_id DESC`,
    [userId]
  );
}

// ------------------------------------------------------------------ pictures

const ARTWORK_IN = `FROM trash_items t, json_tree(t.rows_json) j WHERE t.kind IN ('artwork', 'page', 'place') AND j.key = 'artwork_id' AND j.type = 'integer'`;

// Whether something in the trash still needs this picture (binderArtStore.dropIfUnused).
async function artworkInTrash(artworkId) {
  return !!(await db.get(`SELECT 1 ${ARTWORK_IN} AND j.value = ? LIMIT 1`, [artworkId]));
}

// A picture is a file as well as a row, and files are the server's alone: the store
// says here what to do with the pictures of batches that are gone for good.
let dropArtwork = null;
const onArtworkGone = (fn) => { dropArtwork = fn; };

// Delete the batches `where` picks for good. Answers how many.
async function forget(where, params) {
  const pictures = dropArtwork ? await db.all(`SELECT DISTINCT t.user_id, j.value AS id ${ARTWORK_IN} AND ${where}`, params) : [];
  const { changes } = await db.run(`DELETE FROM trash_items AS t WHERE ${where}`, params);
  for (const { user_id, id } of pictures) await dropArtwork(user_id, id);
  return changes;
}

const forgetThings = (userId, batchId = null) => (batchId === null
  ? forget(`t.user_id = ?`, [userId])
  : forget(`t.user_id = ? AND t.batch_id = ?`, [userId, String(batchId)]));

const purgeExpiredThings = (days = TRASH_DAYS) => forget(`t.deleted_at <= DATETIME('now', ?)`, [`-${days} days`]);

module.exports = {
  trashRows, trashThing, restoreThing, awaitPlace, listThings, forgetThings, purgeExpiredThings, artworkInTrash, onArtworkGone,
};
