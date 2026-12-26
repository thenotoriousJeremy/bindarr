// Binder page artwork in a full backup (routes/backup.js): where each picture sits,
// and the picture files themselves, so they survive a move to another server.
const fs = require('fs');
const db = require('../db');
const store = require('./binderArtStore');

// Picture bytes one backup carries. As base64 this has to fit, with the rest of the
// account, under what a restore accepts (server.js: 100 MB for a member).
const MAX_BACKUP_BYTES = 48 * 1024 * 1024;

const layersOf = (userId) => db.all(
  `SELECT l.*, loc.name AS place, loc.type AS place_type, c.idx AS page
     FROM binder_art_layers l JOIN compartments c ON c.id = l.compartment_id
     JOIN locations loc ON loc.id = c.location_id
    WHERE l.user_id = ? ORDER BY l.id`,
  [userId]
);
const artworksOf = (userId) => db.all(`SELECT * FROM binder_artwork WHERE user_id = ? ORDER BY id`, [userId]);

// The backup's two sections. None at all where there are no files (the phone app):
// an empty section would read as "this account has no artwork" on restore.
// A picture past the size limit goes without its data.
async function dump(userId) {
  if (!store.supported) return {};
  const layers = await layersOf(userId);
  const used = new Set(layers.map(l => l.artwork_id));
  let size = 0;
  const artworks = (await artworksOf(userId)).filter(a => used.has(a.id)).map(({ user_id: _, ...art }) => {
    const file = store.resolve(userId, art.id);
    if (!file || size + art.bytes > MAX_BACKUP_BYTES) return art;
    size += art.bytes;
    return { ...art, data: fs.readFileSync(file).toString('base64') };
  });
  return {
    binder_artwork: artworks,
    binder_art_layers: layers.map(({ user_id: _u, place: _p, place_type: _t, page: _g, ...layer }) => layer),
  };
}

// The picture of this account's that `art` was dumped from, when it is still here.
async function stillHere(userId, art) {
  const row = await db.get(
    `SELECT id FROM binder_artwork WHERE id = ? AND user_id = ? AND bytes = ? AND width = ? AND height = ? AND created_at = ?`,
    [art.id, userId, art.bytes, art.width, art.height, art.created_at]
  );
  return row && store.resolve(userId, row.id) ? row.id : null;
}

// The restore's part, in two halves. This one runs before its transaction: decoding
// is slow, and every picture from the file is checked and re-encoded as an upload is.
async function prepare(userId, data) {
  const list = (key) => (Array.isArray(data[key]) ? data[key].filter(Boolean) : []);
  const inFile = Array.isArray(data.binder_art_layers);
  if (!store.supported) return { inFile, lost: list('binder_art_layers').length };
  if (!inFile) return { inFile };
  const pictures = new Map();
  for (const art of list('binder_artwork').slice(0, store.MAX_ARTWORKS_PER_USER)) {
    let fresh = null;
    if (!(await stillHere(userId, art)) && typeof art.data === 'string'
        && art.data.length <= store.MAX_UPLOAD_BYTES * 4 / 3 + 4) {
      fresh = await store.prepare(Buffer.from(art.data, 'base64')).catch(() => null);
    }
    pictures.set(art.id, { art, fresh });
  }
  return { inFile, pictures, layers: list('binder_art_layers') };
}

// Read before the restore deletes the account's containers, which takes the layers
// with them: what a backup without artwork puts back.
const keep = (userId, prepared) => (store.supported && !prepared.inFile ? layersOf(userId) : []);

const placeKey = (name, type, idx) => JSON.stringify([String(name).toLowerCase(), type, idx]);

// Inside the restore's transaction, once the pages are back. `compMap` is the file's
// page id to the new one; `written` collects the files made, for the caller to remove
// if the transaction fails. Answers how many pictures found no way back.
async function restore(userId, prepared, { kept, compMap, locations, compartments, written }) {
  if (!store.supported) return prepared.lost;
  let lost = 0;
  const taken = new Set();
  const put = async (layer, compartmentId, artworkId) => {
    let mask = layer.mask;
    try { mask = JSON.parse(layer.mask); } catch { /* refused below */ }
    const { layer: l } = store.parseLayer({ ...layer, mask, artwork_id: artworkId });
    if (!l || !compartmentId || taken.has(compartmentId)) { lost++; return; }
    taken.add(compartmentId);
    await db.run(
      `INSERT INTO binder_art_layers
         (user_id, compartment_id, artwork_id, x_mm, y_mm, width_mm, rotation_deg, spread, mask, pocket_w_mm, pocket_h_mm, gap_mm)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, compartmentId, l.artworkId, l.x, l.y, l.width, l.rotation, l.spread, JSON.stringify(l.mask), l.pocketW, l.pocketH, l.gap]
    );
  };

  if (!prepared.inFile) {
    // A page is the same page by its container's name and type and its number.
    const places = new Map(locations.map(l => [l.id, l]));
    const pages = new Map();
    for (const c of compartments) {
      const place = places.get(c.location_id);
      if (place && compMap.has(c.id)) pages.set(placeKey(place.name, place.type, c.idx), compMap.get(c.id));
    }
    for (const layer of kept) await put(layer, pages.get(placeKey(layer.place, layer.place_type, layer.page)), layer.artwork_id);
    return lost;
  }

  const ids = new Map();
  for (const [fileId, { art, fresh }] of prepared.pictures) {
    let id = await stillHere(userId, art);
    if (!id && fresh) {
      id = (await db.run(
        `INSERT INTO binder_artwork (user_id, mime, width, height, bytes) VALUES (?, ?, ?, ?, ?)`,
        [userId, fresh.mime, fresh.width, fresh.height, fresh.bytes]
      )).lastID;
      written.push(id);
      store.write(userId, id, fresh.data);
    }
    if (id) ids.set(fileId, id);
  }
  for (const layer of prepared.layers) await put(layer, compMap.get(layer.compartment_id), ids.get(layer.artwork_id));
  return lost;
}

module.exports = { dump, prepare, keep, restore, MAX_BACKUP_BYTES };
