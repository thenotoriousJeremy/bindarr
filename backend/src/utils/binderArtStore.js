const fs = require('fs');
const path = require('path');
const db = require('../db');
const { artworkInTrash, onArtworkGone } = require('./thingTrash');
const { Refusal } = require('./route');

// Binder artwork files, kept beside the database like card art so they ride the
// same persistent volume. One directory per user, one file per artwork row,
// named by numeric ids only: nothing the client sends becomes part of a path.
const ROOT = path.join(path.dirname(db.dbPath), 'binder-art');

// 12 MB covers a phone photo or a large scan. The long edge is capped at what a
// two-page spread of 3-wide pages needs at print resolution: about 400 mm at
// 300 dpi is ~4700 px, so 6000 leaves headroom without storing a 50 MP original.
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_EDGE = 6000;
// Decoding is bounded too, so a tiny file that claims to be 100k x 100k is
// refused by sharp before it allocates the pixels. 64 megapixels is more than a
// 12 MB photo or scan holds; the 256 it used to be was a gigabyte of RGBA for one
// decode, which a small file could ask for.
const MAX_INPUT_PIXELS = 8000 * 8000;
// A ceiling on what one account can park on disk. Each layer references one
// artwork, so this is far above anything a real binder needs.
const MAX_ARTWORKS_PER_USER = 200;
// Mask coordinates are bounded by the widest page the binder UI can draw
// (MAX_PAGE_COLUMNS in storage.js is 12) with room for tall pages.
const MAX_GRID = 64;
// The phone app has no filesystem (embedded/shims/fs.js), so no artwork.
const supported = !fs.noFiles;
const FORMATS = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const badImage = (message) => new Refusal(400, message);

function fileFor(userId, artworkId) {
  const user = Number(userId);
  const id = Number(artworkId);
  if (!Number.isInteger(user) || user <= 0 || !Number.isInteger(id) || id <= 0) {
    throw new Error('Invalid artwork id');
  }
  return path.join(ROOT, String(user), String(id));
}

// Validate and re-encode an upload. Re-encoding is the point, as with card art:
// the file served back is pixels sharp produced, never the uploaded bytes, and
// EXIF (a phone photo's GPS position, on a page that may be shared publicly) is
// dropped. rotate() with no argument applies the EXIF orientation first.
async function prepare(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badImage('Upload a JPEG, PNG or WebP picture');
  if (buffer.length > MAX_UPLOAD_BYTES) throw badImage('That picture is over 12 MB');
  const sharp = require('sharp');
  let meta;
  try {
    // The header only, so no pixel limit is needed to read it: the size is
    // checked just below, where it can be refused for what it is.
    meta = await sharp(buffer, { limitInputPixels: false }).metadata();
  } catch {
    throw badImage("Couldn't read that picture");
  }
  const mime = FORMATS[meta.format];
  if (!mime || !meta.width || !meta.height) throw badImage('Upload a JPEG, PNG or WebP picture');
  // Said here, from the header, rather than left to the decoder's refusal below,
  // which would read as "not a readable image".
  if (meta.width * meta.height > MAX_INPUT_PIXELS) throw badImage('That picture is too large. The limit is 64 megapixels.');

  let pipeline = sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true });
  if (meta.format === 'jpeg') pipeline = pipeline.jpeg({ quality: 92 });
  else if (meta.format === 'webp') pipeline = pipeline.webp({ quality: 92 });
  else pipeline = pipeline.png();
  let out;
  try {
    out = await pipeline.toBuffer({ resolveWithObject: true });
  } catch {
    throw badImage("Couldn't read that picture");
  }
  return { data: out.data, mime, width: out.info.width, height: out.info.height, bytes: out.data.length };
}

function write(userId, artworkId, data) {
  const file = fileFor(userId, artworkId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

// Absolute path of the stored file, or null when it is missing on disk.
function resolve(userId, artworkId) {
  const file = fileFor(userId, artworkId);
  return fs.existsSync(file) ? file : null;
}

function remove(userId, artworkId) {
  try { fs.unlinkSync(fileFor(userId, artworkId)); } catch { /* already gone */ }
}

function removeUser(userId) {
  const user = Number(userId);
  if (!Number.isInteger(user) || user <= 0) return;
  fs.rmSync(path.join(ROOT, String(user)), { recursive: true, force: true });
}

const posInt = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

function finiteIn(value, min, max) {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

// Validate a layer body. Returns { layer } or { error }.
function parseLayer(body) {
  const b = body || {};
  const artworkId = posInt(b.artwork_id);
  if (!artworkId) return { error: 'Pick a picture first' };
  const x = finiteIn(b.x_mm, -5000, 5000);
  const y = finiteIn(b.y_mm, -5000, 5000);
  const width = finiteIn(b.width_mm, 5, 5000);
  const rotationRaw = Number(b.rotation_deg ?? 0);
  if (x == null || y == null || width == null || !Number.isFinite(rotationRaw)) {
    return { error: "The artwork's position or size is out of range" };
  }
  const rotation = ((rotationRaw % 360) + 360) % 360;
  const pocketW = finiteIn(b.pocket_w_mm ?? 63, 20, 200);
  const pocketH = finiteIn(b.pocket_h_mm ?? 88, 20, 200);
  const gap = finiteIn(b.gap_mm ?? 0, 0, 30);
  if (pocketW == null || pocketH == null || gap == null) {
    return { error: 'Pockets can be 20 to 200 mm, with 0 to 30 mm between them' };
  }
  const spread = b.spread ? 1 : 0;
  if (!Array.isArray(b.mask) || b.mask.length > MAX_GRID * MAX_GRID * 2) {
    return { error: 'Pick the pockets for the artwork' };
  }
  const seen = new Set();
  const mask = [];
  for (const entry of b.mask) {
    const side = entry && entry.side === 'right' ? 'right' : 'left';
    const row = Number(entry && entry.row);
    const col = Number(entry && entry.col);
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0 || row >= MAX_GRID || col >= MAX_GRID) {
      return { error: "One of those pockets isn't on the page" };
    }
    if (side === 'right' && !spread) continue; // no right page without a spread
    const key = `${side}:${row}:${col}`;
    if (seen.has(key)) continue;
    seen.add(key);
    mask.push({ side, row, col });
  }
  return { layer: { artworkId, x, y, width, rotation, spread, mask, pocketW, pocketH, gap } };
}

function presentLayer(row) {
  let mask = [];
  try { mask = JSON.parse(row.mask || '[]'); } catch { mask = []; }
  return {
    compartment_id: row.compartment_id,
    artwork_id: row.artwork_id,
    x_mm: row.x_mm,
    y_mm: row.y_mm,
    width_mm: row.width_mm,
    rotation_deg: row.rotation_deg,
    spread: row.spread === 1,
    mask: Array.isArray(mask) ? mask : [],
    pocket_w_mm: row.pocket_w_mm,
    pocket_h_mm: row.pocket_h_mm,
    gap_mm: row.gap_mm,
    width: row.width,
    height: row.height,
  };
}

// Every layer on one container's pages. The owner check is the join on
// locations.user_id, so the share route and the owner route read the same rows
// through the same filter.
async function layersForLocation(locationId, ownerId) {
  const rows = await db.all(
    `SELECT l.*, a.width, a.height
       FROM binder_art_layers l
       JOIN compartments c ON c.id = l.compartment_id
       JOIN locations loc ON loc.id = c.location_id
       JOIN binder_artwork a ON a.id = l.artwork_id AND a.user_id = l.user_id
      WHERE loc.id = ? AND loc.user_id = ? AND l.user_id = ?
      ORDER BY c.idx ASC`,
    [locationId, ownerId, ownerId]
  );
  return rows.map(presentLayer);
}

// Drop an artwork no layer uses any more, on a page or in the trash: row and file.
async function dropIfUnused(userId, artworkId) {
  if (!artworkId) return;
  const used = await db.get(`SELECT 1 FROM binder_art_layers WHERE artwork_id = ? LIMIT 1`, [artworkId]);
  if (used || await artworkInTrash(artworkId)) return;
  await db.run(`DELETE FROM binder_artwork WHERE id = ? AND user_id = ?`, [artworkId, userId]);
  remove(userId, artworkId);
}

onArtworkGone(dropIfUnused);

module.exports = {
  prepare, write, resolve, remove, removeUser, presentLayer, layersForLocation, dropIfUnused,
  posInt, parseLayer, supported, ROOT, MAX_UPLOAD_BYTES, MAX_INPUT_PIXELS, MAX_ARTWORKS_PER_USER,
};
