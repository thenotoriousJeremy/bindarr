// The card-list import behind POST /api/import, in the steps its preview and its
// write share: read the file into items, check each item, find the card each one
// is, plan what would be written, and then either describe the plan or write it.
//
// A preview takes every step but the last and writes nothing to the collection,
// its tags or its history (looking a card up caches the card, as any search
// does). It names the card it found for each row under a short key (keyOf), and
// the import the person then confirms sends those back, with the card they picked
// for each ambiguous row, so writing does not ask the providers about every row a
// second time.
//
// The Import page asks for more (`suggest`): the lines that need an answer, each with
// what is off about it and the cards it could mean (finder/suggest.js), and what is
// here from an earlier import (importedBefore.js). It then sends every card it
// decided on (`onlyChoices`), and where they go (importPlaces.js).
'use strict';

const db = require('../db');
const scryfallApi = require('../scryfallApi');
const cardApi = require('./cardApi');
const games = require('./games');
const pokemonProvider = require('./pokemonProvider');
const languages = require('./languages');
const csv = require('./csvMappers');
const { matcher, normName } = require('./setCatalogueMatch');
const { byCode } = require('./setCodes');
const { clampImportQuantity } = require('./requestBounds');
const { copyValue, valuationOf } = require('./priceHelpers');
const { recordEvents, newBatchId } = require('./collectionHistory');
const { wantCards } = require('./defaultWishlist');
const { importedBefore, gradeText } = require('./importedBefore');
const { placeNamed, placesNamed, placeImport } = require('./importPlaces');
const { briefFields } = require('./cardBrief');
const { rebalanceCompartments } = require('./compartmentSort');
const { usualFinish } = require('../../../shared/copyAttributes.mjs');
const { readCardLine, sectionOf } = require('../../../shared/decklist.mjs');
const { CONDITIONS, PRINTINGS, GRADERS, readAddedAt, printingAllowed } = require('../routes/collection/shared');

// Every row can cost a provider lookup and the whole file is written in one
// transaction, so a file has to be bounded. Bigger collections import in parts.
// Rows of no copies do not count: Dreamborn lists every card, owned or not.
const MAX_IMPORT_ROWS = 5000;
// And so do the copies: a copy is a row (#64), so five thousand rows of 9,999
// is fifty million INSERTs, all made while the import's transaction holds the
// database. This many takes a few seconds.
const MAX_IMPORT_COPIES = 50000;
const NOTES_MAX = 4000;          // as routes/collection/edit.js
const TAG_LIMIT = 500;           // as routes/tags.js
const MAX_CANDIDATES = 12;
// Rows a preview describes one by one; its counts cover the whole file.
const PREVIEW_ROWS = 500;
const CHUNK = 200;
const AT_ONCE = 6;               // requests to a card's source side by side, as tcgdexApi's
const PICKED_MAX = 400;          // cards picked from a source's list that one import fetches

const fail = (status, body) => ({ error: { status, body } });
const blank = (value) => value == null || String(value).trim() === '';
const holes = (list) => list.map(() => '?').join(',');

// `fn` for every item, a few at a time. Past `until` no new one is begun.
async function sideBySide(items, fn, until = Infinity) {
  let next = 0;
  const work = async () => { while (next < items.length && Date.now() < until) await fn(items[next++]); };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, work));
}

// --- Reading ---------------------------------------------------------------------

// The file a request sent -> { kind, items, ownFormat, ...what is known about it },
// or { error: { status, body } }:
//   json     Bindarr's JSON export (or GET /collection's rows), items as they are
//   manabox  a decklist ("2 Sol Ring (C21) 263 *F*"), ManaBox's text export, or a
//            list of names ("1 Sol Ring", or "Sol Ring" where no line has a count);
//            Magic unless `game` names another. `loose` are the lines of a list
//            with counts that have none: headings, or a card whose count was forgotten
//   else     CSV, read by csvMappers. `preset` overrides the app the header row
//            says it is (`format` may name one, as older clients sent it), and
//            `mapping` says outright which column is which.
// `ownFormat` marks a Bindarr file, whose blank price paid stays blank.
function readImportFile({ format = 'internal', data, preset = null, mapping = null, game = null }) {
  const kind = String(format).toLowerCase();
  if (kind === 'json') {
    let items;
    try {
      items = typeof data === 'string' ? JSON.parse(data) : data;
    } catch {
      return fail(400, { error: "data isn't valid JSON" });
    }
    if (!Array.isArray(items) || !items.every(item => item && typeof item === 'object' && !Array.isArray(item))) {
      return fail(400, { error: "Couldn't read that file", code: 'import_invalid' });
    }
    return { kind: 'json', ownFormat: true, items: items.map((item, i) => ({ ...item, row: i + 1, raw: item })) };
  }
  if (kind === 'manabox') {
    let items = listItems(data);
    let loose = looseLines(data);
    // No line has a count: a list of names, one copy of each.
    if (!items.length && loose.length) {
      items = listItems(oneOfEach(data, loose));
      loose = [];
    }
    items.push(...loose);
    // A list is Magic's unless the person says whose it is (a Pokémon Live list,
    // a Lorcana one): nothing in the lines says.
    const listGame = games.isGame(game) ? game : null;
    if (listGame) for (const item of items) item.game = listGame;
    if (items.length === 0) return fail(400, { error: 'This list has no cards', code: 'manabox_empty' });
    // A list marks its foils and says nothing of the rest, which may only come in one.
    for (const item of items) item.finish_said = item.printing !== 'Normal';
    return { kind: 'text', ownFormat: false, items: items.filter(item => !item.loose), game: listGame || 'mtg', loose };
  }
  const noHeaders = fail(400, { error: 'That CSV is empty or has no header row', code: 'csv_no_headers' });
  if (typeof data !== 'string') return noHeaders;
  const file = csv.parseCsvImport(data, { preset: preset || (csv.presetById(kind) ? kind : null), mapping, game });
  if (!file.headers.length || !file.rowCount) return noHeaders;
  if (file.error) return fail(400, { error: file.error.error, code: file.error.code, params: file.error.params });
  return { kind: 'csv', ownFormat: file.preset === 'bindarr', ...file };
}

const flag = (value) => (csv.flagFrom(value) ? 1 : 0);

// One item, from whichever reader, in the shape every later step reads: values the
// collection's CHECK constraints accept, numbers as numbers, flags as 0/1. A JSON
// file is written by hand as often as by Bindarr, so nothing in it is trusted to
// be in range; anything unreadable becomes the default rather than sinking the
// file, as one odd quantity never did.
// The games from TCGplayer's catalogue number a card with its set, "OP01-025", and their
// deck apps write that alone ("4xOP01-025") or after the name: { name, number }.
const CARD_CODE = /^[A-Z]{1,5}\d{0,3}-[A-Z]{0,3}\d{2,4}[A-Z]?$/i;
function codeInName(item, game) {
  if (games.get(game)?.provider !== 'tcgcsv' || !blank(item.collector_number || item.number)) return {};
  const [, name, number] = /^(.*?)[\s([]*(\S+?)[)\]]?\s*$/.exec(String(item.name ?? '').slice(0, 500)) || [];
  return CARD_CODE.test(number || '') ? { name, number } : {};
}

function normalizeItem(item) {
  const id = blank(item.card_id || item.id) ? null : String(item.card_id || item.id);
  const grader = GRADERS.find(g => g.toLowerCase() === String(item.grader ?? '').trim().toLowerCase()) || 'Raw';
  // A raw card has no grade and no cert by definition (routes/collection/add.js).
  const graded = grader !== 'Raw';
  const grade = graded && !blank(item.grade) ? Number(String(item.grade).trim().replace(',', '.')) : null;
  const value = blank(item.market_value) ? 0 : csv.parsePrice(item.market_value);
  const trade = parseInt(item.trade_quantity, 10);
  // The id says which game a row is before the file's Game column does: Bindarr's
  // own exports carried no Game column until the registry change, so every Magic
  // and Lorcana row in an older backup reads as Pokémon.
  const game = cardApi.gameOf(id, item.game) || item.game;
  return {
    ...item,
    ...codeInName(item, game),
    card_id: id || undefined,
    game,
    condition: CONDITIONS.includes(item.condition) ? item.condition : csv.conditionFrom(item.condition).condition,
    printing: PRINTINGS.includes(item.printing) ? item.printing : (csv.printingFrom(item.printing) || 'Normal'),
    // Whether the file says the finish at all; one it leaves open is the card's usual.
    finish_said: item.finish_said == null ? !blank(item.printing) : !!item.finish_said,
    language: languages.LANGUAGES.some(l => l.name === item.language) ? item.language : csv.languageFrom(item.language),
    purchase_price: blank(item.purchase_price) ? null : csv.parsePrice(item.purchase_price),
    trade_quantity: Number.isInteger(trade) && trade > 0 ? trade : 0,
    notes: blank(item.notes) ? '' : String(item.notes).slice(0, NOTES_MAX),
    tags: csv.tagsFrom(item.tags),
    is_trade: flag(item.is_trade),
    favorite: flag(item.favorite),
    signed: flag(item.signed),
    altered: flag(item.altered),
    misprint: flag(item.misprint),
    proxy: flag(item.proxy),
    grader,
    grade: Number.isFinite(grade) && grade > 0 && grade <= 10 ? grade : null,
    cert_number: graded && !blank(item.cert_number) ? String(item.cert_number).trim().slice(0, 64) : null,
    // What the owner said a copy is worth, kept as theirs ('manual') unless the
    // file says where it came from, so a price refresh leaves it alone.
    market_value: value > 0 ? value : null,
    market_value_source: value > 0
      ? (typeof item.market_value_source === 'string' && item.market_value_source.trim() ? item.market_value_source.trim().slice(0, 40) : 'manual')
      : null,
    market_value_at: value > 0 && typeof item.market_value_at === 'string' ? (readAddedAt(item.market_value_at).value || null) : null,
    // The container it is in, and where in it, as Bindarr's own files say them.
    place: placeNamed(item.place ?? item.location_name),
    place_type: item.location_type,
    place_page: item.place_page ?? item.sub_location_1,
    place_page_number: item.place_page_number ?? item.compartment_idx,
    place_slot: item.place_slot ?? item.sub_location_2,
  };
}

// How many copies a row states: blank is one, anything below one or unreadable is
// none. A row of none names a card the file's owner does not have, and is skipped
// (`|| 1` used to import one copy of it).
const statedCopies = (item) => (item.quantity == null || item.quantity === '' ? 1 : parseInt(item.quantity, 10));

// Lines that name a card but not its printing ("1 Sol Ring", "2 Lightning Bolt
// (LEA)"), which parseManaboxText leaves out (#193): a list typed by hand, or
// copied from a site that leaves the set out. Read by the same decklist reader as
// the printings (csvMappers parseDecklist: section headings, "SB:" lines, MTG
// Arena's companion counted once), and grouped by name, set and finish the way it
// groups them, each naming the first line it was read from. Every line needs its
// count ("1 Sol Ring"): a bare name reads as a category heading.
function nameOnlyItems(data) {
  if (typeof data !== 'string') return [];
  const items = new Map();
  for (const parsed of csv.parseDecklist(data)) {
    if (parsed.set_code && parsed.collector_number) continue;
    const printing = parsed.etched ? 'Etched' : (parsed.foil ? 'Holofoil' : 'Normal');
    const set = parsed.set_code || '';
    const key = `${normName(parsed.name)}|${set.toLowerCase()}|${printing}`;
    const item = items.get(key) || {
      name: parsed.name,
      ...(set ? { set_code: set } : {}),
      quantity: 0,
      condition: 'Near Mint',
      printing,
      game: 'mtg',
      row: parsed.row,
      raw: { line: parsed.line },
    };
    item.quantity += parsed.quantity;
    items.set(key, item);
  }
  return [...items.values()].filter(item => item.quantity > 0);
}

// A list's lines as items: those naming a printing and those naming a card only, in the
// order they are written.
const listItems = (data) => [...csv.parseManaboxText(data, { lines: true }), ...nameOnlyItems(data)].sort((a, b) => a.row - b.row);

// The lines that are no card as a list is read, no comment and no part of a deck: most
// likely headings ("Creatures (24)"). As items, for the one that is a card's name.
const linesOf = (data) => String(data).split(/\r?\n/);
function looseLines(data) {
  if (typeof data !== 'string') return [];
  return linesOf(data).map((text, i) => ({ row: i + 1, line: text.trim() }))
    .filter(({ line }) => line && line.length <= 150 && !/^(?:\/\/|#|sb:)/i.test(line) && /\p{L}/u.test(line) && !sectionOf(line) && !readCardLine(line))
    .map(({ row, line }) => ({ name: line, quantity: 1, condition: 'Near Mint', printing: 'Normal', game: 'mtg', row, raw: { line }, loose: true }));
}

// The same list with a count of one before each of those lines.
function oneOfEach(data, loose) {
  const rows = new Set(loose.map(item => item.row));
  return linesOf(data).map((text, i) => (rows.has(i + 1) ? `1 ${text.trim()}` : text)).join('\n');
}

// --- Finding the cards ------------------------------------------------------------

// Rows that name the same printing are resolved once.
const importKey = (item) => JSON.stringify([item.card_id, item.game, item.set_code || item.set_id,
  item.set_name, item.collector_number || item.number, item.language, item.name]);

// A short, stable name for a row's key, which a preview hands out and a confirmed
// import sends back with the card for it: cyrb53, 53 bits, so two of a file's five
// thousand rows sharing one is a one-in-a-billion event.
function keyOf(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// A line without a count is asked about apart from one with a count and the same name.
const looseKey = (item) => keyOf(`loose|${importKey(item)}`);

// Those a person said are cards, as items of the card they picked.
function looseChosen(file, choices) {
  const items = [];
  for (const line of file.loose || []) {
    const chosen = choices.get(looseKey(normalizeItem(line)));
    if (!chosen) continue;
    const item = normalizeItem({ ...line, card_id: chosen });
    choices.set(keyOf(importKey(item)), chosen);
    items.push(item);
  }
  return items;
}

const SCRYFALL_UUID = /^mtg-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A card a provider search turned up, as a preview offers it for an ambiguous row.
function candidateOf(card) {
  return {
    card_id: card.id,
    name: card.printed_name || card.name || '',
    set_id: games.bareSetId(card.set_id || ''),
    set_name: card.set_name || '',
    number: card.number || '',
    rarity: card.rarity || '',
    image_url: card.image_url || '',
  };
}

// The one card a set+number search means: the only result, or the only one with
// the row's name. Several are ambiguous and are offered, never guessed at.
function pick(cards = [], name) {
  const named = cards.filter(c => normName(c.name) === normName(name));
  if (named.length === 1) return { cardId: named[0].id };
  if (named.length === 0 && cards.length === 1) return { cardId: cards[0].id };
  const options = named.length ? named : cards;
  if (!options.length) return { reason: 'not_found' };
  return { candidates: options.slice(0, MAX_CANDIDATES).map(candidateOf) };
}

// Turn one imported row into a card that is really in card_cache:
// { cardId }, { candidates } or { reason }.
//
// This used to mint an id from the row itself (`<set>-<number>`, or the name as a
// slug) and insert a placeholder card_cache row with no image and the file's
// price. No provider ever saw it, so the card showed blank art and $0.00 forever,
// and the TCGCSV sweep, which prices by set and number, skipped it (#75). A row is
// now imported only when the provider that minted its id, or the game's provider
// by set and number, actually has the card. A name alone names every printing of
// the card, so it is searched for and the printings offered (resolveByName); Magic's
// were asked of Scryfall by name already (resolveMtg).
async function resolveOne(item, user, setsFor) {
  const id = item.card_id;
  const game = cardApi.gameOf(id, item.game) || games.parseGame(item.game);
  if (!game) return { reason: 'unknown_game' };
  if (id) {
    if (await db.get(`SELECT id FROM card_cache WHERE id = ?`, [id])) return { cardId: id };
    const card = await cardApi.getCardById(id, { game, tcgApiKey: user.tcg_api_key }).catch(() => null);
    if (card) return { cardId: card.id };
  }

  // A custom card exists only on the instance it was typed into (and wherever
  // someone typed the same one): the very same set, number and name, or nothing.
  if (game === 'custom' && (id || item.set_name || item.set_id || item.set_code)) {
    const same = await require('../customApi').findCard({
      set_name: item.set_name, set_id: item.set_id || item.set_code, name: item.name,
      number: item.collector_number || item.number,
    });
    return same ? { cardId: same.id } : { reason: 'not_found' };
  }

  const number = String(item.collector_number || item.number || '').split('/')[0].trim();
  const set = item.set_code || item.set_id || item.set_name;
  // A number that has its set in it needs no other word for that.
  if (!set && !id && games.get(game).provider === 'tcgcsv' && CARD_CODE.test(number)) {
    const { cards } = await (await cardApi.apiForGame(game)).searchCards({ number, limit: 250 });
    return pick(cards, item.name);
  }
  if (!number && !id && !blank(item.name)) {
    return game === 'mtg' ? { reason: 'not_found' } : resolveByName(item, game, user, setsFor);
  }
  if (!number || !set) return { reason: id ? 'not_found' : 'missing_identity' };
  // Magic set+number rows were already asked of Scryfall in batches (resolveMtg);
  // one that reaches here is a printing Scryfall does not have.
  if (game === 'mtg') return { reason: 'not_found' };

  // Every game but Pokémon has one provider, and it searches by set + number.
  if (game !== 'pokemon') {
    const api = await cardApi.apiForGame(game);
    if (!api) return { reason: 'unknown_game' };
    const { cards } = await api.searchCards({ set, number, limit: 250 });
    return pick(cards, item.name);
  }

  const lang = languages.toCode(item.language || 'English');
  const api = await pokemonProvider.apiFor(lang);
  // The file's set column, as the provider that will be asked numbers it: a
  // pokemontcg.io export says sv1 where TCGdex says sv01, and many apps write the
  // set NAME there instead of any code.
  const setRow = (await setsFor(api, lang))(set, item.set_name || set, number);
  if (!setRow) return { reason: 'set_not_found' };
  const { cards } = await api.searchCards({ set: setRow.id, number, lang, apiKey: user.tcg_api_key, limit: 250 });
  return pick(cards, item.name);
}

// A row with a name and no number, in a game whose provider searches by name: the
// one printing with exactly that name is taken (`byName`, which the preview
// reports); several are offered to pick from, and a looser match only ever is.
async function resolveByName(item, game, user, setsFor) {
  const lang = game === 'pokemon' ? languages.toCode(item.language || 'English') : undefined;
  const api = await cardApi.apiForGame(game, lang);
  if (!api) return { reason: 'unknown_game' };
  let set = item.set_code || item.set_id || item.set_name || '';
  if (set && game === 'pokemon') {
    const setRow = (await setsFor(api, lang))(set, item.set_name || set);
    if (!setRow) return { reason: 'set_not_found' };
    set = setRow.id;
  }
  const { cards = [] } = await api.searchCards({
    name: item.name, ...(set ? { set } : {}), lang, apiKey: user.tcg_api_key, limit: 60,
  });
  const exact = cards.filter(c => normName(c.name) === normName(item.name));
  if (exact.length === 1) return { cardId: exact[0].id, byName: true };
  const options = exact.length ? exact : cards;
  if (!options.length) return { reason: 'not_found' };
  return { candidates: options.slice(0, MAX_CANDIDATES).map(candidateOf) };
}

// Each Pokémon provider's own set list, once per language per import, so the id
// handed back is one its search understands. pokemontcg.io has no listing; it
// fills `sets` instead. A set is named by its id, its name, or the code printed on
// its cards, which is all a list from Pokémon TCG Live says.
function setMatchers() {
  const byLang = new Map();
  return async (api, lang) => {
    if (!byLang.has(lang)) {
      const sets = await api.listSets(lang).catch(() => db.all(`SELECT id, name, ptcgo_code FROM sets WHERE game = 'pokemon'`));
      const named = matcher(sets);
      const coded = byCode(sets);
      byLang.set(lang, (set, name, number) => named(set, name) || coded(set, number));
    }
    return byLang.get(lang);
  };
}

// Magic's set codes by set name, from the set list Scryfall gave the install. A
// name two sets share answers nothing.
async function mtgSetCodeByName() {
  const rows = await db.all(`SELECT id, name FROM sets WHERE game = 'mtg'`).catch(() => []);
  const byName = new Map();
  for (const row of rows) {
    const key = normName(row.name);
    const code = games.bareSetId(row.id).toLowerCase();
    if (!key || !code) continue;
    byName.set(key, byName.has(key) && byName.get(key) !== code ? null : code);
  }
  return (name) => byName.get(normName(name)) || null;
}

// The rows it could not be asked about go in `down`: they are not missing, only not looked up.
async function askScryfall(rows, resolved, down, { byName = false } = {}) {
  if (!rows.length) return;
  try {
    const { cards, pairs } = await scryfallApi.bulkFetchByIdentifier(rows);
    await scryfallApi.cacheCards(cards);
    for (const { row, card } of pairs) {
      if (!resolved.has(row.key)) resolved.set(row.key, byName ? { cardId: card.id, byName: true } : { cardId: card.id });
    }
  } catch (e) {
    console.warn(`Import: Scryfall lookup failed: ${e.message}`);
    for (const row of rows) down.add(row.key);
  }
}

// Magic rows by Scryfall id, or set and number (Moxfield, Deckbox, Archidekt
// exports), go to Scryfall's collection endpoint 75 at a time, so a large file
// costs a few requests rather than one per row. Rows already cached (a ManaBox
// import, a backup) are skipped; a failure leaves the rows to be reported as not
// found. A row Scryfall did not know by its set code, or that has only a set name
// (older Deckbox files, which also write Deckbox's own codes for older sets), is
// asked again under the code of the set with that name. A row with only a name
// (and maybe a set) gets the printing Scryfall answers a name with, the one its
// own site shows first; the preview says which rows were found that way (#193).
async function resolveMtg(items, resolved, down) {
  const first = [];
  const byName = [];
  const named = [];
  for (const item of items) {
    if (item.game !== 'mtg') continue;
    const id = item.card_id;
    const scryfallId = SCRYFALL_UUID.test(id || '');
    const number = String(item.collector_number || item.number || '').trim().replace(/^0+(?=\d)/, '');
    const set = item.set_code || item.set_id;
    if (!scryfallId && !number) {
      if (!id && !blank(item.name)) named.push({ ...item, set_id: set || undefined, key: importKey(item) });
      continue;
    }
    if (id && await db.get(`SELECT id FROM card_cache WHERE id = ?`, [id])) continue;
    const key = importKey(item);
    // A Scryfall id (ManaBox, Archidekt) names the printing outright, so that row
    // is asked for by id in the same batch, set and number or not.
    if (scryfallId || set) first.push({ ...item, set_id: set, number, key });
    if (!scryfallId && item.set_name) byName.push({ ...item, number, key });
  }
  await askScryfall(first, resolved, down);
  await askScryfall(named.filter(row => !resolved.has(row.key)), resolved, down, { byName: true });
  const left = byName.filter(row => !resolved.has(row.key));
  if (!left.length) return;
  const codeOf = await mtgSetCodeByName();
  const again = [];
  for (const row of left) {
    const code = codeOf(row.set_name);
    if (code && code !== String(row.set_code || row.set_id || '').toLowerCase()) again.push({ ...row, set_id: code });
  }
  await askScryfall(again, resolved, down);
}

// importKey -> { cardId } | { candidates } | { reason } for every item.
// `choices` (keyOf -> card id) are what a preview found and what the person
// picked; only a card already cached is taken from it (the preview cached it), so
// a choice can neither name a card nobody looked up nor make a provider request.
//
// `only`: the choices are all there is. A row without one was left out on purpose
// (`left_out`), and a card picked from a source's list that nobody here has looked at
// yet is fetched now. `before` (importedBefore) knows the card a line became the last
// time, so a list brought in again is not looked up again.
async function resolveItems(items, user, choices = new Map(), { only = false, before = null } = {}) {
  const resolved = new Map();
  const unseen = [];
  if (choices.size || only || before) {
    for (const item of items) {
      const key = importKey(item);
      if (resolved.has(key)) continue;
      const chosen = choices.get(keyOf(key)) || (before && before.cardOf(keyOf(key)));
      if (chosen && await db.get(`SELECT id FROM card_cache WHERE id = ?`, [chosen])) resolved.set(key, { cardId: chosen, chosen: true });
      else if (only) {
        resolved.set(key, { reason: chosen ? 'lookup_failed' : 'left_out' });
        if (chosen) unseen.push({ key, chosen, game: item.game });
      }
    }
  }
  if (only) {
    await sideBySide(unseen.slice(0, PICKED_MAX), async ({ key, chosen, game }) => {
      const card = await cardApi.getCardById(chosen, { game, tcgApiKey: user.tcg_api_key }).catch(() => null);
      if (card) resolved.set(key, { cardId: card.id, chosen: true });
    });
    return resolved;
  }
  // Resolved before the transaction, not inside it: resolving can mean a provider
  // request per row, and a write transaction must not wait on the network.
  // Identical rows are asked about once.
  // ponytail: sequential, one lookup per distinct printing; bounded concurrency
  // if large imports prove too slow.
  const down = new Set();
  await resolveMtg(items.filter(item => !resolved.has(importKey(item))), resolved, down);
  const setsFor = setMatchers();
  for (const item of items) {
    const key = importKey(item);
    if (resolved.has(key)) continue;
    const found = await resolveOne(item, user, setsFor).catch((e) => {
      console.warn(`Import: could not resolve ${item.name || item.card_id}: ${e.message}`);
      return { reason: 'lookup_failed' };
    });
    resolved.set(key, found.reason === 'not_found' && down.has(key) ? { reason: 'lookup_failed' } : found);
  }
  return resolved;
}

// A Pokémon card known only from its set's list has no rarity and no price yet: its
// finish would be a guess, and its copies would come in as having cost nothing. So the
// cards an import takes are looked up whole first, for as long as `ms` allows; the price
// refresh completes the rest, as it always has.
async function completeCards(resolved, ms) {
  const ids = [...new Set([...resolved.values()].map(r => r.cardId).filter(Boolean))];
  // One whose rarity was filled in with its set's (pokemonDetails.js) still has no price:
  // its timestamp is the old one a set list's card gets.
  const thin = await db.all(
    `SELECT id FROM card_cache WHERE game = 'pokemon' AND (COALESCE(supertype, '') = '' OR last_updated < '1970-01-02') AND id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)]
  );
  // TCGdex's, which cost nothing to ask for: another source's may be paid for by the card.
  await sideBySide(thin.filter(({ id }) => cardApi.isTcgdexId(id)), ({ id }) => cardApi.hydrate(id), Date.now() + ms);
}

// --- Planning -----------------------------------------------------------------------

// A finish the card's game has. A file may say one it lacks (a Magic "reverse
// holo", a Lorcana "etched"): an etched or reverse foil is filed as the game's
// foil, anything else as the regular card, rather than the row being refused.
function fitPrinting(game, printing) {
  if (printingAllowed(game, printing)) return printing;
  if ((printing === 'Etched' || printing === 'Reverse Holofoil') && printingAllowed(game, 'Holofoil')) return 'Holofoil';
  return 'Normal';
}

// A row's set and number can be another card's: the file has a slip in it, or numbers its
// sets differently. Its name says so, as long as both names are English and have no word in
// common ("Fire" is "Fire // Ice", "Pikachu ex - 063/198" a Pikachu ex). A name that is
// only spelled differently is no other card: "Pidgot" with Pidgeot's number. One that is a
// card's own is, however alike: "Machop" with Machoke's, which is the number after it.
const wordsOf = (name) => new Set(String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').split(/[^a-z0-9]+/).filter(w => w.length > 2 && !/^(the|and)$/.test(w)));
const pairsOf = (name) => {
  const flat = [...wordsOf(name)].join('');
  return new Set(Array.from({ length: Math.max(0, flat.length - 1) }, (_, i) => flat.slice(i, i + 2)));
};
const alike = (a, b) => 2 * [...a].filter(pair => b.has(pair)).length >= (a.size + b.size) / 2;
// Whether a game has a card of just this name. Its card list is waited for the first time.
function cardNames() {
  const listed = new Set();
  return async (name, game) => {
    if (!listed.has(game)) await require('../finder/lists').wait(game, 'en');
    listed.add(game);
    return !!(await db.get(
      `SELECT 1 FROM card_name_list WHERE game = ? AND name = ? COLLATE NOCASE
       UNION ALL SELECT 1 FROM card_cache WHERE game = ? AND name = ? COLLATE NOCASE LIMIT 1`,
      [game, name.trim(), game, name.trim()]
    ));
  };
}
async function isOtherCard(item, card, isCardName) {
  if (item.language !== 'English' || (card.language && card.language !== 'English')) return false;
  const said = wordsOf(item.name);
  const is = wordsOf(card.name);
  if (!said.size || !is.size || [...said].some(w => is.has(w))) return false;
  return !alike(pairsOf(item.name), pairsOf(card.name)) || isCardName(item.name, card.game);
}

const CARD_COLUMNS = `id, name, printed_name, game, set_id, set_name, number, rarity, supertype, image_url, language,
  price_currency, price_trend, price_normal, price_holofoil, price_reverse_holofoil, price_1st_edition, price_etched`;

async function cardsById(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    for (const row of await db.all(`SELECT ${CARD_COLUMNS} FROM card_cache WHERE id IN (${holes(part)})`, part)) out.set(row.id, row);
  }
  return out;
}

// The user's slabs, by grader and cert number (the unique index's key), with the
// name of the card each one is.
async function ownedCerts(userId) {
  const rows = await db.all(
    `SELECT c.grader, c.cert_number, cc.name FROM collection c LEFT JOIN card_cache cc ON cc.id = c.card_id
      WHERE c.user_id = ? AND c.cert_number IS NOT NULL AND c.cert_number != ''`,
    [userId]
  );
  return new Map(rows.map(r => [`${r.grader}|${r.cert_number}`, r.name || '']));
}

// Rows that say the same are one line to a person, however many there are.
function sameLine(lines, key, item, copies, more) {
  if (!lines.has(key)) lines.set(key, { key, item, rows: [], raw: [], quantity: 0, ...more });
  const line = lines.get(key);
  line.rows.push(item.row);
  line.raw.push(item.raw);
  line.quantity += copies;
}

// Copies up for trade: all of them for a copy marked so, else as many as the file's
// tradelist count says.
const forTrade = (item, copies) => (item.is_trade ? copies : Math.min(copies, item.trade_quantity));

// What an import of `items` would do, given what each resolved to:
//   owned       rows that become copies, with the card, finish and copy count
//   wanted      wishlist rows (an older Bindarr file's wanted cards)
//   ambiguous   rows a search found several cards for, grouped by key
//   unmatched   rows no card was found for, with why and the row as the file had it
//   certConflicts  graded rows whose cert number the collection (or an earlier row
//               of the file) already has: a cert names one slab, so the row is
//               reported and left out, and the rest of the file goes ahead
//   asks        the rows of `ambiguous` and `unmatched` together, one entry per line
//               as written, for finder/suggest.js
//   asked       the same, row by row: { item, copies }
//
// `strict`: a row whose set and number are another card's (isOtherCard) is one to ask
// about, not one found. `before` (importedBefore) says how many copies of each row are
// here already: `here` on the row and, all told, on the plan. `onto`: a plan these rows
// are added to.
async function planImport(items, resolved, user, { strict = false, before = null, onto = null } = {}) {
  const ids = [...new Set([...resolved.values()].map(r => r.cardId).filter(Boolean))];
  const cards = await cardsById(ids);
  const certs = await ownedCerts(user.id);
  const isCardName = cardNames();
  const plan = onto || {
    seenCerts: new Map(), owned: [], wanted: [], ambiguous: new Map(), unmatched: [], asks: new Map(), asked: [], certConflicts: [],
    clamped: 0, undated: 0, finishAdjusted: 0, byName: 0, here: 0, leftOut: 0,
  };
  const { seenCerts } = plan;
  const planned = plan.owned.length;
  for (const item of items) {
    const key = importKey(item);
    const hash = keyOf(key);
    let found = resolved.get(key) || {};
    const { copies, clamped } = clampImportQuantity(item.quantity);
    if (found.reason === 'left_out') { plan.leftOut++; continue; }
    if (strict && found.cardId && !found.chosen && found.cardId !== item.card_id && cards.has(found.cardId) && await isOtherCard(item, cards.get(found.cardId), isCardName)) {
      found = { candidates: [candidateOf(cards.get(found.cardId))], reason: 'other_name' };
    }
    if (!found.cardId) {
      sameLine(plan.asks, hash, item, copies, { reason: found.reason || 'ambiguous', candidates: found.candidates || [] });
      plan.asked.push({ item, copies });
      if (found.candidates && found.candidates.length) {
        const group = plan.ambiguous.get(hash) || {
          key: hash, rows: [], name: item.name || '', set: item.set_code || item.set_id || '', set_name: item.set_name || '',
          number: item.collector_number || '', quantity: 0, candidates: found.candidates, raw: [],
        };
        group.rows.push(item.row);
        group.raw.push(item.raw);
        group.quantity += copies;
        plan.ambiguous.set(hash, group);
      } else {
        plan.unmatched.push({
          row: item.row, name: item.name || '', set: item.set_code || item.set_id || item.set_name || '',
          number: item.collector_number || '', quantity: copies, reason: found.reason || 'not_found', raw: item.raw,
        });
      }
      continue;
    }
    const card = cards.get(found.cardId) || { id: found.cardId };
    // Each copy is filed under the game of the card it resolved to, not the file's
    // Game column, which older exports did not have.
    const game = (games.isGame(card.game) && card.game) || cardApi.gameOf(found.cardId) || games.LEGACY_GAME;
    // A wishlist row goes on the default Wishlist, its quantity the copies wanted.
    if (csv.isWishlistRow(item)) {
      plan.wanted.push({ item, card, cardId: found.cardId, hash, game, copies });
      continue;
    }
    if (clamped) plan.clamped++;
    const printing = item.finish_said ? fitPrinting(game, item.printing) : usualFinish(card, game, games.printingsFor(game));
    if (item.finish_said && printing !== item.printing) plan.finishAdjusted++;
    // The date the file says the copy was added (a Bindarr export, CSV or JSON,
    // carries it), read the way an edit reads one; without a usable one, now.
    const added = blank(item.added_at) ? null : readAddedAt(String(item.added_at));
    if (added && added.error) plan.undated++;
    let count = copies;
    if (item.cert_number) {
      // A cert number names one physical slab: one copy, never a second of it.
      count = 1;
      const certKey = `${item.grader}|${item.cert_number}`;
      if (certs.has(certKey) || seenCerts.has(certKey)) {
        plan.certConflicts.push({
          row: item.row, name: card.name || item.name || '', grader: item.grader, cert: item.cert_number,
          held_by: certs.has(certKey) ? certs.get(certKey) : null,
          earlier_row: certs.has(certKey) ? null : seenCerts.get(certKey),
        });
        continue;
      }
      seenCerts.set(certKey, item.row);
    }
    // A row found by its name alone took a printing the file did not name.
    if (found.byName) plan.byName += count;
    plan.owned.push({
      item, card, cardId: found.cardId, hash, game, printing, copies: count, here: 0, byName: !!found.byName,
      // Neither the file nor what is known of the card says its finish yet.
      finishOpen: strict && !item.finish_said && !!briefFields(card),
      addedAt: added && !added.error ? added.value : null,
      tradeCopies: forTrade(item, count),
    });
  }
  if (before) {
    // Rows that say their finish first: one that does not takes whichever is left.
    for (const entry of plan.owned.slice(planned).sort((a, b) => Number(b.item.finish_said) - Number(a.item.finish_said))) {
      const { item } = entry;
      entry.here = before.take(entry.cardId, {
        printing: item.finish_said ? entry.printing : null, condition: item.condition, language: item.language, grade: gradeText(item),
      }, entry.copies);
      plan.here += entry.here;
    }
  }
  return plan;
}

// --- Describing (a preview) ---------------------------------------------------------

const FLAGS = ['signed', 'altered', 'misprint', 'proxy'];

function matchedRow(entry, wishlist) {
  const { item, card } = entry;
  return {
    row: item.row,
    key: entry.hash,
    card_id: entry.cardId,
    name: card.printed_name || card.name || item.name || '',
    set: games.bareSetId(card.set_id || '') || item.set_code || '',
    set_name: card.set_name || item.set_name || '',
    number: card.number || item.collector_number || '',
    game: entry.game,
    image_url: card.image_url || '',
    quantity: entry.copies,
    here: entry.here || 0,
    by_name: !!entry.byName,
    place: wishlist ? '' : item.place,
    wishlist,
    printing: wishlist || entry.finishOpen ? null : entry.printing,
    condition: item.condition,
    language: item.language,
    flags: wishlist ? [] : FLAGS.filter(f => item[f]),
    trade: wishlist ? 0 : entry.tradeCopies,
    favorite: !wishlist && !!item.favorite,
    grader: !wishlist && item.grader !== 'Raw' ? item.grader : null,
    grade: wishlist ? null : item.grade,
    cert_number: wishlist ? null : item.cert_number,
    tags: wishlist ? [] : item.tags,
    purchase_price: item.purchase_price,
    market_value: item.market_value,
    notes: item.notes ? item.notes.slice(0, 120) : '',
  };
}

// The preview's answer: what the file is, every count, the first rows matched one
// by one, every row that was not, and the card found for each key (`resolved`),
// which the confirmed import sends back as its choices.
//
// With `suggest`, `asks` stands for `ambiguous` and `unmatched`: each line that needs an
// answer once, with what is `off` about it and the cards it could be, the likeliest
// first. A line that named no printing has the card taken for it as `taken`. `places` are
// the containers the file names. And the finishes, flags, slabs and tags are what the whole
// file says, those lines' included: whether it was understood does not wait for an answer.
async function describeImport(file, plan, user, { noCopies = 0, suggest = false, before = null } = {}) {
  const asks = suggest ? await asksOf(file, plan, user, before) : [];
  const existing = new Set((await db.all(`SELECT name FROM tags WHERE user_id = ?`, [user.id])).map(t => t.name.toLowerCase()));
  const tags = new Map();
  const finishes = {};
  const byGame = {};
  const flags = { signed: 0, altered: 0, misprint: 0, proxy: 0, favorite: 0, for_trade: 0 };
  const cards = new Set();
  let copies = 0;
  let graded = 0;
  let finishOpen = 0;
  for (const entry of plan.owned) {
    copies += entry.copies;
    cards.add(entry.cardId);
    if (entry.finishOpen) finishOpen += entry.copies;
    byGame[entry.game] = (byGame[entry.game] || 0) + entry.copies;
  }
  const open = suggest ? plan.asked.filter(({ item }) => !csv.isWishlistRow(item)).map(({ item, copies: n }) => ({
    item, copies: n, tradeCopies: forTrade(item, n), finishOpen: !item.finish_said, printing: fitPrinting(item.game, item.printing),
  })) : [];
  for (const { item, copies: n, tradeCopies, finishOpen: unsaid, printing } of [...plan.owned, ...open]) {
    if (!unsaid) finishes[printing] = (finishes[printing] || 0) + n;
    for (const f of [...FLAGS, 'favorite']) if (item[f]) flags[f] += n;
    flags.for_trade += tradeCopies;
    if (item.grader !== 'Raw') graded += n;
    for (const name of item.tags) if (!tags.has(name.toLowerCase())) tags.set(name.toLowerCase(), name);
  }
  const matched = [...plan.owned.map(e => matchedRow(e, false)), ...plan.wanted.map(e => matchedRow(e, true))]
    .sort((a, b) => a.row - b.row);
  const resolved = {};
  for (const entry of [...plan.owned, ...plan.wanted]) resolved[entry.hash] = entry.cardId;
  const ambiguous = [...plan.ambiguous.values()];
  return {
    preview: true,
    kind: file.kind,
    preset: file.preset || null,
    detected: file.detected || null,
    headers: file.headers || null,
    columns: file.columns || null,
    // The first rows as the file has them, for the column-mapping screen.
    samples: file.samples || null,
    summary: {
      copies,
      cards: cards.size,
      wishlist: plan.wanted.reduce((n, e) => n + e.copies, 0),
      finishes,
      games: byGame,
      flags,
      graded,
      tags: [...tags.values()].map(name => ({ name, new: !existing.has(name.toLowerCase()) })),
      unmatched_rows: plan.unmatched.length,
      unmatched_copies: plan.unmatched.reduce((n, r) => n + r.quantity, 0),
      ambiguous_rows: ambiguous.reduce((n, g) => n + g.rows.length, 0),
      ambiguous_copies: ambiguous.reduce((n, g) => n + g.quantity, 0),
      cert_conflicts: plan.certConflicts.length,
      skipped_zero: noCopies,
      clamped: plan.clamped,
      undated: plan.undated,
      finish_adjusted: plan.finishAdjusted,
      // Copies whose printing was chosen for them: the file gave a name only.
      by_name: plan.byName,
      ...(suggest ? {
        // Copies an earlier import brought in, and slabs here under their number.
        here: plan.here,
        slabs_here: plan.certConflicts.filter(c => c.held_by != null).length,
        finish_open: finishOpen,
      } : {}),
    },
    // The game a list of lines was read as (a text file names none).
    ...(file.kind === 'text' ? { game: file.game || 'mtg' } : {}),
    matched: matched.slice(0, PREVIEW_ROWS),
    matched_total: matched.length,
    resolved,
    ...(suggest ? { asks, places: await placesNamed([...plan.owned, ...plan.asked], user.id) } : { ambiguous, unmatched: plan.unmatched }),
    cert_conflicts: plan.certConflicts,
  };
}

// The lines a person has to look at, and those a printing was taken for, in the order of
// the file. The ones the suggestions are sure of join the plan's cards.
async function asksOf(file, plan, user, before) {
  const { suggest } = require('../finder/suggest');
  const about = ({ key, item, rows, raw, quantity }) => ({
    key, rows, name: item.name || '', set: item.set_code || item.set_id || '', set_name: item.set_name || '',
    number: item.collector_number || item.number || '', language: item.language, game: item.game, quantity, raw,
    wishlist: csv.isWishlistRow(item),
  });
  const lines = new Map(plan.asks);
  for (const line of file.loose || []) {
    const item = normalizeItem(line);
    sameLine(lines, looseKey(item), item, 1, { reason: 'no_count', candidates: [] });
  }
  const open = [...lines.values()];
  const answers = await suggest(open);
  const asked = open.map((line, i) => {
    const candidates = answers[i].candidates.map(c => (c.card_id ? c : candidateOf(c)));
    return { ...about(line), off: answers[i].off, candidates, taken: answers[i].sure ? candidates[0].card_id : null };
  })
    // Without a count it is a heading, unless a card is called just that.
    .filter((ask) => ask.off !== 'no_count' || ask.candidates.length);
  const sure = new Map(asked.filter(ask => ask.taken).map(ask => [ask.key, { cardId: ask.taken, byName: true, chosen: true }]));
  if (sure.size) {
    const hashOf = (item) => keyOf(importKey(item));
    const items = plan.asked.map(a => a.item).filter(item => sure.has(hashOf(item)));
    const rows = new Set(items.map(item => item.row));
    plan.asked = plan.asked.filter(a => !rows.has(a.item.row));
    plan.unmatched = plan.unmatched.filter(r => !rows.has(r.row));
    for (const key of sure.keys()) { plan.asks.delete(key); plan.ambiguous.delete(key); }
    await planImport(items, new Map(items.map(item => [importKey(item), sure.get(hashOf(item))])), user, { strict: true, before, onto: plan });
  }
  const taken = new Map();
  const here = new Map();
  for (const entry of plan.owned) {
    if (entry.byName && !sure.has(entry.hash)) sameLine(taken, entry.hash, entry.item, entry.copies, { card: entry.card });
    here.set(entry.hash, (here.get(entry.hash) || 0) + entry.here);
  }
  const named = [...taken.values()].map(line => {
    const said = about(line);
    return { ...said, off: said.set || said.set_name ? 'no_number' : 'no_set', candidates: [candidateOf(line.card)], taken: line.card.id };
  });
  // `here`: how many of a line's copies came with an earlier import.
  return [...asked, ...named].map(ask => ({ ...ask, here: here.get(ask.key) || 0 })).sort((a, b) => a.rows[0] - b.rows[0]);
}

// --- Writing -------------------------------------------------------------------------

// What a copy added without a price paid is recorded as having cost, as an add
// records it (routes/collection/add.js): nothing, or (the owner's default,
// users.default_price_paid) what the copy is worth the day it comes in, so its
// gain starts at zero instead of at its whole value. Not known, for a card whose price
// has not been looked up yet: $0 would show all of it as gain once it has. Nor for a card
// of a game sold in packs that always hold the same ones, which has no price of its own.
function defaultPricePaid(user, card, copy, valuation) {
  if (games.hasFeature(card.game, 'packs')) return null;
  if (user && user.default_price_paid != null && !Number(user.default_price_paid)) return 0;
  if (briefFields(card)) return null;
  return copyValue({ ...card, ...copy, market_value: null }, valuation) || 0;
}

// The tags `names` are, by name whatever their case, made where the user has none
// of that name (up to the 500 a user may have). Returns lower-case name -> id.
async function ensureTags(userId, names, counts) {
  const wanted = new Map();
  for (const name of names) if (!wanted.has(name.toLowerCase())) wanted.set(name.toLowerCase(), name);
  const ids = new Map();
  if (!wanted.size) return ids;
  const existing = await db.all(`SELECT id, name FROM tags WHERE user_id = ? ORDER BY id`, [userId]);
  for (const tag of existing) {
    const key = tag.name.toLowerCase();
    if (!ids.has(key) || tag.name === wanted.get(key)) ids.set(key, tag.id);
  }
  let room = TAG_LIMIT - existing.length;
  for (const [key, name] of wanted) {
    if (ids.has(key)) continue;
    if (room <= 0) { counts.skipped++; continue; }
    await db.run(`INSERT OR IGNORE INTO tags (user_id, name, color, created_at) VALUES (?, ?, '#3B82F6', CURRENT_TIMESTAMP)`, [userId, name]);
    const row = await db.get(`SELECT id FROM tags WHERE user_id = ? AND name = ?`, [userId, name]);
    if (row) { ids.set(key, row.id); room--; counts.created++; }
  }
  return ids;
}

const isCertClash = (error) => /UNIQUE constraint failed: collection\./.test(String(error && error.message));

// Write the plan in one transaction: the wanted cards on the Wishlist, a row per
// copy (a stacked row cannot be filed into separate slots or lent to a deck one
// copy at a time, #64), its tags, and an 'added' event per copy, all in one
// history batch, so undoing the batch (POST /collection/history/:batch/undo)
// takes the whole import back out.
//
// `skipExisting` leaves out the copies an earlier import brought in (planImport's
// `before`). `place` and `makePlaces` say where they go (importPlaces.js); without a
// place a copy is not put away.
const NOWHERE = { location_id: null, compartment_id: null, position: 0 };
async function writeImport(user, plan, { ownFormat = false, skipExisting = false, place = null, makePlaces = false } = {}) {
  const batchId = newBatchId();
  const tagCounts = { created: 0, skipped: 0 };
  let count = 0;
  let wishlisted = 0;
  let placing = { full: 0, refused: 0, made: [], touched: [] };
  let placed = 0;
  const valuation = valuationOf(user);
  const copies = [];
  for (const entry of plan.owned) {
    for (let i = skipExisting ? entry.here : 0; i < entry.copies; i++) copies.push({ entry, trade: i < entry.tradeCopies, at: NOWHERE });
  }
  await db.withTransaction(async () => {
    if (plan.wanted.length) {
      const result = await wantCards(user.id, plan.wanted.map(({ item, cardId, copies }) => ({
        card_id: cardId, quantity: copies, notes: item.notes || '',
      })));
      wishlisted = result.added + result.merged;
    }
    const tagIds = await ensureTags(user.id, plan.owned.flatMap(({ item }) => item.tags), tagCounts);
    placing = await placeImport(user.id, copies, { place, makePlaces });
    const events = [];
    const links = [];
    const paidFor = new Map();
    for (const { entry, trade, at, madePlace } of copies) {
      const { item, card, cardId, game, printing, addedAt, hash } = entry;
      if (!paidFor.has(entry)) {
        const copy = { printing, condition: item.condition, grader: item.grader, proxy: item.proxy };
        // A Bindarr file's blank price was blank when it was exported.
        paidFor.set(entry, item.purchase_price != null ? item.purchase_price
          : (ownFormat ? null : defaultPricePaid(user, card, copy, valuation)));
      }
      const paid = paidFor.get(entry);
      let result;
      try {
        result = await db.run(
          `INSERT INTO collection
             (card_id, user_id, quantity, condition, printing, language, purchase_price, game, added_at, notes,
              is_trade, favorite, signed, altered, misprint, proxy, grader, grade, cert_number,
              market_value, market_value_source, market_value_at, location_id, compartment_id, position)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                   CASE WHEN ? IS NULL THEN NULL ELSE COALESCE(?, CURRENT_TIMESTAMP) END, ?, ?, ?)`,
          [
            cardId, user.id, item.condition, printing, item.language, paid, game, addedAt, item.notes,
            trade ? 1 : 0, item.favorite, item.signed, item.altered, item.misprint, item.proxy,
            item.grader, item.grade, item.cert_number,
            item.market_value, item.market_value_source, item.market_value, item.market_value_at,
            at.location_id, at.compartment_id, at.position,
          ]
        );
      } catch (error) {
        // The unique index on (user, grader, cert) is what really guards a slab:
        // a row the plan let through (a slab added in another tab meanwhile) is
        // reported like any other clash, and the file carries on.
        if (!item.cert_number || !isCertClash(error)) throw error;
        plan.certConflicts.push({ row: item.row, name: card.name || item.name || '', grader: item.grader, cert: item.cert_number, held_by: null, earlier_row: null });
        continue;
      }
      count++;
      if (at.location_id) placed++;
      events.push({
        entry_id: result.lastID, card_id: cardId, event: 'added',
        changes: {
          // `source` keeps an import out of the friends feed (friends/composer.js).
          created: [null, true], source: [null, 'import'], printing: [null, printing], condition: [null, item.condition], purchase_price: [null, paid],
          // What the list said, for the next one (importedBefore.js).
          language: [null, item.language], grade: [null, gradeText(item)], line: [null, hash],
          ...(madePlace ? { made_place: [null, madePlace] } : {}),
        },
      });
      for (const name of item.tags) {
        const tagId = tagIds.get(name.toLowerCase());
        if (tagId) links.push([result.lastID, tagId]);
      }
    }
    if (placing.touched.length) await rebalanceCompartments(db, [...new Set(placing.touched)]);
    for (let i = 0; i < links.length; i += CHUNK) {
      const part = links.slice(i, i + CHUNK);
      await db.run(`INSERT OR IGNORE INTO collection_tags (collection_id, tag_id) VALUES ${part.map(() => '(?, ?)').join(', ')}`, part.flat());
    }
    await recordEvents(user.id, events, { batchId });
  });
  return {
    count, wishlisted, batchId: count ? batchId : null, tagsCreated: tagCounts.created, tagsSkipped: tagCounts.skipped,
    already: skipExisting ? plan.here : 0, placed, full: placing.full, refused: placing.refused, places: placing.made,
  };
}

module.exports = {
  MAX_IMPORT_ROWS,
  MAX_IMPORT_COPIES,
  importedBefore,
  looseChosen,
  completeCards,
  defaultPricePaid,
  readImportFile,
  normalizeItem,
  statedCopies,
  importKey,
  keyOf,
  resolveItems,
  fitPrinting,
  planImport,
  describeImport,
  writeImport,
};
