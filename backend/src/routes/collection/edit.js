// Editing copies: any set of fields on any set of copies, in one transaction, with
// a history batch that undoes it (utils/collectionHistory.js).
//
//   POST /collection/edit   { entry_ids, count?, changes }
//
// It serves the card popup on a stack ("all 4 copies", "only 1 of them"), the
// collection's Edit N copies dialog, the table view's cells and the older bulk
// actions (bulk.js), so they all check, file, re-sort and record the same way.
//
// `changes` holds only what changes; a field left out is left alone:
//   condition, printing, language          as the single edit takes them
//   card_id                                 another printing of the same card
//   purchase_price                          a number, or null to clear it
//   notes                                   { mode: 'replace' | 'append', text }
//   is_trade, favorite, signed, altered, misprint, proxy   true / false
//   added_at                                as readAddedAt reads it
//   grader, grade, cert_number              a cert only on one copy
//   market_value                            a number, or null for the market price
//   location_id                             a container id, or null for Unsorted
//   tags_add, tags_remove                   the user's tag ids
//
// `count` picks that many of the copies (copies in no container first, then any a
// checked-out deck does not hold, then the newest), which is how "split off 1 of
// these 4 as foil" is said. A copy a change cannot apply to (a finish its game
// does not have, a language it was never printed in, another card's printing) is
// left as it was and counted in `skipped`, by reason, rather than failing the rest.
const db = require('../../db');
const languages = require('../../utils/languages');
const cardApi = require('../../utils/cardApi');
const tcgdexApi = require('../../tcgdexApi');
const { rebalanceCompartments } = require('../../utils/compartmentSort');
const { placeCopies } = require('../../utils/collectionHelpers');
const { recordEvents, diff, newBatchId, SORTED_BY } = require('../../utils/collectionHistory');
const {
  CONDITIONS, PRINTINGS, GRADERS, COPY_FLAGS, readPurchasePrice, readAddedAt, cardIdForLanguage, printingAllowed,
} = require('./shared');

const MAX_IDS = 50000;
const CHUNK = 500;
const NOTES_MAX = 4000;

class EditRefusal extends Error {
  constructor(status, message, code, params) { super(message); this.status = status; this.code = code; this.params = params; }
}
const refuse = (message, code, params) => new EditRefusal(400, message, code, params);

const chunks = (list) => {
  const out = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
};
const holes = (list) => list.map(() => '?').join(',');
const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// `changes`, checked and normalized, or an EditRefusal. `oneCopy` says whether the
// edit reaches exactly one copy, which a cert number needs.
function readChanges(raw, { oneCopy }) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw refuse('changes is required');
  const out = {};
  if (raw.condition !== undefined) {
    if (!CONDITIONS.includes(raw.condition)) throw refuse('Invalid condition', 'invalid_condition');
    out.condition = raw.condition;
  }
  if (raw.printing !== undefined) {
    if (!PRINTINGS.includes(raw.printing)) throw refuse('Invalid printing', 'invalid_printing');
    out.printing = raw.printing;
  }
  if (raw.language !== undefined) {
    if (!languages.LANGUAGES.some(l => l.name === raw.language)) throw refuse('Invalid language', 'invalid_language');
    out.language = raw.language;
  }
  if (raw.card_id !== undefined) {
    if (typeof raw.card_id !== 'string' || !raw.card_id) throw refuse('card_id must be a card id', 'invalid_card');
    out.card_id = raw.card_id;
  }
  if (raw.purchase_price !== undefined) {
    const price = readPurchasePrice(raw.purchase_price);
    if (price.error) throw refuse(price.error, 'invalid_price');
    out.purchase_price = price.value;
  }
  if (raw.notes !== undefined) {
    const mode = raw.notes && raw.notes.mode === 'append' ? 'append' : 'replace';
    const text = raw.notes && typeof raw.notes === 'object' ? raw.notes.text : raw.notes;
    if (text != null && typeof text !== 'string') throw refuse('notes must be text', 'invalid_notes');
    if (String(text || '').length > NOTES_MAX) throw refuse(`Notes can be at most ${NOTES_MAX} characters`, 'notes_too_long');
    out.notes = { mode, text: String(text || '') };
  }
  for (const flag of ['is_trade', 'favorite', ...COPY_FLAGS]) {
    if (raw[flag] !== undefined) out[flag] = raw[flag] ? 1 : 0;
  }
  if (raw.added_at !== undefined) {
    const added = readAddedAt(raw.added_at);
    if (added.error) throw refuse(added.error, 'invalid_added_at');
    out.added_at = added.value;
  }
  if (raw.grader !== undefined) {
    if (!GRADERS.includes(raw.grader)) throw refuse(`Invalid grader. One of: ${GRADERS.join(', ')}`, 'invalid_grader');
    const graded = raw.grader !== 'Raw';
    const grade = !graded || raw.grade == null || raw.grade === '' ? null : Number(raw.grade);
    if (grade != null && !(grade > 0 && grade <= 10)) throw refuse('grade must be between 0 and 10', 'invalid_grade');
    const cert = graded && raw.cert_number ? String(raw.cert_number).trim() : null;
    if (cert && !oneCopy) throw refuse('A certification number belongs to one card. Edit graded copies one at a time.', 'cert_one_copy');
    out.grading = { grader: raw.grader, grade, cert };
  }
  if (raw.market_value !== undefined) {
    if (raw.market_value === null || raw.market_value === '') {
      out.market_value = null;
    } else {
      const value = Number(raw.market_value);
      if (!Number.isFinite(value) || value < 0) throw refuse('market_value must be a number of 0 or more', 'invalid_market_value');
      out.market_value = value;
    }
  }
  if (raw.location_id !== undefined) {
    const id = raw.location_id === null || raw.location_id === '' ? null : Number(raw.location_id);
    if (id !== null && !(Number.isInteger(id) && id > 0)) throw refuse('location_id must be a container id or null', 'invalid_location');
    out.location_id = id;
  }
  for (const key of ['tags_add', 'tags_remove']) {
    if (raw[key] === undefined) continue;
    if (!Array.isArray(raw[key]) || !raw[key].every(id => Number.isSafeInteger(Number(id)) && Number(id) > 0)) {
      throw refuse(`${key} must be a list of tag ids`, 'invalid_tags');
    }
    out[key] = [...new Set(raw[key].map(Number))];
  }
  if (Object.keys(out).length === 0) throw refuse('Nothing to change', 'nothing_to_change');
  return out;
}

// The user's copies among `ids`, with the card each is a copy of.
async function ownedRows(ids, userId) {
  const rows = [];
  for (const part of chunks(ids)) {
    rows.push(...await db.all(
      `SELECT c.*, cc.name AS card_name, cc.printed_name AS card_printed_name, cc.game AS card_game,
              (SELECT 1 FROM deck_allocations da WHERE da.entry_id = c.id) AS held
         FROM collection c JOIN card_cache cc ON cc.id = c.card_id
        WHERE c.id IN (${holes(part)}) AND c.user_id = ?`,
      [...part, userId]
    ));
  }
  return rows;
}

// `count` of `rows`, the ones it disturbs least to change: copies in no container
// first (nothing to re-file), then copies no checked-out deck holds, then newest.
function pickCopies(rows, count) {
  return [...rows].sort((a, b) =>
    (a.location_id == null ? 0 : 1) - (b.location_id == null ? 0 : 1)
    || (a.held ? 1 : 0) - (b.held ? 1 : 0)
    || b.id - a.id
  ).slice(0, count);
}

const namesOf = (name, printed) => [name, printed].filter(Boolean).map(n => String(n).trim().toLowerCase());

// The printing a version change moves copies to: from the cache, or fetched.
async function loadPrinting(cardId, user) {
  await cardApi.hydrate(cardId).catch(() => {});
  let card = await db.get(`SELECT * FROM card_cache WHERE id = ?`, [cardId]);
  if (!card) card = await cardApi.getCardById(cardId, { tcgApiKey: user.tcg_api_key }).catch(() => null);
  return card ? tcgdexApi.learnEnglishName(card) : null;
}

// Apply `rawChanges` to the user's copies among `entryIds` (see the top of this
// file). Resolves { affected, skipped, batch_id, entry_ids, container_full,
// rule_rejected }, or throws an EditRefusal for a request that cannot be done.
async function applyCopyChanges(user, entryIds, rawChanges, { count = null, event = 'edited' } = {}) {
  const ids = [...new Set((Array.isArray(entryIds) ? entryIds : []).map(n => Number(n)).filter(n => Number.isSafeInteger(n) && n > 0))];
  if (ids.length === 0) throw refuse('entry_ids is required', 'no_entries');
  if (ids.length > MAX_IDS) throw refuse(`Edit at most ${MAX_IDS} copies at once`, 'too_many_entries');
  if (count != null && !(Number.isInteger(Number(count)) && Number(count) >= 1)) throw refuse('count must be a whole number of 1 or more', 'invalid_count');
  const reach = count != null ? Math.min(Number(count), ids.length) : ids.length;
  const changes = readChanges(rawChanges, { oneCopy: reach === 1 });

  let rows = await ownedRows(ids, user.id);
  if (count != null) rows = pickCopies(rows, Number(count));
  if (rows.length === 0) return { affected: 0, matched: 0, skipped: {}, batch_id: null, entry_ids: [] };

  // Everything that can reach a card provider, before the transaction.
  const languageTarget = new Map();
  if (changes.language) {
    for (const row of rows) {
      const game = row.card_game || row.game;
      if (row.language === changes.language || languageTarget.has(row.card_id) || !languages.isLanguageSupported(game, changes.language)) continue;
      languageTarget.set(row.card_id, await cardIdForLanguage(row.card_id, changes.language).catch(() => row.card_id));
    }
  }
  let version = null;
  if (changes.card_id) {
    version = await loadPrinting(changes.card_id, user);
    if (!version) throw new EditRefusal(404, `Card ID ${changes.card_id} not found.`, 'card_not_found');
  }
  let tagIds = null;
  if (changes.tags_add || changes.tags_remove) {
    const asked = [...new Set([...(changes.tags_add || []), ...(changes.tags_remove || [])])];
    const own = await db.all(`SELECT id FROM tags WHERE user_id = ? AND id IN (${holes(asked)})`, [user.id, ...asked]);
    if (own.length !== asked.length) throw new EditRefusal(404, 'Tag not found', 'tag_not_found');
    tagIds = asked;
  }
  if (changes.location_id) {
    const loc = await db.get(`SELECT id FROM locations WHERE id = ? AND user_id = ?`, [changes.location_id, user.id]);
    if (!loc) throw new EditRefusal(404, 'Container not found', 'location_not_found');
  }

  return db.withTransaction(async () => {
    const batchId = newBatchId();
    const skipped = {};
    const skip = (reason) => { skipped[reason] = (skipped[reason] || 0) + 1; };
    const events = new Map();
    const groups = new Map();
    const touched = new Set();
    const eventFor = (row) => {
      if (!events.has(row.id)) events.set(row.id, { entry_id: row.id, card_id: row.card_id, event, changes: {} });
      return events.get(row.id);
    };

    if (changes.grading && changes.grading.cert) {
      const dup = await db.get(
        `SELECT id FROM collection WHERE user_id = ? AND grader = ? AND cert_number = ? AND id != ?`,
        [user.id, changes.grading.grader, changes.grading.cert, rows[0].id]
      );
      if (dup) throw new EditRefusal(409, `${changes.grading.grader} cert ${changes.grading.cert} is already in your collection.`, 'cert_in_use');
    }

    for (const row of rows) {
      const game = row.card_game || row.game;
      const next = {};
      if (changes.condition !== undefined) next.condition = changes.condition;
      if (changes.printing !== undefined) {
        if (printingAllowed(game, changes.printing)) next.printing = changes.printing;
        else if (row.printing !== changes.printing) skip('printing_not_in_game');
      }
      if (changes.language !== undefined && changes.language !== row.language) {
        if (!languages.isLanguageSupported(game, changes.language)) {
          skip('language_not_printed');
        } else {
          next.language = changes.language;
          const target = languageTarget.get(row.card_id);
          if (target && target !== row.card_id) next.card_id = target;
        }
      }
      if (version && version.id !== row.card_id) {
        const sameGame = (version.game || cardApi.gameOf(version.id)) === game;
        const sameName = namesOf(version.name, version.printed_name).some(n => namesOf(row.card_name, row.card_printed_name).includes(n));
        if (sameGame && sameName) next.card_id = version.id;
        else skip('other_card');
      }
      if (changes.purchase_price !== undefined) next.purchase_price = changes.purchase_price;
      if (changes.notes) {
        const old = String(row.notes || '');
        next.notes = changes.notes.mode === 'append' && old.trim()
          ? `${old.replace(/\s+$/, '')}\n${changes.notes.text}`.slice(0, NOTES_MAX)
          : changes.notes.text;
      }
      for (const flag of ['is_trade', 'favorite', ...COPY_FLAGS]) {
        if (changes[flag] !== undefined) next[flag] = changes[flag];
      }
      if (changes.added_at !== undefined) next.added_at = changes.added_at;
      if (changes.grading) {
        next.grader = changes.grading.grader;
        next.grade = changes.grading.grade;
        next.cert_number = changes.grading.cert;
      }
      if (changes.market_value !== undefined) {
        next.market_value = changes.market_value;
        if (!(Number(row.market_value) === changes.market_value)) {
          next.market_value_source = changes.market_value == null ? null : 'manual';
          next.market_value_at = changes.market_value == null ? null : now();
        }
      }
      const delta = diff(row, next);
      if (!Object.keys(delta).length) continue;
      const update = Object.fromEntries(Object.entries(delta).map(([field, [, after]]) => [field, after]));
      const key = JSON.stringify(update);
      if (!groups.has(key)) groups.set(key, { update, ids: [] });
      groups.get(key).ids.push(row.id);
      Object.assign(eventFor(row).changes, delta);
      if (row.compartment_id && Object.keys(delta).some(field => SORTED_BY.has(field))) touched.add(row.compartment_id);
    }

    for (const { update, ids: groupIds } of groups.values()) {
      const fields = Object.keys(update);
      for (const part of chunks(groupIds)) {
        await db.run(
          `UPDATE collection SET ${fields.map(f => `${f} = ?`).join(', ')} WHERE id IN (${holes(part)}) AND user_id = ?`,
          [...fields.map(f => update[f]), ...part, user.id]
        );
      }
    }

    // Tags: each copy's set before and after, so an undo can put it back exactly.
    if (tagIds) {
      const have = new Map(rows.map(row => [row.id, []]));
      for (const part of chunks(rows.map(r => r.id))) {
        for (const link of await db.all(`SELECT collection_id, tag_id FROM collection_tags WHERE collection_id IN (${holes(part)})`, part)) {
          have.get(link.collection_id).push(link.tag_id);
        }
      }
      for (const row of rows) {
        const before = have.get(row.id).sort((a, b) => a - b);
        const after = [...new Set([...before.filter(id => !(changes.tags_remove || []).includes(id)), ...(changes.tags_add || [])])]
          .sort((a, b) => a - b);
        if (before.join(',') === after.join(',')) continue;
        for (const tagId of after.filter(id => !before.includes(id))) {
          await db.run(`INSERT OR IGNORE INTO collection_tags (collection_id, tag_id) VALUES (?, ?)`, [row.id, tagId]);
        }
        for (const tagId of before.filter(id => !after.includes(id))) {
          await db.run(`DELETE FROM collection_tags WHERE collection_id = ? AND tag_id = ?`, [row.id, tagId]);
        }
        eventFor(row).changes.tags = [before, after];
      }
    }

    // A move: filed against the container's own order, as the bulk move files them.
    let noRoom = 0;
    let refused = 0;
    if (changes.location_id !== undefined) {
      const moving = rows.filter(row => changes.location_id === null
        ? (row.location_id != null || row.compartment_id != null)
        : row.location_id !== changes.location_id);
      if (moving.length) {
        // The values the edit above may have changed, so a copy made foil and moved
        // in one go files as a foil.
        const current = new Map();
        for (const part of chunks(moving.map(r => r.id))) {
          for (const r of await db.all(`SELECT id, card_id, printing, language, favorite, added_at FROM collection WHERE id IN (${holes(part)}) AND user_id = ?`, [...part, user.id])) current.set(r.id, r);
        }
        const { placements, plan } = await placeCopies({
          locationId: changes.location_id,
          userId: user.id,
          copies: moving.map(row => ({ ...current.get(row.id), entry_id: row.id })),
        });
        for (let i = 0; i < moving.length; i++) {
          const row = moving[i];
          const place = placements[i];
          if (place.full) { noRoom++; continue; }
          if (place.rejected) { refused++; continue; }
          const target = changes.location_id === null
            ? { location_id: null, compartment_id: null, position: 0 }
            : { location_id: place.compartment_id ? (place.location_id ?? changes.location_id) : null, compartment_id: place.compartment_id, position: place.compartment_id ? place.position : 0 };
          await db.run(`UPDATE collection SET location_id = ?, compartment_id = ?, position = ? WHERE id = ? AND user_id = ?`,
            [target.location_id, target.compartment_id, target.position, row.id, user.id]);
          Object.assign(eventFor(row).changes, diff(row, target));
          if (row.compartment_id) touched.add(row.compartment_id);
        }
        if (plan) for (const compartmentId of plan.touched()) touched.add(compartmentId);
      }
    }

    if (touched.size) await rebalanceCompartments(db, [...touched]);
    const recorded = [...events.values()].filter(e => Object.keys(e.changes).length);
    await recordEvents(user.id, recorded, { batchId });
    return {
      affected: recorded.length,
      // The user's copies the edit was for, changed or already as asked.
      matched: rows.length,
      skipped,
      batch_id: recorded.length ? batchId : null,
      entry_ids: recorded.map(e => e.entry_id),
      container_full: noRoom > 0,
      unplaced: noRoom,
      rule_rejected: refused,
    };
  });
}

async function editCopies(req, res) {
  try {
    const body = req.body || {};
    const result = await applyCopyChanges(req.user, body.entry_ids, body.changes, { count: body.count ?? null });
    res.json(result);
  } catch (error) {
    if (error instanceof EditRefusal) return res.status(error.status).json({ error: error.message, code: error.code, params: error.params });
    console.error('Edit failed:', error);
    res.status(500).json({ error: 'Failed to edit the cards', code: 'edit_failed' });
  }
}

function register(router) {
  router.post('/collection/edit', editCopies);
}

module.exports = { register, applyCopyChanges, EditRefusal, readChanges, pickCopies };
