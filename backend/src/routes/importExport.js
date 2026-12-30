const express = require('express');
const router = express.Router();
const db = require('../db');
const { parseManaboxText, PRESETS } = require('../utils/csvMappers');
const scryfallApi = require('../scryfallApi');
const { generateExportCSV, EXPORT_FORMATS } = require('../utils/csvExporters');
const { resolveCardPrice } = require('../utils/priceHelpers');
const { isBinderType } = require('../utils/compartmentSort');
const games = require('../utils/games');
const { importLimiter, importPreviewLimiter } = require('../middleware/auth');
const { MAX_QUANTITY, clampImportQuantity } = require('../utils/requestBounds');
const pipeline = require('../utils/importPipeline');
const { ownedLocation } = require('../utils/collectionHelpers');
const { route } = require('../utils/route');
const { placesOf, recordMoved } = require('../utils/collectionHistory');

const { MAX_IMPORT_ROWS, MAX_IMPORT_COPIES } = pipeline;
// Rows of no copies do not count against MAX_IMPORT_ROWS (Dreamborn's export
// lists every card, owned or not), but a file is not read without end either.
const MAX_FILE_ROWS = 20 * MAX_IMPORT_ROWS;
// How long an import looks up the cards that are known by name only before it goes on
// without the rest (utils/importPipeline completeCards).
const COMPLETE_MS = { preview: 4000, import: 25000 };
const tooManyRows = (res, count) => res.status(413).json({
  error: `Too many rows (${count}). The limit is ${MAX_IMPORT_ROWS} at a time.`,
  code: 'import_too_many_rows',
  params: { count, max: MAX_IMPORT_ROWS },
});

// Export endpoint. `entryIds`, when given, narrows it to those collection rows
// in that order (POST /export below); the columns are the same either way.
//
// `ecosystem` picks the CSV layout (utils/csvExporters): Bindarr's own, a row per
// copy carrying everything a copy can say, or another app's import format, with
// identical copies on one line. `format=json` is Bindarr's own JSON.
async function sendExport(req, res, entryIds = null) {
  const { format = 'csv', ecosystem = 'internal' } = req.query;
  const targetFormat = String(ecosystem || format || 'internal').toLowerCase();
  const asJson = String(format).toLowerCase() === 'json';
  if (!asJson && !Object.prototype.hasOwnProperty.call(EXPORT_FORMATS, targetFormat)) {
    return res.status(400).json({ error: `Unknown export format. One of: ${Object.keys(EXPORT_FORMATS).join(', ')}` });
  }

  const query = `
    SELECT
      c.id AS entry_id,
      c.quantity,
      c.condition,
      c.printing,
      c.language,
      c.purchase_price,
      c.added_at,
      c.notes,
      c.is_trade,
      c.favorite,
      c.signed,
      c.altered,
      c.misprint,
      c.proxy,
      cc.id as card_id,
      cc.game,
      cc.name as name,
      cc.supertype,
      cc.types,
      cc.rarity,
      cc.set_id as set_code,
      cc.set_name,
      cc.number as collector_number,
      cc.image_url,
      cc.tcgplayer_product_id,
      c.grader,
      c.grade,
      c.cert_number,
      c.market_value,
      c.market_value_source,
      c.market_value_at,
      cc.price_trend,
      cc.price_normal,
      cc.price_holofoil,
      cc.price_reverse_holofoil,
      cc.price_1st_edition,
      cc.price_etched,
      l.name as location_name,
      l.type as location_type,
      cp.idx as compartment_idx,
      cp.label as compartment_label,
      c.position
    FROM collection c
    ${entryIds ? 'JOIN json_each(?) sel ON sel.value = c.id' : ''}
    JOIN card_cache cc ON c.card_id = cc.id
    LEFT JOIN locations l ON c.location_id = l.id
    LEFT JOIN compartments cp ON c.compartment_id = cp.id
    WHERE c.user_id = ? AND c.list_type = 'collection'
    ORDER BY ${entryIds ? 'sel.key' : 'c.id'}
  `;
  const raw = await db.all(query, entryIds ? [JSON.stringify(entryIds), req.user.id] : [req.user.id]);
  // Each copy's tags, by name: names are what another install (or this one, after
  // a tag is renamed) can match, where ids mean nothing.
  const tagsOf = new Map();
  for (const link of await db.all(
    `SELECT ct.collection_id, t.name FROM collection_tags ct JOIN tags t ON t.id = ct.tag_id
      WHERE t.user_id = ? ORDER BY t.name COLLATE NOCASE`,
    [req.user.id]
  )) {
    if (!tagsOf.has(link.collection_id)) tagsOf.set(link.collection_id, []);
    tagsOf.get(link.collection_id).push(link.name);
  }
  // market_price is the market's price for the copy's finish (resolveCardPrice,
  // the copy's own value left out); market_value is the value the owner set on the
  // copy, which is what a round trip has to carry back. It used to be
  // cc.price_trend flat, which exported the wrong number for every foil, every 1st
  // Edition and every slab. price_trend is destructured OUT along with the
  // per-printing columns: the CSV strategies read `item.price_trend ||
  // item.market_price`, so leaving it in would win over the resolved number.
  const rows = raw.map(({ price_trend, price_normal, price_holofoil, price_reverse_holofoil, price_1st_edition, price_etched, entry_id, ...keep }) => ({
    ...keep,
    market_price: resolveCardPrice({ price_trend, price_normal, price_holofoil, price_reverse_holofoil, price_1st_edition, price_etched, ...keep, market_value: null }),
    tags: tagsOf.get(entry_id) || [],
    // The two sub-location columns the exporters read. They used to be selected
    // straight off the collection table as sub_location_1/2 — columns db.js has
    // DROPPED the table to remove, so every export answered
    // "no such column: c.sub_location_1" and 500'd. Rebuilt from the compartment
    // the card actually lives in, the same way the collection view labels it.
    sub_location_1: keep.compartment_idx == null
      ? ''
      : (keep.compartment_label || `${isBinderType(keep.location_type) ? 'Page' : 'Row'} ${keep.compartment_idx}`),
    sub_location_2: keep.position >= 1000 ? String(Math.floor(keep.position / 1000)) : '',
  }));

  if (asJson) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename=bindarr_collection_${targetFormat}.json`);
    return res.json(rows);
  }

  const csvContent = generateExportCSV(rows, targetFormat);

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename=bindarr_collection_${targetFormat}.csv`);
  res.send(csvContent);
}
router.get('/export', route('Export failed', (req, res) => sendExport(req, res)));

// Export exactly the rows a filtered collection view is showing: the client
// sends their entry ids (too many for a query string). Rows that are not the
// caller's are dropped by the user_id predicate like any other.
const EXPORT_SELECTION_MAX = 50000;
router.post('/export', route('Export failed', async (req, res) => {
  const raw = req.body && req.body.entry_ids;
  if (!Array.isArray(raw) || raw.length === 0) return res.status(400).json({ error: 'entry_ids is required' });
  if (raw.length > EXPORT_SELECTION_MAX) return res.status(400).json({ error: `You can export up to ${EXPORT_SELECTION_MAX} rows at once` });
  const ids = [...new Set(raw.map(n => Number(n)).filter(n => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) return res.status(400).json({ error: "Those cards aren't in your collection anymore" });
  return sendExport(req, res, ids);
}));

// The card picked for each row a preview showed, as { key: card id } (see
// utils/importPipeline keyOf): { value: Map } or { error }.
const CHOICE_KEY = /^[0-9a-z]{1,16}$/;
function readChoices(raw) {
  if (raw == null) return { value: new Map() };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'choices must map each row key to a card id' };
  const entries = Object.entries(raw);
  if (entries.length > MAX_IMPORT_ROWS * 2) return { error: 'Too many choices' };
  const value = new Map();
  for (const [key, cardId] of entries) {
    if (!CHOICE_KEY.test(key) || typeof cardId !== 'string' || !cardId || cardId.length > 200) {
      return { error: 'choices must map each row key to a card id' };
    }
    value.set(key, cardId);
  }
  return { value };
}

// Where the copies go: { value: null } nowhere, 'file' the containers the file names, or
// the id of one of the user's.
async function readPlace(raw, userId) {
  if (raw == null || raw === '') return { value: null };
  if (raw === 'file') return { value: raw };
  const id = Number(raw);
  if ((typeof raw !== 'number' && typeof raw !== 'string') || !Number.isInteger(id) || id < 1) {
    return { error: "place must be 'file' or a container's id", code: 'import_invalid' };
  }
  if (!(await ownedLocation(id, userId))) return { error: 'That binder or box was deleted', code: 'import_place_gone' };
  return { value: id };
}

const plural = (n, one, many) => (n === 1 ? one : many);

// The import's summary, in English for logs, scripts and older clients; the app
// words its own from the counts beside it.
function importMessage({ count, wishlisted, noCopies, clamped, undated, unresolved, certConflicts, tagsCreated, already, leftOut, notPlaced }) {
  const empty = noCopies
    ? ` ${noCopies} ${plural(noCopies, 'row', 'rows')} with a quantity of 0 (or none readable) ${plural(noCopies, 'was', 'were')} skipped.`
    : '';
  const adjusted = clamped
    ? ` ${clamped} ${plural(clamped, 'row', 'rows')} had a quantity outside 1–${MAX_QUANTITY} and ${plural(clamped, 'was', 'were')} imported with the nearest number in range.`
    : '';
  const undatedText = undated
    ? ` ${undated} ${plural(undated, 'row', 'rows')} had a date added that is not a date (or is in the future) and ${plural(undated, 'was', 'were')} dated today.`
    : '';
  // Named, not just counted: the list is what lets the user fix the file.
  const examples = unresolved.slice(0, 5).map(r => [r.name, r.set, r.number && `#${r.number}`].filter(Boolean).join(' ')).join(', ');
  const skipped = unresolved.length
    ? ` ${unresolved.length} ${plural(unresolved.length, 'row', 'rows')} didn't match a card and ${plural(unresolved.length, 'was', 'were')} skipped (${examples}${unresolved.length > 5 ? ', …' : ''}). Check their set and card number, then import them again.`
    : '';
  const slabs = certConflicts.length
    ? ` ${certConflicts.length} graded ${plural(certConflicts.length, 'card', 'cards')} named a cert number already in your collection (or earlier in the file) and ${plural(certConflicts.length, 'was', 'were')} skipped (${certConflicts.slice(0, 5).map(c => `${c.grader} ${c.cert}`).join(', ')}).`
    : '';
  const onWishlist = wishlisted
    ? ` ${wishlisted} wishlist ${plural(wishlisted, 'card', 'cards')} went on your Wishlist.`
    : '';
  const tags = tagsCreated ? ` ${tagsCreated} new ${plural(tagsCreated, 'tag was', 'tags were')} created.` : '';
  const here = already ? ` ${already} ${plural(already, 'copy was', 'copies were')} here from an earlier import.` : '';
  const out = leftOut ? ` ${leftOut} ${plural(leftOut, 'row was', 'rows were')} left out.` : '';
  const unfiled = notPlaced ? ` ${notPlaced} ${plural(notPlaced, 'copy is', 'copies are')} not put away: the binder or box is full or doesn't take them.` : '';
  return `${count} imported.${onWishlist}${here}${tags}${empty}${adjusted}${undatedText}${out}${skipped}${slabs}${unfiled}`;
}

// Import endpoint: a card list merged into the collection.
//
//   { format, data }    json (Bindarr's own), manabox (a decklist's text), or csv
//                       (any other value), read by utils/csvMappers
//   preview: true       read and resolve every row, write nothing, and answer what
//                       the import would do (utils/importPipeline describeImport)
//   preset              the app a CSV came from, when its header row is not enough
//   mapping, game       which column is which ({ field: header }), and the game of
//                       rows that name none, for a CSV no preset knows
//   choices             { key: card id }: the cards a preview found, and the one
//                       picked for each ambiguous row
//   suggest: true       (a preview) one list of the lines that need an answer, with what
//                       is off about each and the cards it could mean, and how many
//                       copies are here from an earlier import
//   only_choices: true  (an import) rows without a choice are left out, not looked up
//   skip_existing: true (an import) copies here from an earlier import are left out
//   place               where the copies go: a container's id, or 'file' for the ones the
//                       file names; not put away without it. `make_places: true` makes
//                       those the user does not have
// A preview is counted against a budget of its own (importPreviewLimiter); the
// import it leads to against the import budget, as every import was. Each limiter
// skips the other's requests.
router.post('/import', importLimiter, importPreviewLimiter, route({ error: 'Import failed', code: 'import_failed' }, async (req, res) => {
  const body = req.body || {};
  const { format = 'internal', data } = body;
  if (!data) {
    return res.status(400).json({ error: 'Nothing to import', code: 'import_empty' });
  }

  if (typeof format !== 'string') {
    return res.status(400).json({ error: 'format must be text' });
  }
  const preview = body.preview === true;
  const suggest = preview && body.suggest === true;
  const only = !preview && body.only_choices === true;
  const skipExisting = !preview && body.skip_existing === true;
  const choices = readChoices(body.choices);
  if (choices.error) return res.status(400).json({ error: choices.error, code: 'import_invalid' });
  if (body.preset != null && body.preset !== '' && (typeof body.preset !== 'string' || !Object.prototype.hasOwnProperty.call(PRESETS, body.preset))) {
    return res.status(400).json({ error: `Unknown preset. One of: ${Object.keys(PRESETS).join(', ')}`, code: 'import_invalid' });
  }
  if (body.game != null && body.game !== '' && !games.isGame(body.game)) {
    return res.status(400).json({ error: 'Unknown game', code: 'import_invalid' });
  }
  const place = await readPlace(preview ? null : body.place, req.user.id);
  if (place.error) return res.status(400).json(place);

  const file = pipeline.readImportFile({ format, data, preset: body.preset || null, mapping: body.mapping || null, game: body.game || null });
  if (file.error) return res.status(file.error.status).json(file.error.body);

  // A CSV whose columns no preset knows and no mapping names: the preview asks
  // which is which. An import sent without asking reads it as it always did, and
  // reports the rows it could not match.
  if (file.needsMapping && preview) {
    return res.json({
      preview: true, kind: file.kind, needs_mapping: true,
      headers: file.headers, columns: file.columns, samples: file.samples, detected: file.detected, preset: file.preset,
    });
  }

  let items = [...file.items.map(pipeline.normalizeItem), ...pipeline.looseChosen(file, choices.value)];
  if (items.length > MAX_FILE_ROWS) return tooManyRows(res, items.length);
  const noCopies = items.filter(item => !(pipeline.statedCopies(item) >= 1)).length;
  items = items.filter(item => pipeline.statedCopies(item) >= 1);
  if (items.length === 0 && noCopies) {
    return res.status(400).json({ error: 'Every row in this file has a quantity of 0', code: 'import_no_copies' });
  }
  if (items.length > MAX_IMPORT_ROWS) return tooManyRows(res, items.length);

  // Before any row is looked up, so a file that asks for too many copies costs
  // no provider requests either.
  const totalCopies = items.reduce((n, item) => n + clampImportQuantity(item.quantity).copies, 0);
  if (totalCopies > MAX_IMPORT_COPIES) {
    return res.status(413).json({
      error: `Too many cards (${totalCopies}). The limit is ${MAX_IMPORT_COPIES} at a time.`,
      code: 'import_too_many_copies', params: { count: totalCopies, max: MAX_IMPORT_COPIES },
    });
  }

  const before = suggest || skipExisting ? await pipeline.importedBefore(req.user.id) : null;
  const resolved = await pipeline.resolveItems(items, req.user, choices.value, { only, before });
  if (suggest || only) await pipeline.completeCards(resolved, preview ? COMPLETE_MS.preview : COMPLETE_MS.import);
  const plan = await pipeline.planImport(items, resolved, req.user, { strict: suggest, before });
  if (preview) return res.json(await pipeline.describeImport(file, plan, req.user, { noCopies, suggest, before }));

  // Rows not imported, by name: unmatched ones and ambiguous ones nobody picked a
  // card for.
  const unresolved = [
    ...plan.unmatched.map(r => ({ row: r.row, name: r.name, set: r.set, number: r.number, quantity: r.quantity, reason: r.reason })),
    ...[...plan.ambiguous.values()].map(g => ({ row: g.rows[0], name: g.name, set: g.set || g.set_name, number: g.number, quantity: g.quantity, reason: 'ambiguous' })),
  ];
  if (plan.owned.length === 0 && plan.wanted.length === 0) {
    if (plan.certConflicts.length) {
      return res.status(409).json({
        error: 'You already have every graded card in this file',
        code: 'import_certs_owned', cert_conflicts: plan.certConflicts, unresolved,
      });
    }
    if (file.kind === 'text') return res.status(400).json({ error: 'No cards matched', code: 'manabox_no_match', unresolved });
    return res.status(400).json({
      error: 'No cards matched. Each row needs a set and a card number, or a Bindarr card ID.',
      code: 'import_no_match',
      unresolved,
    });
  }

  const written = await pipeline.writeImport(req.user, plan, {
    ownFormat: file.ownFormat, skipExisting, place: place.value, makePlaces: body.make_places === true,
  });
  return res.json({
    success: true,
    count: written.count,
    wishlisted: written.wishlisted,
    clamped: plan.clamped,
    undated: plan.undated,
    unresolved,
    cert_conflicts: plan.certConflicts,
    tags_created: written.tagsCreated,
    tags_skipped: written.tagsSkipped,
    skipped_zero: noCopies,
    // Copies here from an earlier import, rows nobody chose a card for, and where the
    // rest went: `full` and `refused` are in no container for want of room or by its rules.
    already: written.already,
    left_out: plan.leftOut,
    placed: written.placed,
    full: written.full,
    refused: written.refused,
    places_created: written.places,
    // The history batch of the copies made: POST /collection/history/:batch/undo
    // takes the whole import back out.
    batch_id: written.batchId,
    message: importMessage({
      count: written.count, wishlisted: written.wishlisted, noCopies, clamped: plan.clamped, undated: plan.undated,
      unresolved, certConflicts: plan.certConflicts, tagsCreated: written.tagsCreated,
      already: written.already, leftOut: plan.leftOut, notPlaced: written.full + written.refused,
    }),
  });
}));

// Build a physical box from matching, unfiled cards the user already owns.
router.post('/import-container', importLimiter, route({ error: 'Import failed', code: 'import_failed' }, async (req, res) => {
  const { data, name } = req.body;
  const containerName = String(name || '').trim();
  if (!data || !containerName) {
    return res.status(400).json({ error: 'Enter a name and paste the ManaBox list' });
  }

  const items = parseManaboxText(data);
  if (items.length === 0) return res.status(400).json({ error: 'This list has no cards', code: 'manabox_empty' });
  if (items.length > MAX_IMPORT_ROWS) return tooManyRows(res, items.length);
  const duplicate = await db.get(`SELECT id FROM locations WHERE name = ? AND user_id = ?`, [containerName, req.user.id]);
  if (duplicate) return res.status(400).json({ error: 'You already have a binder or box with that name', code: 'location_name_taken' });

  const { pairs } = await scryfallApi.bulkFetchByIdentifier(items.map(item => ({
    ...item,
    set_id: item.set_code,
    number: item.collector_number
  })));
  if (pairs.length === 0) return res.status(400).json({ error: 'No cards matched', code: 'manabox_no_match' });

  const requested = pairs.reduce((total, { row }) => total + row.quantity, 0);
  let locationId;
  let count = 0;
  await db.withTransaction(async () => {
    const entries = [];
    for (const { row, card } of pairs) {
      let remaining = row.quantity;
      const owned = await db.all(`
        SELECT id FROM collection
        WHERE user_id = ? AND card_id = ? AND printing = ? AND list_type = 'collection'
          AND location_id IS NULL AND quantity = 1
        ORDER BY id
        LIMIT ?
      `, [req.user.id, card.id, row.printing || 'Normal', remaining]);
      for (const entry of owned) {
        entries.push(entry.id);
        remaining--;
      }
    }

    count = entries.length;
    const before = await placesOf(req.user.id, entries);
    const location = await db.run(`
      INSERT INTO locations (name, type, sort_order, foil_sorting, rule_type, game, user_id)
      VALUES (?, 'Box', 'custom', 'normals_first', 'any', 'mtg', ?)
    `, [containerName, req.user.id]);
    locationId = location.lastID;
    const compartment = await db.run(
      `INSERT INTO compartments (location_id, idx, capacity) VALUES (?, 1, ?)`,
      [locationId, Math.max(1, count)]
    );

    for (let index = 0; index < entries.length; index++) {
      await db.run(
        `UPDATE collection SET location_id = ?, compartment_id = ?, position = ? WHERE id = ? AND user_id = ?`,
        [locationId, compartment.lastID, (index + 1) * 1000, entries[index], req.user.id]
      );
    }
    await recordMoved(req.user.id, before);
  });

  const missing = requested - count;
  const skipped = missing ? ` ${missing} card${missing === 1 ? '' : 's'} not found in Unsorted.` : '';
  res.status(201).json({ id: locationId, count, missing, message: `${containerName} created with ${count} cards.${skipped}` });
}));

module.exports = router;
