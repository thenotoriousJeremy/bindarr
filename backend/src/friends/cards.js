// What a post says about a card, and the only things it ever says.
//
// A post is built field by field from the list below, never by copying a row or a
// history event and taking things out: a column added to `collection` next year is
// then private until somebody adds it here. What a copy cost, where it is kept, its
// notes, its cert number and what it is worth are not on the list.
//
// The same list is what a friend's post is read through. Whatever arrives came from
// software somebody else runs, so each field is checked and clamped, unknown ones are
// dropped, and a picture is only taken from the hosts card art comes from. It is
// stored with the post and shown from there: it never reaches card_cache, which
// every account here reads.
'use strict';

const { IMAGE_HOSTS } = require('../utils/imageHosts');
const { isGame } = require('../utils/games');
const { PRINTINGS } = require('../../../shared/copyAttributes.mjs');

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
const cleanName = (raw) => cleanText(raw, MAX_NAME);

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
  const out = { id: cleanText(id, 120), name: cleanText(name, 160) };
  if (!out.id || !out.name) return null;
  if (typeof game === 'string' && isGame(game)) out.game = game;
  const printedName = cleanText(printed, 160);
  if (printedName && printedName !== out.name) out.printed = printedName;
  const text = { set: cleanText(set, 120), set_id: cleanText(setId, 60), number: cleanText(number, 24), rarity: cleanText(rarity, 60) };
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

const qtyOf = (c) => c.qty || 1;
// Copies that read the same are one card of a post, with a count.
const keyOf = (c) => [c.id, c.printing || '', c.language || '', c.grade || ''].join('|');

const utf8 = new TextEncoder();
const bytesOf = (value) => utf8.encode(JSON.stringify(value)).length;
function fitting(cards) {
  const list = cards.slice(0, MAX_CARDS);
  if (bytesOf(list) <= MAX_BYTES) return list;
  let size = 2;
  const end = list.findIndex((c) => { size += bytesOf(c) + 1; return size > MAX_BYTES; });
  return list.slice(0, end);
}

// { head, cards } for a list of cards already in the order to show them in.
function content(kind, cards, count = cards.reduce((n, c) => n + qtyOf(c), 0), distinct = cards.length) {
  return {
    head: { kind: KINDS.includes(kind) ? kind : 'added', count, distinct, cards: cards.slice(0, HEAD_CARDS) },
    cards: fitting(cards),
  };
}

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
  const cards = (Array.isArray(item.cards) ? item.cards.slice(0, MAX_CARDS) : []).map(cardOfFriend).filter(Boolean);
  if (!cards.length) return null;
  const copies = cards.reduce((n, c) => n + qtyOf(c), 0);
  return {
    postId: item.id, at,
    ...content(item.kind, cards, count(item.count, copies, 99999), count(item.distinct, cards.length, 99999)),
  };
}

module.exports = {
  KEEP_MS, HEAD_CARDS, MAX_CARDS, MAX_NAME,
  cleanText, cleanName, cleanImage, numberIn, isPostId, cardOfCopy, cardOfFriend, qtyOf, keyOf, content, postOfFriend,
};
