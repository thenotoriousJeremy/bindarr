// Undo for the actions that have an inverse on the server:
// - a delete, of copies or of anything else, which goes to the trash: restore its batch;
// - a container put in order again: every copy back where it was;
// - a move to Unsorted: put each copy back where it was (the bulk endpoint
//   reports where that was);
// - loose cards put away all at once: the ones it filed taken out again;
// - removing a card from a deck: add it back at its old quantity;
// - any edit of copies (one or many fields, one or many copies): the server
//   recorded it as a history batch, and undoing that batch puts each field back
//   wherever the copy still holds what the edit wrote (utils/collectionHistory);
// - an add that just happened (Search & Add's drawer, a list item's "Got it"):
//   delete the copies it made, and put back the list item it took off its list.
// Anything else gets no Undo button rather than an inverse that guesses.
import { apiErrorText } from './apiError.js';

// The way back from the trash, from what a delete answered.
export const trashUndo = (data) => (data?.trash_batch ? { kind: 'trash', batch: data.trash_batch } : null);

// Which undo a finished action offers, from what the server answered.
export function undoFor(action, value, data) {
  if (!data) return null;
  if (action === 'delete') return trashUndo(data);
  if (action === 'move' && !value && Array.isArray(data.previous) && data.previous.length > 0) {
    return { kind: 'placement', placements: data.previous };
  }
  if (data.history_batch) return { kind: 'history', batch: data.history_batch };
  if (data.batch_id) return { kind: 'history', batch: data.batch_id };
  return null;
}

// The Undo an edit offers: its history batch (POST /collection/edit answers
// batch_id; PUT /collection/:id and the bulk actions history_batch).
export function historyUndo(data) {
  const batch = data && (data.batch_id || data.history_batch);
  return batch ? { kind: 'history', batch } : null;
}

// The single-copy unfile in storage knows where the copy was itself.
export function placementUndo(card) {
  if (!card || (!card.compartment_id && !card.location_id)) return null;
  return {
    kind: 'placement',
    placements: [{ entry_id: card.entry_id, location_id: card.location_id, compartment_id: card.compartment_id, position: card.position }]
  };
}

// A card removed from a deck goes back where it was: the main deck, or (`board`)
// the sideboard.
export function deckCardUndo(deckId, card) {
  if (!deckId || !card || !(card.quantity > 0)) return null;
  return { kind: 'deckCard', deckId, cardId: card.id, quantity: card.quantity, ...(card.board === 'side' ? { board: 'side' } : {}) };
}

// A container put in order again (POST /locations/:id/resort answers every copy with
// where it `was` and where it went).
export function resortUndo(location, placed) {
  const copies = placed.filter(p => p.was).map(({ entry, was, recommended }) => ({
    id: entry.entry_id, was,
    now: { compartment_id: recommended?.compartment_id ?? null, position: recommended?.position ?? 0 },
  }));
  return copies.length ? { kind: 'resort', location, copies } : null;
}

// The copies that putting everything away filed (POST /locations/put-away/all), in no
// container before.
export const looseUndo = (ids) => (Array.isArray(ids) && ids.length ? { kind: 'loose', ids } : null);

// The copies an add just made (its `ids`), and the list item it took off a list,
// if it did ({ listId, item }: the item as POST /lists/:id/items takes it).
export function addedUndo(ids, listItem = null) {
  const entries = (Array.isArray(ids) ? ids : []).filter(id => id != null);
  if (entries.length === 0) return null;
  return { kind: 'added', ids: entries, listItem: listItem && listItem.listId && listItem.item ? listItem : null };
}

// Copies deleted at once, at most this many requests in flight.
const DELETE_AT_ONCE = 8;

// Delete for good, not to the trash (?trash=0, as the rapid add's undo does): a
// copy that existed for a moment is nothing to restore later. One already gone
// (deleted by hand meanwhile) counts as deleted. Then the list item goes back.
async function undoAdd(undo, fetchImpl) {
  let removed = 0;
  for (let i = 0; i < undo.ids.length; i += DELETE_AT_ONCE) {
    const results = await Promise.all(undo.ids.slice(i, i + DELETE_AT_ONCE).map(id =>
      fetchImpl(`/api/collection/${encodeURIComponent(id)}?trash=0`, { method: 'DELETE' })));
    for (const res of results) {
      if (!res.ok && res.status !== 404) return { ok: false, data: { removed } };
      removed++;
    }
  }
  let relisted = false;
  if (undo.listItem) {
    const res = await fetchImpl(`/api/lists/${encodeURIComponent(undo.listItem.listId)}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(undo.listItem.item),
    });
    if (!res.ok) return { ok: false, data: { removed } };
    relisted = true;
  }
  return { ok: true, data: { removed, relisted } };
}

function request(undo) {
  const json = { 'Content-Type': 'application/json' };
  if (undo.kind === 'trash') {
    return [`/api/collection/trash/${encodeURIComponent(undo.batch)}/restore`, { method: 'POST' }];
  }
  if (undo.kind === 'placement') {
    return ['/api/collection/restore-placement', { method: 'POST', headers: json, body: JSON.stringify({ placements: undo.placements }) }];
  }
  if (undo.kind === 'history') {
    return [`/api/collection/history/${encodeURIComponent(undo.batch)}/undo`, { method: 'POST' }];
  }
  if (undo.kind === 'resort') {
    return [`/api/locations/${undo.location}/resort/undo`, { method: 'POST', headers: json, body: JSON.stringify({ copies: undo.copies }) }];
  }
  if (undo.kind === 'loose') {
    return ['/api/collection/bulk', { method: 'POST', headers: json, body: JSON.stringify({ entry_ids: undo.ids, action: 'move', value: null }) }];
  }
  if (undo.kind === 'deckCard') {
    const body = { card_id: undo.cardId, quantity: undo.quantity, ...(undo.board ? { board: undo.board } : {}) };
    return [`/api/decks/${undo.deckId}/cards`, { method: 'POST', headers: json, body: JSON.stringify(body) }];
  }
  throw new Error(`Unknown undo: ${undo.kind}`);
}

// Run an undo. Resolves { ok, data } and never throws, so a toast button can
// await it without its own try/catch.
export async function runUndo(undo, fetchImpl = fetch) {
  try {
    if (undo.kind === 'added') return await undoAdd(undo, fetchImpl);
    const [url, init] = request(undo);
    const res = await fetchImpl(url, init);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: {} };
  }
}

// The translation key and values for what an undo achieved.
export function undoResult(undo, { ok, data }) {
  if (!ok) return { key: 'undo.failed', values: {} };
  if (undo.kind === 'trash') {
    // It was never sent (utils/waiting.js).
    if (data.taken_back) return { key: 'undo.done', values: {} };
    // A page has no name of its own, only its container's.
    if (data.item) return data.item.name && data.item.kind !== 'page' ? { key: 'undo.itemBack', values: { name: data.item.name } } : { key: 'undo.done', values: {} };
    // A row deleted from the collection's old wishlist is a wanted card: the
    // server puts it back on the Wishlist, not in the collection.
    const wished = Number(data.wishlisted) || 0;
    if (wished > 0) {
      return data.restored > 0
        ? { key: 'undo.restoredSomeWishlisted', values: { count: data.restored, wishlisted: wished } }
        : { key: 'undo.wishlisted', values: { count: wished } };
    }
    if (data.unsorted > 0) return { key: 'undo.restoredSomeUnsorted', values: { count: data.restored, unsorted: data.unsorted } };
    return { key: 'undo.restored', values: { count: data.restored } };
  }
  if (undo.kind === 'placement' && data.unplaced > 0) return { key: 'undo.placedSomeUnsorted', values: { count: data.unplaced } };
  if (undo.kind === 'history') {
    if (data.taken_back) return { key: 'undo.done', values: {} };
    if (data.kept > 0) return { key: 'undo.historyKept', values: { count: data.restored || 0, kept: data.kept } };
    return { key: 'undo.historyRestored', values: { count: data.restored || 0 } };
  }
  if (undo.kind === 'added') {
    return { key: data.relisted ? 'addFlow.undoneGotIt' : 'addFlow.undoneAdd', values: { count: Number(data.removed) || 0 } };
  }
  return { key: 'undo.done', values: {} };
}

// What an undo achieved, said: [message, options] for showToast. A refusal in the
// server's words, where it has any this app knows.
export function undoSaid(t, undo, result) {
  if (!result.ok) return [apiErrorText(t, result.data?.code ? result.data : {}, 'undo.failed'), { error: true }];
  const { key, values } = undoResult(undo, result);
  return [t(key, values)];
}

// Whether what was done has not reached the server yet (utils/waiting.js).
const isWaiting = ({ batch, ids }) => (typeof batch === 'string' && batch.startsWith('waiting:')) || !!ids?.some(id => id < 0);

// Toast options for showToast(message, options): an Undo button that runs the
// undo, reports the result and lets the caller refresh. No undo, no button.
export function undoToast(undo, { showToast, t, onDone }) {
  if (!undo) return undefined;
  return {
    ...(isWaiting(undo) ? { kept: true } : {}),
    onAction: async () => {
      const result = await runUndo(undo);
      showToast(...undoSaid(t, undo, result));
      if (result.ok && onDone) onDone();
    }
  };
}

// How many things are in the trash (GET /api/collection/trash): copies, and what else
// was deleted. Undefined until it is known.
export const trashCount = (data) => data && (data.batches || []).reduce((n, b) => n + b.count, 0) + (data.items || []).length;

// SQLite's CURRENT_TIMESTAMP is UTC without a zone ('2026-11-07 12:00:00').
export function parseSqliteUtc(ts) {
  if (!ts) return null;
  const d = new Date(`${String(ts).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Whole days until a trash batch is purged, never below 0.
export function daysLeft(expiresAt, now = Date.now()) {
  const d = parseSqliteUtc(expiresAt);
  if (!d) return 0;
  return Math.max(0, Math.ceil((d.getTime() - now) / 86400000));
}
