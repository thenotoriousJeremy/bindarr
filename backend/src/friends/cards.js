// What a post says about a card, and the only things it ever says. Also what a friend who
// may look at a collection is shown of one (friends/shelf.js), and what a trade names
// (friends/trades.js): the same, with the copy's condition and whether it is for trade.
//
// A post is built field by field from the list below, never by copying a row or a
// history event and taking things out: a column added to `collection` next year is
// then private until somebody adds it here. What a copy cost, its notes, its cert number
// and what it is worth are not on the list. Where it is kept is only said of a container
// its owner shows (cleanBox).
//
// The same list is what a friend's post is read through. Whatever arrives came from
// software somebody else runs, so each field is checked and clamped, unknown ones are
// dropped, and a picture is only taken from the hosts card art comes from. It is
// stored with the post and shown from there: it never reaches card_cache, which
// every account here reads.
'use strict';

const { IMAGE_HOSTS } = require('../utils/imageHosts');
const { isGame } = require('../utils/games');
const { masked } = require('./words');
const { CONDITIONS, PRINTINGS } = require('../../../shared/copyAttributes.mjs');

const DAY = 24 * 60 * 60 * 1000;
const KEEP_MS = 90 * DAY;     // how long a post stays, here and on friends' servers
const HEAD_CARDS = 6;         // the best few, shown in the feed
const MAX_CARDS = 250;        // different cards in one post
// And their size. A message has to hold at least one whole post, and so does one left
// with a mutual friend, so this is what every limit in friends/mail.js counts on. An
// ordinary post of 250 cards is about three quarters of it.
const MAX_BYTES = 100 * 1024;
const MAX_NAME = 40;
const KINDS = ['added', 'opened', 'received'];
const SHARED = 'shared';      // a container, posted by hand (friends/share.js)
const MAX_NOTE = 500;
const MAX_PAGES = 150;        // of a container
const BOX_TYPES = ['Binder', 'Toploader Binder', 'Box', 'Toploader Box', 'Graded Slab Box', 'Display Shelf / Stand', 'Deck Box', 'Tin / Case', 'Other'];
const POST_ID = /^[A-Za-z0-9_-]{10,40}$/;

// One line of plain text: no control characters, nothing that reverses or hides the
// text around it, no runs of space. '' when nothing is left.
// eslint-disable-next-line no-control-regex
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
function cleanText(raw, max) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const text = String(raw).slice(0, max * 4).normalize('NFC').replace(UNPRINTABLE, ' ').replace(/\s+/g, ' ').trim();
  // By code point, so a name is never cut through the middle of an emoji.
  return [...text].slice(0, max).join('').trim();
}
// The same, with the words nobody should have to read starred out (friends/words.js).
const cleanTyped = (raw, max) => masked(cleanText(raw, max));
const cleanName = (raw) => cleanTyped(raw, MAX_NAME);

// A number, and the id of a post, in somebody else's JSON. An object is neither, and may not
// even be asked: turning {"toString": 1} into a number or a text is an error.
const numberIn = (raw) => (typeof raw === 'object' ? NaN : Number(raw));
const isPostId = (raw) => typeof raw === 'string' && POST_ID.test(raw);

const HOSTS = new Set(IMAGE_HOSTS);
function cleanImage(raw) {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    return HOSTS.has(url.origin) && !url.username ? url.href : null;
  } catch {
    return null;
  }
}

// Only what is set, and nothing that is the usual case: most cards are one normal
// English copy, and leaving that out is a third of the size of a big post.
function card({ id, game, name, printed, set, setId, number, rarity, image, printing, language, grade, qty }) {
  const known = typeof game === 'string' && isGame(game);
  // A card somebody made up says whatever they typed; so may one of no game we know.
  const said = known && game !== 'custom' ? cleanText : cleanTyped;
  const out = { id: cleanText(id, 120), name: said(name, 160) };
  if (!out.id || !out.name) return null;
  if (known) out.game = game;
  const printedName = said(printed, 160);
  if (printedName && printedName !== out.name) out.printed = printedName;
  const text = { set: said(set, 120), set_id: cleanText(setId, 60), number: said(number, 24), rarity: said(rarity, 60) };
  for (const [key, value] of Object.entries(text)) if (value) out[key] = value;
  const picture = cleanImage(image);
  if (picture) out.image = picture;
  if (PRINTINGS.includes(printing) && printing !== 'Normal') out.printing = printing;
  const spoken = cleanText(language, 40);
  if (spoken && spoken !== 'English') out.language = spoken;
  const slab = cleanText(grade, 24);
  if (slab) out.grade = slab;
  const copies = Math.trunc(numberIn(qty));
  if (copies > 1) out.qty = Math.min(copies, 9999);
  return out;
}

// From a copy joined with its card_cache row (friends/composer.js).
const cardOfCopy = (row) => card({
  id: row.card_id, game: row.game, name: row.name, printed: row.printed_name, set: row.set_name, setId: row.set_id,
  number: row.number, rarity: row.rarity, image: row.image_url, printing: row.printing, language: row.language,
  grade: row.grader && row.grader !== 'Raw' ? `${row.grader} ${row.grade ?? ''}` : '',
  qty: row.quantity,
});

const cardOfFriend = (raw) => (raw && typeof raw === 'object'
  ? card({ ...raw, setId: raw.set_id })
  : null);

// A card with what tells its owner's copies of it apart, for somebody who may ask for one.
// Always said, Near Mint too: a card without it is one whose condition nobody mentioned.
// `place`: and where in the container it is, by page and position (storage's own numbers).
function shelved(made, { condition, trade, page, position }, place) {
  if (!made) return null;
  return {
    ...made,
    ...(CONDITIONS.includes(condition) ? { condition } : {}),
    ...(trade ? { trade: true } : {}),
    ...(place ? { p: count(page, 0, 1e6), pos: Math.min(Math.max(numberIn(position) || 0, 0), 1e9) } : {}),
  };
}
const shelfCard = (row, { place = false } = {}) => shelved(cardOfCopy(row), { ...row, trade: row.is_trade }, place);
const shelfCardOfFriend = (raw, { place = false } = {}) => (raw && typeof raw === 'object'
  ? shelved(cardOfFriend(raw), { condition: raw.condition, trade: raw.trade === true, page: raw.p, position: raw.pos }, place)
  : null);

// A container: its name, what kind it is and how its pages are laid out. `id` is its
// owner's number for it, to ask for it by; it says nothing here. null when it is none.
function cleanBox(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanTyped(raw.name, 80);
  if (!name) return null;
  const pages = (Array.isArray(raw.pages) ? raw.pages.slice(0, MAX_PAGES) : []).filter(page => page && typeof page === 'object').map((page) => {
    const label = cleanTyped(page.label, 30);
    return { i: count(page.i, 0, 1e6), capacity: count(page.capacity, 1, 5000), ...(label ? { label } : {}) };
  });
  const id = count(raw.id, 0, Number.MAX_SAFE_INTEGER);
  const columns = count(raw.columns, 0, 12);
  return {
    ...(id ? { id } : {}), name, type: BOX_TYPES.includes(raw.type) ? raw.type : 'Other',
    ...(columns ? { columns } : {}), ...(raw.stacking === true ? { stacking: true } : {}), pages,
  };
}
const qtyOf = (c) => c.qty || 1;
// Copies that read the same are one card of a post, with a count.
const keyOf = (c) => [c.id, c.printing || '', c.language || '', c.grade || ''].join('|');
const cleanNote = (raw) => cleanTyped(raw, MAX_NOTE);

const utf8 = new TextEncoder();
const bytesOf = (value) => utf8.encode(JSON.stringify(value)).length;
// As many of these cards, from the first on, as fit in so many bytes.
function within(list, bytes) {
  if (bytesOf(list) <= bytes) return list;
  let size = 2;
  const end = list.findIndex((c) => { size += bytesOf(c) + 1; return size > bytes; });
  return list.slice(0, end);
}
const fitting = (cards) => within(cards.slice(0, MAX_CARDS), MAX_BYTES);

// { head, cards } for a list of cards already in the order to show them in.
function content(kind, cards, count = cards.reduce((n, c) => n + qtyOf(c), 0), distinct = cards.length) {
  return {
    head: { kind: KINDS.includes(kind) ? kind : 'added', count, distinct, cards: cards.slice(0, HEAD_CARDS) },
    cards: fitting(cards),
  };
}

// { head, cards } for a container. Its `cards` are one for each place in it, so `distinct`
// is how many places it has, and the best few come first as in any post.
const boxContent = (box, note, cards, copies, places) => ({
  head: { kind: SHARED, count: copies, distinct: places, cards: cards.slice(0, HEAD_CARDS), box, ...(note ? { note } : {}) },
  cards,
});

const count = (raw, least, most) => {
  const n = Math.trunc(numberIn(raw));
  return Number.isFinite(n) ? Math.min(Math.max(n, least), most) : least;
};

// A friend's post as it is stored, or null when it is not one, or is older than
// posts are kept. A date in the future is read as now: it would otherwise sit on top
// of the feed for as long as its sender liked.
function postOfFriend(item, now = Date.now()) {
  if (!item || !isPostId(item.id)) return null;
  const at = Math.min(Math.trunc(numberIn(item.at)), now);
  if (!Number.isFinite(at) || at < now - KEEP_MS) return null;
  const box = item.kind === SHARED ? cleanBox(item.box) : null;
  if (item.kind === SHARED && !box) return null;
  const read = box ? (raw) => shelfCardOfFriend(raw, { place: true }) : cardOfFriend;
  const cards = (Array.isArray(item.cards) ? item.cards.slice(0, MAX_CARDS) : []).map(read).filter(Boolean);
  if (!cards.length) return null;
  const copies = count(item.count, cards.reduce((n, c) => n + qtyOf(c), 0), 99999);
  const distinct = count(item.distinct, cards.length, 99999);
  return { postId: item.id, at, ...(box ? boxContent(box, cleanNote(item.note), fitting(cards), copies, distinct) : content(item.kind, cards, copies, distinct)) };
}

module.exports = {
  KEEP_MS, HEAD_CARDS, MAX_CARDS, MAX_NAME, MAX_NOTE, SHARED,
  cleanText, cleanName, cleanNote, cleanImage, cleanBox, count, numberIn, isPostId, cardOfCopy, cardOfFriend, shelfCard, shelfCardOfFriend,
  qtyOf, keyOf, within, fitting, content, boxContent, postOfFriend,
};
