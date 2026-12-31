// Changes made while the server cannot be reached: kept on this device, shown on the
// lists as if they were done, and sent in order once it can be (utils/waitingOps.js says
// which changes can wait, and how each is read, sent and shown).
//
// The fetch interceptor (App.jsx) hands every write to handle(). One that can wait gets
// an answer like the server's own, so the view that made it goes on as usual, its Undo
// too: the batch in that answer (`waiting:KEY`) takes the change back here, or, once it
// was sent, undoes it on the server.
//
// Never twice: each change carries a key (SENT_HEADER) which the server keeps with its
// answer (backend/src/middleware/sentOnce.js). A change whose answer was lost on the way
// is sent again under the same key and gets that answer, not a second effect.
//
// One taken back after it was tried may have been made: the server is asked, never to make
// it if it has not, and it is undone there if it has.
//
// Never lost quietly: one the server refuses stays on the list, with the reason, until
// the user puts it away. The list is per account and server, and outlives the session.
import { isSuperseded } from './session.js';
import { loadStoredUser } from './storedUser.js';
import { answerFor, copiesAfter, idsOfChange, isWaitingId, madeBy, missedBy, namesWaitingCopy, overCopies, overDeck, overSet, readChange, requestFor } from './waitingOps.js';

export const SENT_HEADER = 'X-Bindarr-Change';
// Whose cards a change was made to. The server refuses it (other_collection) when the login
// it arrives with has gone to somebody else's meanwhile, and it waits until that is back.
export const COLLECTION_HEADER = 'X-Bindarr-Collection';
const toCollection = (who) => { const id = String(who || '').split('|')[1]; return id ? { [COLLECTION_HEADER]: id } : {}; };
export const BACK_HEADER = 'X-Bindarr-Take-Back';
const PREFIX = 'bindarr_waiting:';
const BATCH = 'waiting:';
// Copies remembered with one change, so that a list they come into can show them.
const ROWS_KEPT = 60;
// How many sent changes an Undo still on screen can name.
const SENT_KEPT = 200;
const ANSWERS_KEPT = 60;
// And how many rows they may hold together: one collection's worth, not sixty.
const ANSWER_ROWS = 20000;
// Refused for good: made in part, or perhaps, and never to be made again.
const DONE_WITH = new Set(['partly', 'change_unsure', 'already']);
// The server cannot answer now; it is no refusal.
const LATER = new Set([401, 408, 425, 429, 502, 503, 504]);
const NOT_NOW = new Set(['change_running', 'other_collection']);
// What a proxy says while Bindarr is down.
const GATEWAY = new Set([502, 503, 504]);

const isAbortError = (err) => err?.name === 'AbortError';
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const parse = (body) => { try { return typeof body === 'string' ? JSON.parse(body) : null; } catch { return null; } };
const slim = (row) => { const kept = { ...row }; delete kept.oracle_text; return kept; };

// A version 4 UUID. crypto.randomUUID exists only on https and localhost, and Bindarr is
// often opened at a plain http:// address on a home network; getRandomValues is everywhere.
export function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function createWaiting({ storage, owner, offline, unreachable = () => {}, send, now = () => Date.now(), newKey = uuid, lock = (work) => work() }) {
  const listeners = new Set();
  const flushed = new Set();
  let version = 0;
  let seen = { raw: null, state: null };
  let running = null;
  let sending = null;

  // What the pages last read (remember): the copies by id, and whole answers by address,
  // which stand in for one that cannot be had.
  let whose = null;
  let copies = new Map();
  let answers = new Map();
  // Cards of the decks read, which need not be among the copies.
  let deckCards = new Map();
  let answerRows = 0;
  const mine = () => {
    const who = owner();
    if (who !== whose) { whose = who; copies = new Map(); answers = new Map(); deckCards = new Map(); answerRows = 0; }
    return who;
  };
  const rowsIn = (data) => (Array.isArray(data) ? data.length : data?.cards?.length || 1);
  const forget = (url) => {
    const had = answers.get(url);
    if (had) { answerRows -= rowsIn(had.data); answers.delete(url); }
  };

  // The list is read from storage each time, so that two tabs never write over each other.
  const read = () => {
    const who = owner();
    let raw = null;
    try { raw = who ? storage.getItem(PREFIX + who) : null; } catch (err) { console.error('Could not read the waiting changes:', err); }
    if (raw !== seen.raw || !seen.state) seen = { raw, state: { items: [], ids: {}, batches: {}, ...parse(raw) } };
    return seen.state;
  };
  const emit = () => { version++; listeners.forEach(fn => fn()); };
  // Whether it could be written down.
  const write = (state) => {
    const who = owner();
    if (!who) return false;
    try {
      if (!state.items.length && !Object.keys(state.ids).length && !Object.keys(state.batches).length) storage.removeItem(PREFIX + who);
      else storage.setItem(PREFIX + who, JSON.stringify(state));
    } catch (err) {
      console.error('Could not keep the change:', err);
      return false;
    }
    emit();
    return true;
  };
  const patch = (key, change) => {
    const state = read();
    return write({ ...state, items: state.items.map(one => (one.key === key ? { ...one, ...change } : one)) });
  };

  // The same while sending, on a device with no room left: without the copies it remembers
  // to show, a change takes less than before. False: sending has to stop here, or it would
  // go round the same change for ever.
  const put = (key, change) => patch(key, change) || patch(key, { ...change, rows: [] });

  // What is waiting, as the user sees it, and what is to be sent: also what was taken back.
  const items = () => read().items.filter(one => !one.back);
  const pending = () => items().filter(one => !one.refused);
  const toSend = () => read().items.filter(one => !one.refused);
  const newId = () => { let id; do id = -(1 + Math.floor(Math.random() * 1e12)); while (copies.has(id)); return id; };
  const real = (id) => read().ids[id] ?? id;

  // ---------------------------------------------------------------- what is on screen

  const rowsKept = () => new Map(items().flatMap(one => one.rows || []).map(row => [row.entry_id, row]));
  const after = () => {
    const kept = rowsKept();
    const rowOf = (id) => copies.get(id) || kept.get(id) || null;
    const likeCard = (cardId) => {
      for (const row of kept.values()) if (row.card_id === cardId) return row;
      for (const row of copies.values()) if (row.card_id === cardId) return row;
      return deckCards.get(cardId) || null;
    };
    const done = copiesAfter(pending(), rowOf, likeCard);
    return { done, likeCard, rowNow: (id) => (done.has(id) ? done.get(id) : rowOf(id)), rowOf };
  };

  // An answer as the page should have it: with what is still waiting on top. Pages of the
  // whole collection are left alone, since their sizes are counted; the reader of all of
  // them calls overAll.
  const show = (url, data) => {
    if (!pending().length || data == null) return data;
    const [path, query = ''] = url.split('?');
    if (path === '/api/collection' && Array.isArray(data)) return /(^|&)limit=/.test(query) ? data : overCopies(data, after().done, query);
    if (/^\/api\/decks\/\d+$/.test(path)) { const { rowOf, likeCard, done } = after(); return overDeck(data, pending(), id => rowOf(id) || done.get(id), likeCard); }
    if (path === '/api/set-completion') return overSet(data, pending(), after().rowOf);
    if (path === '/api/lists/default' && Array.isArray(data.card_ids)) {
      const ids = new Set(data.card_ids);
      for (const one of pending()) {
        if (one.do === 'want') one.cards.forEach(id => ids.add(id));
        if (one.do === 'unwant') ids.delete(one.card);
      }
      return { ...data, card_ids: [...ids] };
    }
    return data;
  };
  const overAll = (url, rows) => (pending().length ? overCopies(rows, after().done, url.split('?')[1] || '') : rows);

  const KEPT = /^\/api\/(collection|decks|lists|locations|tags)(?=[/?]|$)/;
  // Every answer a page reads goes through here (utils/request.js fetchJson).
  const remember = (url, data, res) => {
    if (!mine()) return data;
    // Counted over, never kept: offline it is the service worker that has it.
    if (url.startsWith('/api/set-completion?')) return show(url, data);
    if (!KEPT.test(url)) return data;
    if (/^\/api\/collection\?/.test(url) && Array.isArray(data)) {
      // A page or a container read whole: what was in it and is no more has gone.
      const whole = /[?&](compartment|location)_id=(\d+)/.exec(url);
      if (whole) {
        const here = new Set(data.map(row => row.entry_id));
        for (const [id, row] of copies) if (String(row[`${whole[1]}_id`]) === whole[2] && !here.has(id)) copies.delete(id);
      }
      for (const row of data) if (row.entry_id > 0) copies.set(row.entry_id, copies.has(row.entry_id) ? { ...copies.get(row.entry_id), ...row } : row);
    }
    if (/^\/api\/decks\/\d+$/.test(url)) for (const card of data?.cards || []) deckCards.set(card.id, { ...card, card_id: card.id });
    forget(url);
    answers.set(url, { data, total: res?.headers?.get('X-Total-Count') });
    answerRows += rowsIn(data);
    while (answers.size > 1 && (answers.size > ANSWERS_KEPT || answerRows > ANSWER_ROWS)) forget(answers.keys().next().value);
    return show(url, data);
  };

  const named = (row) => {
    if (row.location_id == null || row.location_name) return row;
    const place = (answers.get('/api/locations')?.data || []).find?.(one => one.id === row.location_id);
    return place ? { ...row, location_name: place.name, location_type: place.type } : row;
  };
  // An answer from what this page has read, for a request that got none. Null when it
  // cannot tell.
  const recall = (method, url, body) => {
    if (!mine()) return null;
    const { rowNow } = after();
    if (method === 'POST' && url === '/api/collection/lookup') {
      const ids = (parse(body)?.entry_ids || []).map(Number);
      const rows = ids.map(rowNow).filter(Boolean).map(named);
      return rows.length || ids.every(id => after().done.has(id)) ? { data: rows } : null;
    }
    if (method !== 'GET') return null;
    const one = /^\/api\/collection\/(-?\d+)$/.exec(url);
    if (one) {
      const row = rowNow(Number(one[1]));
      if (row) return { data: named(row) };
      return after().done.has(Number(one[1])) || isWaitingId(one[1]) ? { status: 404, data: { error: "That card isn't in your collection anymore", code: 'entry_not_found' } } : null;
    }
    if (answers.has(url)) return answers.get(url);
    // One page of a container that was read whole.
    const page = /^\/api\/collection\?compartment_id=(\d+)/.exec(url);
    const rows = page && [...copies.values()].filter(row => String(row.compartment_id) === page[1]);
    return rows?.length ? { data: rows } : null;
  };
  const recalled = (method, url, body) => {
    const got = recall(method, url, body);
    if (!got) return null;
    const res = json(got.status || 200, got.data);
    if (got.total) res.headers.set('X-Total-Count', got.total);
    return res;
  };

  // The answer to a read about one copy a change is waiting for: the server's would be
  // from before it. Null for every other.
  const early = (method, url) => {
    const one = String(method || 'GET').toUpperCase() === 'GET' && /^\/api\/collection\/(-?\d+)$/.exec(url);
    if (!one || !mine() || !(isWaitingId(one[1]) || (pending().length && after().done.has(Number(one[1]))))) return null;
    return recalled('GET', url);
  };

  // ---------------------------------------------------------------- keeping a change

  // The same button pressed again is one line on the list, not one for each time.
  const merged = (last, change) => {
    if (!last || last.refused || last.tried || last.back || last.key === sending || last.do !== change.do) return null;
    if (change.do === 'more') {
      const had = new Set([...last.ids, ...last.makes]);
      if (change.ids[0] !== last.ids[0] || !change.ids.every(id => had.has(id)) || !last.makes.every(id => change.ids.includes(id))) return null;
      return { ...last, makes: [...last.makes, ...change.makes] };
    }
    if (change.do === 'deck' && change.deck === last.deck && change.card === last.card && change.board === last.board) return { ...last, quantity: change.quantity };
    return null;
  };

  // Copies not sent yet that go again: they come off the changes that were to make or
  // touch them. A change with nothing left to do goes too.
  const without = (list, gone) => list.flatMap(one => {
    if (one.tried || one.key === sending) return [one];
    const next = { ...one };
    if (one.makes) {
      next.makes = one.makes.filter(id => !gone.has(id));
      if (!next.makes.length) return [];
      if (one.do === 'add') next.body = { ...one.body, quantity: next.makes.length };
    }
    if (one.ids) {
      next.ids = one.ids.filter(id => !gone.has(id));
      if (!next.ids.length) return [];
    }
    return [next];
  });

  function keep(change, key, tried) {
    const state = read();
    const { rowNow, likeCard } = after();
    let list = state.items;
    let kept = change;
    let answer = answerFor(change, BATCH + key);
    if (change.do === 'bulk' && change.action === 'delete') {
      // Copies the server may have heard of by now go like any other.
      const being = list.filter(one => one.tried || one.key === sending).flatMap(one => one.makes || []);
      const never = new Set(change.ids.filter(id => isWaitingId(id) && !being.includes(id) && !(id in state.ids)));
      if (never.size) {
        list = without(list, never);
        kept = { ...change, ids: change.ids.filter(id => !never.has(id)) };
        // Only copies nobody else has heard of: there is nothing to undo or to send.
        if (!kept.ids.length) { delete answer.trash_batch; kept = null; }
      }
    }
    if (kept) {
      const last = tried ? null : merged(list.at(-1), kept);
      if (last) {
        list = [...list.slice(0, -1), last];
      } else {
        const about = idsOfChange(kept).slice(0, ROWS_KEPT).map(rowNow).filter(Boolean);
        const card = kept.card || kept.item?.card_id || kept.body?.card_id || kept.cards?.[0];
        const like = !about.length && card ? likeCard(card) : null;
        const at = now();
        list = [...list, { ...kept, key, at, stamp: new Date(at).toISOString().slice(0, 19).replace('T', ' '), ...(tried ? { tried: true } : {}), rows: (like ? [like] : about).map(slim) }];
      }
    }
    if (!write({ ...state, items: list })) return null;
    return json(200, answer);
  }

  function takeBack(key) {
    const state = read();
    const one = state.items.find(item => item.key === key);
    if (!one || one.key === sending) return false;
    // Nobody knows whether one that was tried arrived: the server is asked about it.
    const asks = one.tried && !one.refused;
    const rest = state.items.flatMap(item => (item.key !== key ? [item] : asks ? [{ ...item, back: true }] : []));
    return write({ ...state, items: one.makes ? without(rest, new Set(one.makes)) : rest });
  }

  // ---------------------------------------------------------------- the interceptor's side

  const direct = async (url, options, key) => send(url, { ...options, headers: { ...options.headers, ...toCollection(owner()), [SENT_HEADER]: key } });

  // A write, answered: kept here, or sent as it is under a key of its own. Null when it is
  // none that can wait; the interceptor then does what it always did.
  async function handle(method, url, options = {}) {
    if (!mine()) return null;
    const undo = /^(\/api\/collection\/(?:trash|history)\/)waiting(?::|%3A)([^/]+)(\/.*)$/i.exec(url);
    if (undo) {
      const [, start, key, end] = undo;
      if (sending === key && running) await running;
      if (takeBack(key)) return json(200, { restored: 1, taken_back: true });
      const batch = read().batches[key];
      if (!batch) return json(404, { error: "It's too late to undo this", code: 'too_late' });
      return offline() ? null : send(`${start}${encodeURIComponent(batch)}${end}`, options);
    }
    const body = parse(options.body);
    const change = readChange(method, url, body, newId);
    if (!change) {
      if (method === 'POST' && url === '/api/collection/lookup' && (offline() || namesWaitingCopy(url, body))) return recalled(method, url, options.body);
      return namesWaitingCopy(url, body) ? json(409, { error: "This card hasn't synced yet. Try again in a minute.", code: 'not_sent_yet' }) : null;
    }
    const key = newKey();
    // Behind the others, so that they reach the server in the order they were made.
    if (offline() || toSend().length || namesWaitingCopy(url, body)) {
      const res = keep(change, key, false);
      if (res && !offline()) flush();
      return res;
    }
    try {
      const res = await direct(url, options, key);
      // A proxy's page, not Bindarr's answer (which says why): as good as no answer.
      if (!GATEWAY.has(res.status) || await res.clone().json().then(body => !!body?.error, () => false)) return res;
      unreachable();
      return keep(change, key, true) || res;
    } catch (err) {
      if (isAbortError(err)) throw err;
      // It may have arrived all the same: the key sorts that out.
      unreachable();
      const res = keep(change, key, true);
      if (!res) throw err;
      return res;
    }
  }

  // ---------------------------------------------------------------- sending

  // The change with the ids the server gave to copies that had none, or null when one of
  // them was never made.
  const ready = (one) => {
    if (!one.ids) return one;
    const ids = one.ids.map(real);
    if (one.do === 'more') { const known = ids.filter(id => !isWaitingId(id)); return known.length ? { ...one, ids: known } : null; }
    return ids.some(isWaitingId) ? null : { ...one, ids };
  };
  const cut = (map) => Object.fromEntries(Object.entries(map).slice(-SENT_KEPT));

  // Whether all of it was made; null when that could not be written down.
  function landed(one, asked, data) {
    const state = read();
    const missed = missedBy(asked, data);
    const made = madeBy(asked, data);
    const ids = { ...state.ids };
    (one.makes || []).forEach((id, i) => { if (made[i]) ids[id] = made[i]; });
    const batch = data?.trash_batch || data?.history_batch || data?.batch_id || data?.added_batch;
    // Taken back in another tab while this one was sending it: it stays on the list,
    // and is undone next.
    const back = state.items.some(item => item.key === one.key && item.back);
    const kept = write({
      items: back ? state.items
        : missed
          ? state.items.map(item => (item.key === one.key ? { ...item, refused: { code: 'partly', missed, of: asked.count || asked.ids.length } } : item))
          : state.items.filter(item => item.key !== one.key),
      ids: cut(ids),
      batches: batch ? cut({ ...state.batches, [one.key]: batch }) : state.batches,
    });
    return kept ? !missed : null;
  }

  // One taken back that may have been made. Whether it is settled.
  async function settleBack(one, asked) {
    const [method, url, body] = requestFor(asked);
    const res = await send(url, { method, headers: { ...toCollection(owner()), [SENT_HEADER]: one.key, [BACK_HEADER]: '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await res.json().catch(() => ({}));
    if (LATER.has(res.status) || NOT_NOW.has(data.code)) return false;
    let gone = res.ok && !data.made;
    if (res.ok && data.made) {
      const { trash_batch: trash, history_batch: a, batch_id: b } = data.answer || {};
      const made = madeBy(asked, data.answer);
      const undo = trash ? [['POST', `/api/collection/trash/${encodeURIComponent(trash)}/restore`]]
        : made.length ? made.map(id => ['DELETE', `/api/collection/${id}?trash=0`])
          : a || b ? [['POST', `/api/collection/history/${encodeURIComponent(a || b)}/undo`]] : [];
      gone = undo.length > 0;
      for (const [how, where] of undo) {
        const did = await send(where, { method: how });
        if (LATER.has(did.status)) return false;
        if (!did.ok && did.status !== 404) gone = false;
      }
    }
    const state = read();
    return write({ ...state, items: gone
      ? state.items.filter(item => item.key !== one.key)
      : state.items.map(item => (item.key === one.key ? { ...item, back: undefined, refused: { code: data.code === 'change_unsure' ? 'change_unsure' : 'already' } } : item)) });
  }

  async function run(again) {
    const out = { sent: 0, refused: 0, waiting: 0, settled: 0 };
    if (again) {
      const state = read();
      write({ ...state, items: state.items.map(({ refused, ...one }) => (refused && !DONE_WITH.has(refused.code) ? one : { ...one, ...(refused ? { refused } : {}) })) });
    }
    const who = owner();
    try {
      for (;;) {
        const one = toSend()[0];
        if (!one || owner() !== who) break;
        const asked = ready(one);
        if (!asked) {
          if (!put(one.key, { refused: { code: 'not_made' } })) break;
          out.refused++;
          continue;
        }
        sending = one.key;
        if (one.back) {
          try {
            if (!await settleBack(one, asked)) break;
          } catch { unreachable(); break; }
          out.settled++;
          continue;
        }
        // Said before it goes: from here on it may have arrived.
        if (!put(one.key, { tried: true })) break;
        const [method, url, body] = requestFor(asked);
        let res;
        try {
          res = await send(url, { method, headers: { ...toCollection(owner()), [SENT_HEADER]: one.key, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        } catch {
          unreachable();
          break;
        }
        const data = await res.json().catch(() => ({}));
        if (owner() !== who) break;
        if (res.ok) {
          const how = landed(one, asked, data);
          if (how === null) break;
          if (how) out.sent++; else out.refused++;
        } else if (res.status === 404 && one.do === 'more' && asked.ids.length > 1) {
          // That copy is gone; another of the stack is as good to go by.
          if (!put(one.key, { ids: asked.ids.slice(1) })) break;
        } else if (LATER.has(res.status) || NOT_NOW.has(data.code)) {
          break;
        } else if (read().items.some(item => item.key === one.key && item.back)) {
          // Not made, and taken back meanwhile: nothing is left of it.
          const state = read();
          if (!write({ ...state, items: state.items.filter(item => item.key !== one.key) })) break;
        } else {
          // Not made, for certain: it can be taken back here.
          if (!put(one.key, { tried: undefined, refused: { code: data.code, error: data.error, params: data.params } })) break;
          out.refused++;
        }
      }
    } finally {
      sending = null;
      out.waiting = pending().length;
      emit();
    }
    if (out.sent || out.refused || out.settled) flushed.forEach(fn => fn(out));
    return out;
  }

  // Sends what is waiting, one at a time, and stops where the server cannot be reached.
  // `again`: what it refused is tried once more too.
  function flush({ again = false } = {}) {
    if (running) return running;
    if (!read().items.length || (!again && !toSend().length)) return Promise.resolve({ sent: 0, refused: 0, waiting: 0, settled: 0 });
    running = Promise.resolve(lock(() => run(again))).finally(() => { running = null; });
    return running;
  }

  return {
    handle, flush, remember, overAll, takeBack,
    recalled, early,
    items,
    // How many are to go to the server, one taken back among them.
    left: () => toSend().length,
    sendingKey: () => sending,
    getVersion: () => version,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onFlushed(fn) { flushed.add(fn); return () => flushed.delete(fn); },
    // Everything read so far is of a collection that was replaced (a backup put back).
    forgetAll: () => { whose = null; emit(); },
    // The account is gone, and what it had waiting with it.
    dropAll: () => {
      const who = owner();
      try { if (who) storage.removeItem(PREFIX + who); } catch (err) { console.error('Could not drop the waiting changes:', err); }
      whose = null;
      emit();
    },
    // Another tab changed the list.
    changed: emit,
  };
}

// ------------------------------------------------------------------ this page's own

let rawFetch = null;
let server = () => '';
let alone = () => false;   // device mode, whose account 1 is not the server's
let isOff = () => false;
let onUnreachable = () => {};
let on = false;

// App.jsx, with the fetch below its interceptor. Until then, and in device mode, nothing
// is kept and every answer passes as it is.
export function startWaiting({ send, server: address, noServer = () => false, offline, unreachable }) {
  server = address;
  alone = noServer;
  rawFetch = send;
  isOff = offline;
  onUnreachable = unreachable;
  on = true;
}

// The server cannot be reached. Never in device mode, where the phone answers for itself.
export const serverAway = () => isOff() && !alone();

const locks = () => globalThis.navigator?.locks;

export const waiting = createWaiting({
  storage: { getItem: (k) => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v), removeItem: (k) => localStorage.removeItem(k) },
  owner: () => {
    // The user kept is another tab's by now, and not whose cards this page shows.
    if (!on || alone() || !localStorage.getItem('bindarr_token') || isSuperseded()) return null;
    const user = loadStoredUser();
    if (!user?.id) return null;
    // What one changes in somebody else's collection waits apart from what its owner does.
    return `${server()}|${user.id}${user.collection_of ? `|${user.actor_id}` : ''}`;
  },
  offline: () => isOff(),
  unreachable: () => onUnreachable(),
  send: (url, options) => rawFetch(url, options),
  // One tab at a time.
  lock: (work) => (locks() ? locks().request('bindarr-waiting', work) : work()),
});

// Another tab's change to the list. Its messages come only to the tabs that did not make it.
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('storage', (e) => { if (e.key?.startsWith(PREFIX)) waiting.changed(); });
}
