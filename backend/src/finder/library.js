// One game's cards in memory, for the search box: every card name and the cards
// that have it, and the sets, so a keystroke is answered without reading the card
// table.
//
// Filled the first time a game is searched, from card_cache (the cards this install
// has looked at) and card_name_list (cards a source lists that nobody here has
// looked at yet, ./lists.js), then kept current by reading only the rows added
// since. Only what a typed line is matched on is kept: name, set, number, language.
// Prices, rarities and pictures change, so they are read for the few rows shown.
//
// CommonJS with no Node API: the phone's bundle runs it too.
'use strict';
const db = require('../db');
const games = require('../utils/games');
const { join, start } = require('../utils/backgroundWork');
const { codesOf } = require('../utils/setCodes');
const setSizes = require('./setSizes');
const { isUnspaced, fold, numberKey, createNameIndex } = require('../../../shared/cardFind.mjs');

const SLICE = 20000;                 // card_cache rows read per statement
const KEEP = 4;                      // games held for good once they have been searched
const SPARE_MS = 10 * 60 * 1000;     // the others, which All games asks for, while they are in use
const RELOAD_MS = 15 * 60 * 1000;    // rows renamed or deleted are noticed after this
const SETS_MS = 60 * 1000;

// Set ids as they are compared: sets.id is 'mtg-fdn' where a Magic card says 'fdn'.
const bareSet = (id) => games.bareSetId(id).toLowerCase();

// ---------------------------------------------------------------- other names

let toEnglish = null; // a Pokémon's name in any language, folded -> its English name
function englishPokemon(name) {
  if (!toEnglish) {
    toEnglish = new Map();
    const { POKEMON_TRANSLATIONS } = require('../utils/pokemonHelper');
    for (const [english, others] of Object.entries(POKEMON_TRANSLATIONS)) {
      for (const local of Object.values(others)) if (local && local !== english) toEnglish.set(fold(local), english);
    }
  }
  const unspaced = isUnspaced(name);
  for (const run of name.match(unspaced ? /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g : /[^\s-]+/g) || []) {
    // "わるいリザードン": the name after a word of up to four letters.
    for (let skip = 0; skip <= (unspaced ? 4 : 0) && skip < run.length - 1; skip++) {
      const english = toEnglish.get(fold(run.slice(skip)));
      if (english) return name.replace(run, `${run.slice(0, skip)} ${english} `).replace(/\s+/g, ' ').trim();
    }
  }
  return null;
}

// The other names a card is looked for by: the one printed on it, a Pokémon's
// English name on a card in another language, and "Mega" where the card says "M".
function otherNames(game, row) {
  const out = [];
  if (row.printed_name && row.printed_name !== row.name) out.push(row.printed_name);
  if (game === 'pokemon') {
    if (row.language && row.language !== 'English') out.push(englishPokemon(row.name));
    if (/^M [A-Z]/.test(row.name)) out.push(`Mega ${row.name.slice(2)}`);
  } else if (game !== 'mtg') {
    // The printings of a card told apart in its name: "Roronoa Zoro (025) (Parallel)".
    const bare = row.name.replace(/(?:\s*[([][^()[\]]*[)\]])+\s*$/, '');
    if (bare !== row.name) out.push(bare);
  }
  return out.filter(Boolean);
}

// Scryfall lists Magic's names without saying which matter, and "bolt" means
// Lightning Bolt. So the most played ones (magicStaples.json, most played first, from
// Scryfall's EDHREC order) have a weight, 150 down to 1, and count as that many more
// cards than they are here.
let played = null;
function playedWeight(name) {
  if (!played) {
    const names = require('./magicStaples.json');
    played = new Map(names.map((n, i) => [n, Math.ceil((names.length - i) / 10)]));
  }
  return played.get(name) || 0;
}

// ---------------------------------------------------------------- filling it

function put(lib, r, listed) {
  const known = lib.byId.get(r.id);
  if (known) { if (!listed) known.listed = false; return; }
  const both = lib.fronts.get(r.name);
  if (both && both.name !== r.name) lib.index.rename(both, r.name);
  const entry = lib.index.add(r.name, otherNames(lib.game, r));
  const row = {
    id: r.id, entry, set: bareSet(r.set_id), no: r.number == null ? '' : String(r.number), key: numberKey(r.number),
    lang: r.language || 'English', listed, date: 0,
    tail: null, // OP01-003 and LOB-EN003 are also just 3
  };
  const code = /-[a-z]*(\d+[a-z]?)$/.exec(row.key);
  if (code) row.tail = code[1];
  (entry.rows || (entry.rows = [])).push(row);
  lib.rows.push(row);
  lib.languages.add(row.lang);
  lib.byId.set(r.id, row);
  if (r.set_name) {
    const names = lib.setNames.get(row.set) || lib.setNames.set(row.set, new Map()).get(row.set);
    if (!names.has(r.set_name)) { names.set(r.set_name, row.lang); lib.setsAt = 0; }
  }
  if (r.types && !lib.seenTypes.has(r.types)) {
    lib.seenTypes.add(r.types);
    try { for (const t of JSON.parse(r.types)) addKind(lib, t); } catch { /* not a list */ }
  }
  if (r.rarity) addRarity(lib, r.rarity);
}

function addKind(lib, value) {
  const key = fold(value);
  if (key && !lib.kinds.has(key)) lib.kinds.set(key, { value, label: value });
}
function addRarity(lib, value) {
  const key = fold(value);
  const known = lib.rarities.get(key);
  if (!known) lib.rarities.set(key, [value]); else if (!known.includes(value)) known.push(value);
}

async function readCards(lib) {
  const { top } = await db.get('SELECT COALESCE(MAX(rowid), 0) AS top FROM card_cache');
  if (top < lib.seen) return false; // rows are gone: start over
  while (lib.seen < top) {
    const upTo = Math.min(top, lib.seen + SLICE);
    const rows = await db.all(
      `SELECT id, name, printed_name, set_id, set_name, number, language, types, rarity
         FROM card_cache WHERE rowid > ? AND rowid <= ? AND game = ?`, [lib.seen, upTo, lib.game]
    );
    for (const r of rows) put(lib, r, false);
    lib.seen = Math.max(lib.seen, upTo);
  }
  return true;
}

// Cards nobody has looked at yet; from a source that lists names only, the names.
//
// Scryfall lists a card with two faces by both ("Delver of Secrets // Insectile
// Aberration"), while such a card is kept by its front, and a split one ("Fire // Ice")
// is not. Which it is shows once a card of it is here; until then the front finds the
// same entry, unless it is a card of its own. `ref` is what Scryfall calls it.
async function readList(lib) {
  const rows = await db.all(
    `SELECT ref AS id, name, printed_name, set_id, number, language, looked_at FROM card_name_list WHERE game = ?`, [lib.game]
  );
  const listed = new Set(rows.map(r => r.name));
  for (const r of rows) {
    if (r.set_id) { put(lib, r, true); continue; }
    const weight = playedWeight(r.name);
    const [front, back] = r.name.split(' // ');
    const two = !!back && !listed.has(front);
    const entry = two && lib.index.get(front) ? lib.index.add(front, [r.name], weight) : lib.index.add(r.name, two ? [front] : [], weight);
    if (two) lib.fronts.set(front, entry);
    entry.ref = r.name;
    entry.weight = weight;
    entry.listed = true;
    entry.lookedAt = r.looked_at ? Date.parse(`${r.looked_at.replace(' ', 'T')}Z`) : 0;
  }
  lib.listed = rows.length;
}

// The sets, from the set list and, for a set it lacks (another language's, one only
// TCGplayer has), from the cards in it.
async function readSets(lib) {
  const rows = await db.all(
    `SELECT id, name, series, printed_total, total, release_date, ptcgo_code, symbol_url, logo_url FROM sets WHERE game = ?`, [lib.game]
  );
  if (lib.game === 'pokemon') lib.sizes = await setSizes.read();
  const sets = [];
  const setOf = new Map();
  for (const r of rows) {
    const id = bareSet(r.id);
    const codes = [r.ptcgo_code, ...(lib.game === 'pokemon' ? codesOf(r.id) : [])].map(c => String(c || '').toLowerCase());
    const set = {
      id, dbId: r.id, name: r.name, key: fold(r.name), ids: [id],
      codes: [...new Set([...codes, id, ...codes.map(c => c.replace(/[^a-z0-9]/g, ''))])].filter(Boolean),
      series: r.series || '', printed: r.printed_total || 0, total: r.total || r.printed_total || 0,
      date: /^\d{4}/.test(r.release_date || '') ? r.release_date.replace(/\//g, '-') : '',
      symbol: r.symbol_url || '', logo: r.logo_url || '',
    };
    set.time = Date.parse(set.date) || 0;
    sets.push(set);
    if (!setOf.has(id)) setOf.set(id, set);
  }
  // TCGplayer's copy of a Japanese set, tcgp-ja-m2a, goes by the set's own code as well,
  // unless an English set has it: sm8 is Lost Thunder.
  const taken = new Set(sets.flatMap(s => s.codes));
  const codesHere = (id) => [id, ...(/^tcgp-(?!en-)[a-z]{2}-(.+)$/.exec(id) || []).slice(1).filter(code => !taken.has(code))];
  for (const [id, names] of lib.setNames) {
    for (const [name, lang] of names) {
      const known = setOf.get(id);
      if (known && known.key === fold(name)) continue;
      const other = { ...(known || { id, dbId: id, series: '', printed: 0, total: 0, date: '', time: 0, symbol: '', logo: '' }), name, key: fold(name), ids: [id], codes: known ? [] : codesHere(id), lang };
      sets.push(other);
      if (!known) setOf.set(id, other);
    }
  }
  lib.sets = sets.filter(s => s.key);
  lib.setOf = setOf;
  for (const row of lib.rows) row.date = setOf.get(row.set)?.time || 0;
  lib.setsAt = Date.now();
}

const MAGIC_KINDS = { colorless: { value: '', label: 'Colorless' }, multicolor: { value: '*', label: 'Multicolor' } };

async function build(game) {
  const lib = {
    game, index: createNameIndex(), rows: [], byId: new Map(), fronts: new Map(), sets: [], setOf: new Map(), setNames: new Map(),
    kinds: new Map(), rarities: new Map(), seenTypes: new Set(), languages: new Set(), sizes: new Map(), seen: 0, listed: 0, setsAt: 0, builtAt: Date.now(),
  };
  if (game === 'mtg') for (const [key, kind] of Object.entries(MAGIC_KINDS)) lib.kinds.set(key, kind);
  await readCards(lib);
  await readList(lib);
  await readSets(lib);
  return lib;
}

// ---------------------------------------------------------------- one per game

const held = new Map(); // game -> { lib, building, usedAt }, the last one used last
let tidying = null;

// Let go of the games past KEEP that have not been searched for a while.
function tidy() {
  clearTimeout(tidying);
  for (const [game, slot] of held) {
    if (held.size <= KEEP) return;
    if (!slot.lib) continue;
    const left = slot.usedAt + SPARE_MS - Date.now();
    if (left <= 0) { held.delete(game); continue; }
    tidying = setTimeout(tidy, left);
    if (tidying.unref) tidying.unref();
    return;
  }
}

function rebuild(game, slot) {
  slot.building = build(game).then(
    (lib) => { slot.lib = lib; slot.building = null; return lib; },
    (error) => { slot.building = null; if (!slot.lib) held.delete(game); throw error; }
  );
  return slot.building;
}

// The game's library, holding every card written so far.
async function open(game) {
  let slot = held.get(game);
  if (slot && !slot.lib) return join(slot.building);
  if (slot) held.delete(game); else slot = { lib: null, building: null };
  slot.usedAt = Date.now();
  held.set(game, slot);
  tidy();
  if (!slot.lib) return rebuild(game, slot);

  const { lib } = slot;
  if (!(await readCards(lib))) return slot.building ? join(slot.building) : rebuild(game, slot);
  if (Date.now() - lib.setsAt > SETS_MS) await readSets(lib);
  if (Date.now() - lib.builtAt > RELOAD_MS && !slot.building) {
    lib.builtAt = Date.now();
    start('finder: reload', () => rebuild(game, slot)).catch(e => console.error(`Search: could not reload the ${game} cards:`, e.message));
  }
  return lib;
}

// Whether a card's set is of the size after the slash of a typed number.
function isOfSize(lib, row, size) {
  const own = setSizes.sizeOf(lib.sizes, row.lang, row.set);
  if (own != null) return own === size;
  const set = lib.setOf.get(row.set);
  return !!set && (set.printed === size || set.total === size);
}

// Have the sizes of other languages' sets fetched, for the next search.
function ensureSizes(lib) {
  if (lib.game === 'pokemon') setSizes.ensure(lib.languages, () => { lib.setsAt = 0; });
}

// A list was fetched or a name looked up: the next search reads it all again.
function forget(game) {
  held.delete(game);
}

module.exports = { open, forget, isOfSize, ensureSizes, bareSet, englishPokemon };
