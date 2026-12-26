// What a copy was when it left in a deal, kept on its line for good.
//
// A given card leaves through the trash (utils/collectionTrash), which purges it
// after 30 days; the line's item_snapshot keeps only what history shows of it. So
// each given line also carries entry_json: the copy's whole collection row, the
// names of its tags, and the sealed purchase (the lot) it was opened from. A given
// sealed unit is deleted outright, so its line keeps the purchase it came from.
//
// The names are copied, not only the ids: a tag or a purchase deleted later does
// not take its name out of the record of what was sold.
//
// entry_json shapes (version 1):
//   card:   { version, entry: { ...collection row }, tags: [name], lot: LOT | null }
//   sealed: { version, unit_id, purchase: PURCHASE | null }
//   LOT = { sealed_unit_id, ...PURCHASE }, PURCHASE = { sealed_purchase_id,
//         product_name, set_name, sealed_type, store, purchase_date, unit_price }
//
// db and plain JavaScript only: the phone records deals too.
'use strict';

const db = require('../db');

const VERSION = 1;

async function purchaseOf(purchaseId) {
  if (purchaseId == null) return null;
  const p = await db.get(
    `SELECT id, product_name, set_name, sealed_type, store, purchase_date, unit_price
       FROM sealed_purchases WHERE id = ?`,
    [purchaseId]
  );
  if (!p) return null;
  return {
    sealed_purchase_id: p.id,
    product_name: p.product_name,
    set_name: p.set_name,
    sealed_type: p.sealed_type,
    store: p.store,
    purchase_date: p.purchase_date,
    unit_price: p.unit_price,
  };
}

// The lot a copy was opened from: its sealed unit and that unit's purchase. A unit
// that no longer exists still names itself, so the link is not lost outright. A unit
// that isn't `userId`'s (their claim, else their purchase: the card list's rule) is
// no lot of theirs: a copy can still name one, and its store and price are private.
async function lotOf(sealedUnitId, userId) {
  if (sealedUnitId == null) return null;
  const unit = await db.get(
    `SELECT u.purchase_id, COALESCE(u.claimed_by_user_id, p.user_id) AS owner_id
       FROM sealed_units u JOIN sealed_purchases p ON p.id = u.purchase_id WHERE u.id = ?`,
    [sealedUnitId]
  );
  if (unit && unit.owner_id !== userId) return null;
  const purchase = unit ? await purchaseOf(unit.purchase_id) : null;
  return { sealed_unit_id: sealedUnitId, ...(purchase || {}) };
}

// A line's entry_json after an account restore, which renumbers purchases and units:
// the lot's ids become the restored ones (the maps are the file's id to the new
// one), or null for one the file didn't hold. The names stay.
function remapEntryJson(json, unitMap, purchaseMap) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  if (!data) return null;
  const move = (holder, key, map) => {
    if (holder && holder[key] != null) holder[key] = map.get(holder[key]) ?? null;
  };
  move(data, 'unit_id', unitMap);
  move(data.entry, 'sealed_unit_id', unitMap);
  move(data.lot, 'sealed_unit_id', unitMap);
  move(data.lot, 'sealed_purchase_id', purchaseMap);
  move(data.purchase, 'sealed_purchase_id', purchaseMap);
  return JSON.stringify(data);
}

async function tagNames(tagIds) {
  const ids = [...new Set((tagIds || []).filter(id => id != null))];
  if (!ids.length) return [];
  const rows = await db.all(`SELECT name FROM tags WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY name`, ids);
  return rows.map(r => r.name);
}

// From a collection row and its tag ids: the copy as it was, as JSON.
async function cardEntryFrom(row, tagIds) {
  return JSON.stringify({
    version: VERSION,
    entry: row,
    tags: await tagNames(tagIds),
    lot: await lotOf(row.sealed_unit_id, row.user_id),
  });
}

// A copy still in the collection, read now: call it before the copy leaves.
// `tagsOf` is the entry whose tags it had: copies split off an entry for a deal
// (externalTransfers splitOff) take its columns but not its tags.
async function cardEntryJson(entryId, userId, tagsOf = entryId) {
  const row = await db.get(`SELECT * FROM collection WHERE id = ? AND user_id = ?`, [entryId, userId]);
  if (!row) return null;
  const tags = await db.all(`SELECT tag_id FROM collection_tags WHERE collection_id = ?`, [tagsOf]);
  return cardEntryFrom(row, tags.map(t => t.tag_id));
}

async function sealedEntryJson(unitId, purchaseId) {
  return JSON.stringify({ version: VERSION, unit_id: unitId, purchase: await purchaseOf(purchaseId) });
}

// The fill, at every boot, for lines recorded without entry_json (before it existed,
// or by a version that did not write it): a given card line
// whose copy is still in the trash takes the trashed row, and the tags the trash
// kept with it (links_json). Lines whose copy is gone for good stay NULL; their
// item_snapshot is all there is. Returns how many lines were filled.
async function backfillFromTrash() {
  // Most boots have nothing to fill, or only lines whose copy is long gone: read
  // the trash once, and do the lookups only for a line that still lacks its copy.
  const unfilled = new Set((await db.all(
    `SELECT id FROM external_transaction_items
      WHERE entry_json IS NULL AND direction = 'given' AND item_type = 'card'`
  )).map(line => line.id));
  if (!unfilled.size) return 0;
  const trashed = await db.all(
    `SELECT entry_id, row_json, links_json FROM collection_trash
      WHERE links_json LIKE '%"external_transaction_items"%'`
  );
  let filled = 0;
  for (const t of trashed) {
    let row;
    let links;
    try {
      row = JSON.parse(t.row_json);
      links = JSON.parse(t.links_json);
    } catch {
      continue;
    }
    const lines = (links.external_transaction_items || []).filter(line => unfilled.has(line.id));
    if (!lines.length) continue;
    const tagIds = (links.collection_tags || []).map(link => link.tag_id);
    const json = await cardEntryFrom(row, tagIds);
    for (const line of lines) {
      const result = await db.run(
        `UPDATE external_transaction_items SET entry_json = ? WHERE id = ? AND entry_json IS NULL`,
        [json, line.id]
      );
      filled += result.changes;
    }
  }
  return filled;
}

module.exports = { cardEntryJson, sealedEntryJson, backfillFromTrash, remapEntryJson, VERSION };
