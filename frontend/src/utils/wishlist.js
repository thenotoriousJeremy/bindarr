// The user's default Wishlist, as the hearts on cards see it: one shared set of
// card ids, so every heart in every view agrees. The list itself is made by the
// server on the first add (routes/lists.js, /api/lists/default), so wanting a
// card needs no setup. Pure (fetch is injected), so it runs under node:test;
// useWishlist.js is the React side.
//
// Adds and removes show at once and are undone if the server refuses; the
// server's answer then replaces the set, so it never drifts from the list.

import { fetchJson } from './request.js';
import { OFFLINE_HEADER } from './swPolicy.js';
import { serverAway } from './waiting.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
// Cards per add request: the server takes at most this many (routes/lists.js BULK_MAX).
const ADD_MAX = 500;

export function createWishlistStore(fetchFn = (...args) => globalThis.fetch(...args), offline = serverAway) {
  let ids = new Set();
  let loaded = false;
  let pending = null;
  // Adds/removes still waiting on the server. Only the last to settle takes the
  // server's set, so an earlier answer cannot drop a heart tapped after it.
  let inflight = 0;
  let writes = 0;   // ever begun: a list read before one is older than what is shown
  let version = 0;
  const listeners = new Set();

  const emit = () => {
    version++;
    listeners.forEach(fn => fn());
  };
  const replace = (cardIds) => {
    ids = new Set(cardIds);
    loaded = true;
    emit();
  };

  // Read once; force re-reads (after the Lists view changed the list).
  function load({ force = false } = {}) {
    if (pending) return pending;
    if (loaded && !force) return Promise.resolve();
    const before = writes;
    const settled = inflight === 0;
    // Through fetchJson, which puts the hearts that wait for the server on the answer.
    pending = fetchJson('/api/lists/default', { fetchImpl: fetchFn })
      .then(({ data, res }) => {
        // What is shown is newer than an answer kept from before the connection went, and
        // than one read before a write.
        if (loaded && (offline() || res.headers?.get(OFFLINE_HEADER) === '1' || !settled || writes !== before)) return;
        if (Array.isArray(data?.card_ids)) replace(data.card_ids);
      })
      .catch(() => { /* offline: the hearts show what they last knew */ })
      .finally(() => { pending = null; });
    return pending;
  }

  // Resolves to { added, already, failed, error }. A selection can be the whole
  // collection (the bulk bars), so it is sent ADD_MAX cards at a time, the most
  // the server takes in one request; a refused part is undone on its own.
  async function add(cardIds) {
    const wanted = [...new Set((cardIds || []).filter(Boolean))];
    if (wanted.length === 0) return { added: 0, already: 0, failed: [], error: null };
    const fresh = new Set(wanted.filter(id => !ids.has(id)));
    const undo = (part) => {
      const gone = part.filter(id => fresh.has(id));
      if (!gone.length) return;
      ids = new Set([...ids].filter(id => !gone.includes(id)));
      emit();
    };
    if (fresh.size) {
      ids = new Set([...ids, ...fresh]);
      emit();
    }
    const out = { added: 0, already: 0, failed: [], error: null };
    let serverIds = null;
    inflight++;
    writes++;
    try {
      for (let i = 0; i < wanted.length; i += ADD_MAX) {
        const part = wanted.slice(i, i + ADD_MAX);
        try {
          const res = await fetchFn('/api/lists/default/items', {
            method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ card_ids: part }),
          });
          const body = await res.json().catch(() => ({}));
          if (!res.ok) {
            undo(part);
            out.failed.push(...part);
            out.error = out.error || body.error || null;
            continue;
          }
          out.added += body.added || 0;
          out.already += body.already || 0;
          out.failed.push(...(body.failed || []));
          if (Array.isArray(body.card_ids)) serverIds = body.card_ids;
        } catch {
          undo(part);
          out.failed.push(...part);
        }
      }
      if (inflight === 1 && serverIds) replace(serverIds);
      return out;
    } finally {
      inflight--;
    }
  }

  // Resolves to true when the card came off.
  async function remove(cardId) {
    if (!cardId) return false;
    const had = ids.has(cardId);
    if (had) {
      ids = new Set([...ids].filter(id => id !== cardId));
      emit();
    }
    const undo = () => {
      if (!had) return;
      ids = new Set([...ids, cardId]);
      emit();
    };
    inflight++;
    writes++;
    try {
      const res = await fetchFn(`/api/lists/default/items/${encodeURIComponent(cardId)}`, { method: 'DELETE' });
      if (!res.ok) { undo(); return false; }
      const body = await res.json().catch(() => ({}));
      if (inflight === 1 && Array.isArray(body.card_ids)) replace(body.card_ids);
      return true;
    } catch {
      undo();
      return false;
    } finally {
      inflight--;
    }
  }

  return {
    load,
    add,
    remove,
    has: (cardId) => ids.has(cardId),
    size: () => ids.size,
    isLoaded: () => loaded,
    // A new session must not see the last account's hearts.
    reset() {
      ids = new Set();
      loaded = false;
      emit();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getVersion: () => version,
  };
}

export const wishlist = createWishlistStore();
