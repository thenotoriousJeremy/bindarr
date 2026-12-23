// What the Friends page works out before it draws anything: how a post reads, how long ago
// it was, which picture to load, and how the pages of the feed fit together. Pure
// functions, so they run under node:test; the page is components/friends/.
import { getActiveLocale } from './translate.js';
import { gameInfo } from './games.js';
import { displayName, isEnglish, langName } from './languages.js';
import { conditionShort, printingLabel } from './cardOptions.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Formatters are slow to make and a feed asks for one per post.
const made = new Map();
function formatter(Kind, locale, options) {
  const key = `${Kind.name} ${locale} ${JSON.stringify(options)}`;
  if (!made.has(key)) {
    let one;
    try { one = new Kind(locale, options); } catch { one = new Kind('en', options); }
    made.set(key, one);
  }
  return made.get(key);
}

// "now", "5 minutes ago", "3 days ago", and the date once it is a week or more.
export function timeText(at, locale = getActiveLocale(), now = Date.now()) {
  const ago = now - at;
  if (ago < MINUTE) return formatter(Intl.RelativeTimeFormat, locale, { numeric: 'auto' }).format(0, 'second');
  const said = (unit, size) => formatter(Intl.RelativeTimeFormat, locale, { numeric: 'always' }).format(-Math.floor(ago / size), unit);
  if (ago < HOUR) return said('minute', MINUTE);
  if (ago < DAY) return said('hour', HOUR);
  if (ago < 7 * DAY) return said('day', DAY);
  return dateText(at, locale);
}

export const dateText = (at, locale = getActiveLocale()) => formatter(Intl.DateTimeFormat, locale, { dateStyle: 'medium' }).format(at);
export const clockText = (at, locale = getActiveLocale()) => formatter(Intl.DateTimeFormat, locale, { timeStyle: 'short' }).format(at);
export const momentText = (at, locale = getActiveLocale()) => (
  formatter(Intl.DateTimeFormat, locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at)
);

export const sizeText = (bytes, locale = getActiveLocale()) => (
  formatter(Intl.NumberFormat, locale, { style: 'unit', unit: 'kilobyte' }).format(Math.max(1, Math.round(bytes / 1024)))
);

// The small picture of a card, for a tile: 14 KB where a Magic card's usual one is 93, on a
// page that can hold a hundred. Magic and Lorcana come as the middle one of three sizes. The
// other providers' pictures are the small one already, or have no other.
const SIZED = /^(https:\/\/cards\.(?:scryfall\.io|lorcast\.io\/card\/digital))\/(?:normal|large)\//;
export const thumb = (url) => (url ? url.replace(SIZED, '$1/small/') : url);

// The cards of a post this app can show: a game this build leaves out (utils/games.js) is
// left out here too.
export const showable = (cards) => (cards || []).filter(card => !card.game || gameInfo(card.game));

export const cardName = (card) => displayName({ ...card, printed_name: card.printed });

// Set, number, finish, language, and grade or condition: what tells one copy of a card from
// another. A post says nothing about condition; what is up for a trade always does.
export const cardDetails = (t, card) => [
  card.set, card.number && `#${card.number}`, card.printing && printingLabel(t, card.printing, card.game),
  card.language && !isEnglish(card.language) && langName(card.language),
  card.grade || (card.condition && conditionShort(t, card.condition)),
].filter(Boolean).join(' · ');

// The sentence over a post: its translation key, and the card it names when it is about one
// card alone. Who it was is part of the key, because "you" and a name take different verbs
// in many languages. A container somebody showed is named rather than its cards.
export function sentenceOf({ kind, mine, distinct, cards }) {
  if (kind === 'shared') return { key: `friends.post.shared.${mine ? 'you' : 'friend'}`, card: null };
  if (kind === 'trade') return { key: 'friends.post.trade', card: null };   // only in a report
  const verb = ['opened', 'received'].includes(kind) ? kind : 'added';
  const card = (distinct === 1 && showable(cards)[0]) || null;
  return { key: `friends.post.${verb}.${mine ? 'you' : 'friend'}${card ? 'Card' : ''}`, card };
}

// "Charizard, Pikachu, and 4 more", for the cards of a post that are on the wishlist. The
// server names at most `WANTS_MAX`, so from there on it does not say how many.
const WANTS_MAX = 12;
export function wantsText(t, cards, locale = getActiveLocale()) {
  const names = [...new Set(showable(cards).map(cardName))];
  const [shown, rest] = names.length > 4 ? [names.slice(0, 3), names.length - 3] : [names, 0];
  if (cards.length >= WANTS_MAX) shown.push(t('friends.more'));
  else if (rest) shown.push(t('friends.moreCount', { count: rest }));
  return formatter(Intl.ListFormat, locale, { style: 'long', type: 'conjunction' }).format(shown);
}

// --- A friend's cards, and trades --------------------------------------------------

// What makes two cards the same thing to trade.
export const cardKey = (card) => [card.id, card.printing || '', card.language || '', card.grade || '', card.condition || ''].join('|');

// A card as a trade names it: one of it to begin with, of the `has` its owner has.
export function tradeLine(card) {
  const line = { ...card, qty: 1, has: card.qty || 1 };
  for (const key of ['trade', 'wanted', 'p', 'pos']) delete line[key];
  return line;
}

// Trades by who has to do something next: [group, trades], the latest first in each.
export function tradeGroups(trades) {
  const groups = { you: [], them: [], over: [] };
  for (const trade of trades) {
    const over = ['declined', 'cancelled'].includes(trade.state) || trade.done;
    groups[over ? 'over' : trade.state === 'open' && trade.mine ? 'them' : 'you'].push(trade);
  }
  return Object.entries(groups);
}

// Where to ask for something on a friend's shelf, or on one's own without a friend. What is
// not set is left out, so the same question is always the same address.
export function shelfUrl(friend, ask) {
  const asked = Object.entries(ask).filter(([, value]) => value !== '' && value !== null && value !== undefined && value !== 0);
  return `/api/friends/${friend ? `people/${friend}/` : ''}shelf?${new URLSearchParams(asked)}`;
}

// How long to wait before asking again (milliseconds), after `n` times, or null when what is
// `shown` will do. With something to show from a little earlier, a few times are enough.
const LOOKS = [1.5, 1.5, 2, 3, 5];
export function nextLook(shown, n) {
  if (!shown.waiting && !shown.missing) return null;
  const something = shown.refused || shown.opens || shown.box || shown.next !== undefined;
  if (something && !shown.missing && n >= LOOKS.length) return null;
  return (shown.problem ? 30 : LOOKS[n] || 10) * 1000;
}

// A container's cards as CompartmentView draws them.
export const boxCopies = (cards) => cards.map((card, i) => ({
  entry_id: i + 1, card_id: card.id, compartment_id: card.p, position: card.pos, quantity: card.qty || 1,
  name: card.name, printed_name: card.printed, image_url: card.image, game: card.game, set_id: card.set_id, set_name: card.set, number: card.number,
  rarity: card.rarity, printing: card.printing || 'Normal', language: card.language || 'English', condition: card.condition,
})).sort((a, b) => a.position - b.position);

// --- The feed's pages ------------------------------------------------------------
// { posts, next } as GET /api/friends/feed answers, newest first.

// The first page, read again with older ones already on screen: those stay below it, unless
// so much is new that the two no longer meet.
export function freshFeed(shown, page) {
  const last = page.next && page.posts[page.posts.length - 1];
  const met = shown && last ? shown.posts.findIndex(post => post.id === last.id) : -1;
  return met < 0 ? page : { ...page, posts: [...page.posts, ...shown.posts.slice(met + 1)], next: shown.next };
}

// The feed as it is drawn: [{ post, more }], where `more` are the same person's other posts
// of that day, folded under the newest of them so that one busy evening is not the whole
// page. A post with a card from the reader's Wishlist and a container somebody shared are
// never folded away. A day is one of the reader's own.
export function groupPosts(posts) {
  const groups = new Map();
  const out = [];
  for (const post of posts) {
    const alone = post.wants?.length > 0 || post.kind === 'shared';
    const key = `${post.mine ? 'me' : post.friend} ${new Date(post.at).toDateString()}`;
    if (!alone && groups.has(key)) { groups.get(key).more.push(post); continue; }
    const group = { post, more: [] };
    if (!alone) groups.set(key, group);
    out.push(group);
  }
  return out;
}

export const olderFeed = (shown, page) => ({ ...shown, posts: [...shown.posts, ...page.posts], next: page.next });

export const changePost = (feed, id, change) => (
  feed && { ...feed, posts: feed.posts.map(post => (post.id === id ? { ...post, ...change } : post)) }
);
// Also from the new reactions over the feed (`reacted`, on its first page only).
export const dropPost = (feed, id) => {
  if (!feed) return feed;
  const without = (posts) => posts.filter(post => post.id !== id);
  return { ...feed, posts: without(feed.posts), ...(feed.reacted && { reacted: without(feed.reacted) }) };
};

// --- Friend codes ----------------------------------------------------------------

// The friend code in a link's "#", or null. Letters, digits, '-', '_' and '.' only
// (backend/src/friends/codes.js), so nothing else can come from a link.
export const codeInHash = (hash) => /^#(bindarr1\.[\w.-]{1,1000})$/.exec(String(hash || ''))?.[1] || null;

// Kept while its reader signs in: a sign-in that goes by another site (SSO) comes back to
// this one without what stood behind the #. This tab only, and read once.
const KEPT = 'bindarr_friend_code';
export function keepCode(hash, storage = globalThis.sessionStorage) {
  const code = codeInHash(hash);
  try { if (code) storage.setItem(KEPT, code); } catch { /* storage blocked */ }
}
export function takeCode(hash, storage = globalThis.sessionStorage) {
  let kept = null;
  try {
    kept = storage.getItem(KEPT);
    storage.removeItem(KEPT);
  } catch { /* storage blocked */ }
  return codeInHash(hash) || codeInHash(`#${kept}`);
}

// Whose code this is and where their Bindarr answers, to show before it is used: { name,
// host }, or null when there is no code in the text. Only for reading: the server checks the
// code, and what it stores is its own reading of it.
const CODE = /bindarr1\.[\w-]+\.[\w-]+\.[0-9a-z]+\.([\w-]*)\.([\w-]*)\.[\w-]{6}/;
const unpacked = (part) => {
  const bytes = Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
  return new TextDecoder().decode(bytes).replace(/\p{C}/gu, '').trim();
};
export function codeFrom(text) {
  const found = CODE.exec(String(text || ''));
  if (!found) return null;
  try {
    const address = unpacked(found[2]);
    return { name: unpacked(found[1]).slice(0, 40), host: address ? new URL(address).host : '' };
  } catch {
    return null;
  }
}

// --- How a friend is doing ---------------------------------------------------------

// What the list says under a friend's name, as a translation key: nothing is wrong
// ('ok', 'never' before the first contact), or what is. One who has no address can only
// call here, which is how a phone works and no problem.
export function contactOf({ here, address, problem, last }) {
  if (here) return 'here';
  if (problem && problem !== 'elsewhere' && address) return problem;
  if (!last) return 'never';
  return address ? 'ok' : 'callsHere';
}
