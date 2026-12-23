// Where an import puts its copies: all of them in one of the user's containers, or each in
// the one its row names (Bindarr's own export, Dragon Shield's folders), which is made
// where the user has none of that name.
//
// A copy that finds no room there, or that the container's rules refuse, comes in without
// a place, to be put away by hand. An add lets a full container run over into the others;
// hundreds of cards spread over every box with a gap would be a mess nobody asked for.
'use strict';
const db = require('../db');
const { placeCopies, defaultCompartmentPlan, LOCATION_TYPES, MAX_COMPARTMENTS } = require('./collectionHelpers');

// Containers one import makes at most. A file with more names than this has something else
// in that column.
const MAKE_MAX = 200;
const NAME_MAX = 200;
// What Bindarr's own exports say of a copy that is nowhere.
const NOWHERE = new Set(['unassigned', 'unsorted', 'none', '-']);

// The container a cell names, or ''.
function placeNamed(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX).trim();
  return NOWHERE.has(name.toLowerCase()) ? '' : name;
}
const keyOf = (name) => name.toLowerCase();

async function containersByName(userId) {
  const rows = await db.all(`SELECT id, name, type FROM locations WHERE user_id = ? ORDER BY id`, [userId]);
  const byName = new Map();
  for (const row of rows) {
    const key = keyOf(placeNamed(row.name));
    if (key && !byName.has(key)) byName.set(key, row);
  }
  return byName;
}

// The containers a file's rows name: [{ name, copies, id }], id null for one the user has
// yet to make, in the order the file names them.
async function placesNamed(owned, userId) {
  const named = new Map();
  for (const { item, copies } of owned) {
    if (!item.place) continue;
    const place = named.get(keyOf(item.place)) || { name: item.place, copies: 0, id: null };
    place.copies += copies;
    named.set(keyOf(item.place), place);
  }
  if (!named.size) return [];
  const own = await containersByName(userId);
  return [...named].map(([key, place]) => ({ ...place, ...(own.has(key) ? { name: own.get(key).name, id: own.get(key).id } : {}) }));
}

// A container's copies in the order they are in it: by page and pocket where the file says
// them (Bindarr's own), else as the file lists them. "Page 2" comes before "Page 10".
const natural = (a, b) => String(a || '').localeCompare(String(b || ''), 'en', { numeric: true });
const inOrder = (copies) => [...copies].sort((a, b) => natural(a.entry.item.place_page, b.entry.item.place_page)
  || natural(a.entry.item.place_slot, b.entry.item.place_slot));

// A container of this name for these copies: the kind the file says, a binder where the
// name or the file's pages say so, else a box. Big enough for all of them, kept in the
// order they go in, and for their game where they are all of one.
async function make(userId, name, copies) {
  const items = copies.map(c => c.entry.item);
  const said = items.map(item => item.place_type).find(type => LOCATION_TYPES.includes(type));
  const type = said || (/binder|album/i.test(name) || items.some(item => /^page\b/i.test(item.place_page || '')) ? 'Binder' : 'Box');
  const { count, capacity } = defaultCompartmentPlan(type);
  const games = new Set(copies.map(c => c.entry.game));
  return newContainer(userId, {
    name, type, game: games.size === 1 ? [...games][0] : 'any',
    count: Math.max(count, Math.ceil(copies.length / capacity)), capacity,
  });
}

// A container that keeps its cards in the order they go in, inside the caller's transaction.
async function newContainer(userId, { name, type, game, count, capacity }) {
  const { lastID } = await db.run(
    `INSERT INTO locations (name, type, sort_order, foil_sorting, rule_type, game, user_id)
     VALUES (?, ?, 'custom', 'normals_first', 'any', ?, ?)`,
    [name, type, game, userId]
  );
  await db.createCompartments(lastID, Math.min(MAX_COMPARTMENTS, count), capacity);
  return lastID;
}

// Give each of an import's copies ({ entry, ... }, entry as planImport made it) its place
// as `at` ({ location_id, compartment_id, position }), inside the import's transaction.
// `place` is a container's id or 'file'; `makePlaces` makes those the file names and the
// user does not have. Returns { placed, full, refused, made: [{ id, name }], touched }:
// `touched` are the compartments to rebalance once the copies are written.
async function placeImport(userId, copies, { place, makePlaces = false }) {
  const out = { placed: 0, full: 0, refused: 0, made: [], touched: [] };
  const groups = [];
  if (place === 'file') {
    const own = await containersByName(userId);
    const named = new Map();
    for (const copy of copies) {
      const name = copy.entry.item.place;
      if (!name) continue;
      if (!named.has(keyOf(name))) named.set(keyOf(name), { name, copies: [] });
      named.get(keyOf(name)).copies.push(copy);
    }
    for (const [key, { name, copies: list }] of named) {
      let id = own.has(key) ? own.get(key).id : null;
      if (!id && makePlaces && out.made.length < MAKE_MAX) {
        id = await make(userId, name, list);
        out.made.push({ id, name });
        for (const copy of list) copy.madePlace = id;
      }
      if (id) groups.push([id, inOrder(list)]);
    }
  } else if (place) {
    groups.push([place, copies]);
  }
  for (const [locationId, list] of groups) {
    const { placements, plan } = await placeCopies({
      locationId, userId, overflow: false,
      copies: list.map(({ entry }) => ({
        card_id: entry.cardId, printing: entry.printing, language: entry.item.language,
        favorite: entry.item.favorite, ...(entry.addedAt ? { added_at: entry.addedAt } : {}),
      })),
    });
    placements.forEach((found, i) => {
      if (found.compartment_id) {
        list[i].at = { location_id: found.location_id ?? locationId, compartment_id: found.compartment_id, position: found.position };
        out.placed++;
      } else if (found.rejected) out.refused++;
      else out.full++;
    });
    if (plan) out.touched.push(...plan.touched());
  }
  return out;
}

module.exports = { placeNamed, placesNamed, placeImport, newContainer, MAKE_MAX };
