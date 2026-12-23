// The order of a container's pages or rows (compartments.idx, from 1).
const db = require('../db');

async function loadCompartmentOrder(locationId) {
  return db.all(`SELECT * FROM compartments WHERE location_id = ? ORDER BY idx ASC`, [locationId]);
}

async function renumberCompartmentOrder(locationId, orderedIds) {
  if (!orderedIds || orderedIds.length === 0) return;

  const rows = await db.all(`SELECT id FROM compartments WHERE location_id = ? ORDER BY idx ASC, id ASC`, [locationId]);
  const tempBase = 1000000;

  // Existing data can already be stale or duplicated from prior failed moves.
  // Move everything to a temporary unique range first so we never create a
  // duplicate idx value while the final ordering is applied.
  for (let i = 0; i < rows.length; i++) {
    await db.run(`UPDATE compartments SET idx = ? WHERE id = ? AND location_id = ?`, [tempBase + i + 1, rows[i].id, locationId]);
  }

  for (let i = 0; i < orderedIds.length; i++) {
    await db.run(`UPDATE compartments SET idx = ? WHERE id = ? AND location_id = ?`, [i + 1, orderedIds[i], locationId]);
  }
}

module.exports = { loadCompartmentOrder, renumberCompartmentOrder };
