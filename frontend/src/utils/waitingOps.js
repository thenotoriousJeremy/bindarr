// The changes that can wait on this device until the server can be reached
// (utils/waiting.js keeps and sends them): how a request is read as one, the request it
// is sent as, the answer its view gets meanwhile, and what it does to the lists on screen.
// Pure, so node:test runs all of it.
//
// A change is one of:
//   { do: 'add',   body, makes }          copies of a card, as POST /collection takes them
//   { do: 'more',  ids, makes }           more like the first of `ids` that is still there
//   { do: 'bulk',  ids, action, value }   POST /collection/bulk: deleted, moved, put in a deck…
//   { do: 'edit',  ids, changes }         POST /collection/edit
//   { do: 'deck',  deck, card, board, quantity }   a deck's count of a card (0: taken out)
//   { do: 'want',  cards } / { do: 'unwant', card }   the Wishlist's hearts
//   { do: 'list',  list, item }           a card put on another list
//
// `makes` are the ids the new copies go by until the server gives them their own: below
// zero, so that none is ever a real one.
//
// Anything else is not one, on purpose: what depends on what the server knows (a price, a
// person, a container's order) or cannot be told from its request alone is refused.

import { adjustOwned } from './setCompletion.js';

const BULK = new Set(['delete', 'move', 'trade', 'untrade', 'condition', 'printing', 'language', 'add_to_deck']);
const PLAIN = ['condition', 'printing', 'language', 'purchase_price', 'is_trade', 'favorite', 'signed', 'altered', 'misprint', 'proxy', 'added_at', 'market_value', 'location_id'];
const GRADING = ['grader', 'grade', 'cert_number'];
const EDITS = new Set([...PLAIN, ...GRADING, 'notes', 'tags_add', 'tags_remove']);
const ADD_MAX = 50;

const numbers = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter(Number.isInteger))];
const only = (body, ...keys) => Object.keys(body).every(key => keys.includes(key));
const isCount = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;

export const isWaitingId = (id) => Number(id) < 0;

// The request as a change, or null. `newId` gives the next id below zero.
export function readChange(method, url, body, newId) {
  const [path, query = ''] = String(url).split('?');
  const how = String(method || 'GET').toUpperCase();
  const sent = body && typeof body === 'object' ? body : {};
  const made = (n) => Array.from({ length: n }, newId);

  if (path === '/api/collection' && how === 'POST') {
    const n = sent.quantity === undefined ? 1 : Number(sent.quantity);
    if (typeof sent.card_id !== 'string' || !isCount(n, ADD_MAX) || sent.sealed_unit_id || (sent.list_type && sent.list_type !== 'collection')) return null;
    return { do: 'add', body: { ...sent, quantity: n }, makes: made(n) };
  }
  if (path === '/api/collection/bulk' && how === 'POST') {
    const ids = numbers(sent.entry_ids);
    return ids.length && BULK.has(sent.action) ? { do: 'bulk', ids, action: sent.action, value: sent.value ?? null } : null;
  }
  if (path === '/api/collection/edit' && how === 'POST') {
    const ids = numbers(sent.entry_ids);
    const changes = sent.changes && typeof sent.changes === 'object' ? sent.changes : {};
    const keys = Object.keys(changes);
    if (!ids.length || !keys.length || !keys.every(key => EDITS.has(key))) return null;
    return { do: 'edit', ids, changes, ...(sent.count ? { count: Number(sent.count) } : {}) };
  }

  const copy = /^\/api\/collection\/(-?\d+)$/.exec(path);
  if (copy && how === 'DELETE') return { do: 'bulk', ids: [Number(copy[1])], action: 'delete', value: null, ...(query === 'trash=0' ? { forGood: true } : {}) };
  if (copy && how === 'PUT') {
    // A stack's count, and nothing else: more copies, or fewer.
    if (!only(sent, 'quantity', 'stack_entry_ids') || !Array.isArray(sent.stack_entry_ids)) return null;
    const first = Number(copy[1]);
    const ids = [first, ...numbers(sent.stack_entry_ids).filter(id => id !== first)];
    const by = Number(sent.quantity) - ids.length;
    if (!isCount(Number(sent.quantity), 9999) || by === 0) return null;
    if (by > 0) return by <= ADD_MAX ? { do: 'more', ids, makes: made(by) } : null;
    // Fewer: those added last, a copy not sent yet before any that is.
    const last = ids.slice(1).sort((a, b) => (isWaitingId(a) ? 0 : 1) - (isWaitingId(b) ? 0 : 1) || Math.abs(b) - Math.abs(a));
    return { do: 'bulk', ids: last.slice(0, -by), action: 'delete', value: null, stack: ids };
  }

  const deck = /^\/api\/decks\/(\d+)\/cards(?:\/([^/]+))?$/.exec(path);
  if (deck && !deck[2] && how === 'POST') {
    const quantity = Number(sent.quantity ?? 1);
    if (typeof sent.card_id !== 'string' || !isCount(quantity, 9999)) return null;
    return { do: 'deck', deck: Number(deck[1]), card: sent.card_id, board: sent.board === 'side' ? 'side' : 'main', quantity, ...(sent.allow_missing ? { allowMissing: true } : {}) };
  }
  if (deck && deck[2] && how === 'DELETE') {
    return { do: 'deck', deck: Number(deck[1]), card: decodeURIComponent(deck[2]), board: query === 'board=side' ? 'side' : 'main', quantity: 0 };
  }

  if (path === '/api/lists/default/items' && how === 'POST') {
    return Array.isArray(sent.card_ids) && sent.card_ids.length ? { do: 'want', cards: sent.card_ids } : null;
  }
  const heart = /^\/api\/lists\/default\/items\/([^/]+)$/.exec(path);
  if (heart && how === 'DELETE') return { do: 'unwant', card: decodeURIComponent(heart[1]) };
  const list = /^\/api\/lists\/(\d+)\/items$/.exec(path);
  if (list && how === 'POST' && typeof sent.card_id === 'string') return { do: 'list', list: Number(list[1]), item: sent };
  return null;
}

// Whether a request is about a copy the server has not heard of yet.
export function namesWaitingCopy(url, body) {
  if (/^\/api\/collection\/-\d+(?:[/?]|$)/.test(String(url))) return true;
  return ['entry_ids', 'stack_entry_ids'].some(key => Array.isArray(body?.[key]) && body[key].some(isWaitingId));
}

// The copies a change is about, before it.
export const idsOfChange = (change) => change.ids || [];

// [method, url, body] as it is sent, its ids the server's by now.
export function requestFor(change) {
  switch (change.do) {
    case 'add': return ['POST', '/api/collection', change.body];
    // By one copy alone: a count for the whole stack would make up for copies that
    // were deleted meanwhile.
    case 'more': return ['PUT', `/api/collection/${change.ids[0]}`, { quantity: 1 + change.makes.length, stack_entry_ids: [change.ids[0]] }];
    case 'bulk': return ['POST', '/api/collection/bulk', { entry_ids: change.ids, action: change.action, value: change.value }];
    case 'edit': return ['POST', '/api/collection/edit', { entry_ids: change.ids, changes: change.changes, ...(change.count ? { count: change.count } : {}) }];
    case 'deck': return change.quantity
      ? ['POST', `/api/decks/${change.deck}/cards`, { card_id: change.card, quantity: change.quantity, board: change.board, ...(change.allowMissing ? { allow_missing: true } : {}) }]
      : ['DELETE', `/api/decks/${change.deck}/cards/${encodeURIComponent(change.card)}${change.board === 'side' ? '?board=side' : ''}`];
    case 'want': return ['POST', '/api/lists/default/items', { card_ids: change.cards }];
    case 'unwant': return ['DELETE', `/api/lists/default/items/${encodeURIComponent(change.card)}`];
    case 'list': return ['POST', `/api/lists/${change.list}/items`, change.item];
    default: throw new Error(`Unknown change: ${change.do}`);
  }
}

// The ids the server gave the copies a change made, in the order of `makes`.
export function madeBy(change, data) {
  if (change.do === 'add') return data?.ids?.length ? data.ids : [data?.id].filter(Boolean);
  if (change.do === 'more') return (data?.stack_entry_ids || []).filter(id => id !== change.ids[0]);
  return [];
}

// How many of its copies a change that went through did not reach (gone meanwhile, no
// room, against a container's rules), or 0.
export function missedBy(change, data) {
  if (!data || !['bulk', 'edit'].includes(change.do) || change.action === 'delete') return 0;
  if (change.action === 'add_to_deck') return Number(data.rejected) || 0;
  const of = change.count || change.ids.length;
  if (change.do === 'bulk') return Math.max(0, of - (Number(data.affected) || 0));
  const skipped = Object.values(data.skipped || {}).reduce((n, v) => n + v, 0);
  return Math.min(of, Math.max(0, of - (data.matched ?? of)) + skipped + (data.unplaced || 0) + (data.rule_rejected || 0));
}

// What the view that asked is told: the server's answer, as far as it can be known.
// `batch` stands for the undo batch the server will make.
export function answerFor(change, batch) {
  switch (change.do) {
    case 'add': return { id: change.makes[0], ids: change.makes };
    case 'more': return { stack_entry_ids: [...change.ids, ...change.makes], unplaced_copies: 0 };
    case 'bulk': {
      const n = change.ids.length;
      if (change.action === 'delete') {
        const left = change.stack && change.stack.filter(id => !change.ids.includes(id));
        return { affected: n, trash_batch: batch, ...(left ? { stack_entry_ids: left } : {}) };
      }
      return { affected: n, ...(change.action === 'add_to_deck' ? { rejected: 0 } : { history_batch: batch }) };
    }
    case 'edit': return { affected: change.count || change.ids.length, matched: change.count || change.ids.length, skipped: {}, batch_id: batch, entry_ids: change.ids };
    case 'want': return { added: change.cards.length, already: 0, failed: [] };
    case 'unwant': return { removed: 1 };
    case 'list': return { card_id: change.item.card_id, quantity_wanted: change.item.quantity_wanted || 1 };
    default: return {};
  }
}

// ------------------------------------------------------------------ on the lists

const moved = (row, to) => (row.location_id === to ? row : { ...row, location_id: to, compartment_id: null, compartment_idx: null, compartment_label: undefined, position: 0 });

function edited(row, changes) {
  let next = { ...row };
  for (const key of PLAIN) {
    if (changes[key] === undefined || key === 'location_id') continue;
    next[key] = typeof changes[key] === 'boolean' ? Number(changes[key]) : changes[key];
  }
  if (changes.notes) {
    const old = String(row.notes || '').trimEnd();
    next.notes = changes.notes.mode === 'append' && old ? `${old}\n${changes.notes.text}` : changes.notes.text;
  }
  if (changes.grader !== undefined) {
    // A raw card has neither, as the server keeps it.
    const graded = changes.grader !== 'Raw';
    Object.assign(next, { grader: changes.grader, grade: graded ? changes.grade ?? null : null, cert_number: graded ? changes.cert_number || null : null });
  }
  if (changes.tags_add || changes.tags_remove) {
    next.tag_ids = [...new Set([...(row.tag_ids || []).filter(id => !(changes.tags_remove || []).includes(id)), ...(changes.tags_add || [])])];
  }
  if (changes.location_id !== undefined) next = moved(next, changes.location_id);
  return next;
}

const BY_ACTION = {
  move: (row, value) => moved(row, value == null ? null : Number(value)),
  trade: (row) => ({ ...row, is_trade: 1 }),
  untrade: (row) => ({ ...row, is_trade: 0 }),
  condition: (row, value) => ({ ...row, condition: value }),
  printing: (row, value) => ({ ...row, printing: value }),
  language: (row, value) => ({ ...row, language: value }),
};

// What each copy the changes touch is once they are done: a Map of id → row, or null for
// one that is gone. `rowOf(id)` finds a copy as it was, `likeCard(cardId)` any copy of a
// card, which is all a new one's name and picture can come from.
export function copiesAfter(changes, rowOf, likeCard = () => null) {
  const out = new Map();
  const at = (id) => (out.has(id) ? out.get(id) : rowOf(id));
  for (const change of changes) {
    if (change.do === 'more') {
      const like = change.ids.map(at).find(Boolean);
      if (like) for (const id of change.makes) out.set(id, { ...like, entry_id: id, quantity: 1, added_at: change.stamp ?? like.added_at, checked_out_qty: 0 });
    } else if (change.do === 'add') {
      const like = likeCard(change.body.card_id);
      const { location_id: to = null, ...said } = change.body;
      delete said.game;
      const plain = { condition: 'Near Mint', printing: 'Normal', language: 'English', is_trade: 0, favorite: 0, grader: 'Raw', grade: null, notes: '', signed: 0, altered: 0, misprint: 0, proxy: 0, tag_ids: [], market_value: null, sealed_unit_id: null };
      if (like) for (const id of change.makes) out.set(id, moved({ ...like, ...plain, ...said, entry_id: id, quantity: 1, added_at: change.stamp ?? like.added_at, checked_out_qty: 0, location_id: undefined }, to));
    } else if (change.do === 'bulk' && change.action === 'delete') {
      for (const id of change.ids) out.set(id, null);
    } else if (change.do === 'bulk' && BY_ACTION[change.action]) {
      for (const id of change.ids) { const row = at(id); if (row) out.set(id, BY_ACTION[change.action](row, change.value)); }
    } else if (change.do === 'edit') {
      // Which of the copies a count takes is the server's choice; the first here.
      for (const id of change.ids.slice(0, change.count || undefined)) { const row = at(id); if (row) out.set(id, edited(row, change.changes)); }
    }
  }
  return out;
}

// Whether a copy belongs in the answer to GET /collection?`query`.
export function belongs(row, query) {
  const on = new URLSearchParams(query);
  const has = (key) => on.has(key);
  if (has('location_id') && (on.get('location_id') === 'none' ? row.location_id != null : String(row.location_id) !== on.get('location_id'))) return false;
  if (has('compartment_id') && String(row.compartment_id) !== on.get('compartment_id')) return false;
  if (has('card_id') && row.card_id !== on.get('card_id')) return false;
  if (has('game') && (row.game || 'pokemon') !== on.get('game')) return false;
  if (has('is_trade') && !!row.is_trade !== ['true', '1'].includes(on.get('is_trade'))) return false;
  return !has('list_type') || (row.list_type || 'collection') === on.get('list_type');
}

// A list of copies with the changes on it. New ones first, as the newest are.
export function overCopies(rows, after, query = '') {
  if (!after.size) return rows;
  const here = new Set();
  const kept = [];
  for (const row of rows) {
    here.add(row.entry_id);
    const now = after.has(row.entry_id) ? after.get(row.entry_id) : row;
    if (now && (now === row || belongs(now, query))) kept.push(now === row ? row : { ...row, ...now });
  }
  const more = [...after.values()].filter(row => row && !here.has(row.entry_id) && belongs(row, query));
  return [...more.reverse(), ...kept];
}

// A set's cards with what is waiting counted (GET /set-completion), so that a card just
// added does not read as missing again, and with the hearts that wait. The totals above them stay the server's.
export function overSet(answer, changes, rowOf) {
  if (!Array.isArray(answer?.cards)) return answer;
  let cards = answer.cards;
  const count = (cardId, printing, by) => { if (cardId) cards = adjustOwned(cards, cardId, printing, by); };
  const heart = (ids, wishlisted) => { cards = cards.map(card => (ids.includes(card.id) ? { ...card, wishlisted } : card)); };
  for (const change of changes) {
    if (change.do === 'want') heart(change.cards, true);
    if (change.do === 'unwant') heart([change.card], false);
    if (change.do === 'add') count(change.body.card_id, change.body.printing, change.makes.length);
    if (change.do === 'more') { const row = change.ids.map(rowOf).find(Boolean); count(row?.card_id, row?.printing, change.makes.length); }
    if (change.do === 'bulk' && change.action === 'delete') {
      for (const row of change.ids.map(rowOf).filter(Boolean)) count(row.card_id, row.printing, -1);
    }
  }
  return cards === answer.cards ? answer : { ...answer, cards };
}

// A deck with the changes on it (GET /decks/:id). A card it did not have is known if
// the change was made from one of the user's own copies.
export function overDeck(deck, changes, rowOf, likeCard = () => null) {
  if (!Array.isArray(deck?.cards)) return deck;
  let cards = deck.cards;
  const set = (id, board, to, like) => {
    const at = cards.findIndex(card => card.id === id && (card.board || 'main') === board);
    if (at >= 0) {
      const quantity = to(cards[at].quantity);
      cards = quantity > 0 ? cards.map((card, i) => (i === at ? { ...card, quantity } : card)) : cards.filter((_, i) => i !== at);
    } else if (like && to(0) > 0) {
      cards = [...cards, { ...like, id, board, quantity: to(0) }];
    }
  };
  for (const change of changes) {
    if (change.do === 'deck' && change.deck === deck.id) set(change.card, change.board, () => change.quantity, likeCard(change.card));
    if (change.do === 'bulk' && change.action === 'add_to_deck' && Number(change.value) === deck.id) {
      for (const row of change.ids.map(rowOf).filter(Boolean)) set(row.card_id, 'main', n => n + 1, row);
    }
  }
  return cards === deck.cards ? deck : { ...deck, cards };
}
