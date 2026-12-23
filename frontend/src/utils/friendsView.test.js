import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  timeText, thumb, showable, cardName, cardDetails, sentenceOf, wantsText, freshFeed, olderFeed, changePost, dropPost, codeInHash, keepCode, takeCode, codeFrom, contactOf,
  groupPosts, boxCopies, cardKey, nextLook, shelfUrl, tradeLine,
} from './friendsView.js';
import { translate } from './translate.js';

const en = JSON.parse(readFileSync(new URL('../locales/en.json', import.meta.url), 'utf8'));
const t = (key, vars) => translate(en, en, 'en', key, vars);

test('what is asked of a friend, and how often', () => {
  assert.equal(shelfUrl(3, { view: 'cards', of: 'trade', q: 'a&b', game: '', from: 0 }), '/api/friends/people/3/shelf?view=cards&of=trade&q=a%26b');
  assert.equal(shelfUrl(null, { view: 'shelves' }), '/api/friends/shelf?view=shelves');
  assert.equal(nextLook({ cards: [], next: null, waiting: false }, 0), null, 'it is here');
  assert.equal(nextLook({ waiting: true }, 0), 1500);
  assert.equal(nextLook({ waiting: true }, 99), 10000, 'for as long as somebody looks');
  assert.equal(nextLook({ waiting: true, problem: 'unreachable' }, 0), 30000);
  assert.equal(nextLook({ waiting: true, next: null }, 4), 5000);
  assert.equal(nextLook({ waiting: true, next: null }, 5), null, 'an answer from a little earlier will do');
  assert.equal(nextLook({ waiting: false, box: {}, missing: true }, 9), 10000);
});

test('one person\'s posts of a day are folded under the newest', () => {
  const at = (day, hour) => new Date(2026, 11, day, hour).getTime();
  const post = (id, friend, when, extra) => ({ id, friend, at: when, wants: [], kind: 'added', ...extra });
  const posts = [
    post(1, 5, at(20, 22)), post(2, 6, at(20, 21)), post(3, 5, at(20, 20)), post(4, 5, at(20, 19), { wants: [{}] }),
    post(5, 5, at(20, 18), { kind: 'shared' }), post(6, null, at(20, 17), { mine: true }), post(7, 5, at(20, 0)), post(8, 5, at(19, 23)),
    post(9, null, at(20, 1), { mine: true }),
  ];
  const drawn = (list) => groupPosts(list).map(({ post: { id }, more }) => [id, ...more.map(other => other.id)]);
  assert.deepEqual(drawn(posts), [[1, 3, 7], [2], [4], [5], [6, 9], [8]], 'never one with a Wishlist card, or a container');
  assert.deepEqual(drawn([posts[3], posts[0]]), [[4], [1]], 'nor is anything folded under those');
  assert.deepEqual(groupPosts([]), []);
});

test('a chosen card is one of it, and nothing about where it was', () => {
  const card = { id: 'a', name: 'A', qty: 3, trade: true, wanted: true, p: 1, pos: 1000, condition: 'Damaged' };
  assert.deepEqual(tradeLine(card), { id: 'a', name: 'A', qty: 1, has: 3, condition: 'Damaged' });
  assert.equal(cardKey(tradeLine(card)), cardKey(card));
  assert.notEqual(cardKey(card), cardKey({ ...card, condition: 'Near Mint' }));
  assert.deepEqual(boxCopies([{ id: 'b', name: 'B', p: 2, pos: 3000 }, card]).map(c => [c.card_id, c.compartment_id, c.quantity]), [['a', 1, 3], ['b', 2, 1]]);
});

test('how long ago a post was', () => {
  const now = Date.UTC(2026, 11, 22, 12);
  const ago = (ms) => timeText(now - ms, 'en', now);
  assert.equal(ago(10 * 1000), 'now');
  assert.equal(ago(-5 * 60 * 1000), 'now', 'a friend whose clock is ahead');
  assert.equal(ago(60 * 1000), '1 minute ago');
  assert.equal(ago(59.9 * 60 * 1000), '59 minutes ago');
  assert.equal(ago(23.9 * 3600 * 1000), '23 hours ago');
  assert.equal(ago(24 * 3600 * 1000), '1 day ago');
  assert.equal(ago(6.9 * 24 * 3600 * 1000), '6 days ago');
  assert.equal(ago(7 * 24 * 3600 * 1000), 'Dec 15, 2026');
  assert.equal(timeText(now - 2 * 3600 * 1000, 'de', now), 'vor 2 Stunden');
  assert.equal(timeText(now - 2 * 3600 * 1000, 'not a locale', now), '2 hours ago');
});

test('a tile loads the small picture where a card has one', () => {
  assert.equal(thumb('https://cards.scryfall.io/normal/front/6/8/a.jpg?17'), 'https://cards.scryfall.io/small/front/6/8/a.jpg?17');
  assert.equal(thumb('https://cards.lorcast.io/card/digital/normal/crd_1.avif?17'), 'https://cards.lorcast.io/card/digital/small/crd_1.avif?17');
  for (const url of ['https://images.pokemontcg.io/sv9/70.png', 'https://assets.tcgdex.net/en/sv/sv1/1/low.webp', 'https://elsewhere.example/normal/a.jpg', undefined]) {
    assert.equal(thumb(url), url);
  }
});

test('a card is named and told apart from its other copies', () => {
  assert.equal(cardName({ name: 'Pikachu', printed: 'ピカチュウ', language: 'Japanese', game: 'pokemon' }), 'ピカチュウ');
  assert.equal(cardDetails(t, { set: 'Fossil', number: '20', printing: '1st Edition', language: 'German', grade: 'PSA 9', game: 'pokemon' }),
    'Fossil · #20 · 1st Edition · German · PSA 9');
  assert.equal(cardDetails(t, { game: 'mtg', printing: 'Holofoil' }), 'Foil');
  assert.equal(cardDetails(t, {}), '');
  assert.equal(cardDetails(t, { number: '1', condition: 'Lightly Played' }), '#1 · LP');
  assert.equal(cardDetails(t, { number: '1', condition: 'Near Mint', grade: 'PSA 9' }), '#1 · PSA 9');
  assert.deepEqual(showable([{ id: 'a' }, { id: 'b', game: 'mtg' }, { id: 'c', game: 'chess' }]).map(card => card.id), ['a', 'b']);
});

test('every sentence a post can start with is in en.json', () => {
  for (const kind of ['added', 'opened', 'received', 'something new']) {
    for (const mine of [true, false]) {
      const one = sentenceOf({ kind, mine, distinct: 1, cards: [{ id: 'a', name: 'A' }] });
      assert.ok(en[one.key], one.key);
      assert.equal(one.card.id, 'a');
      const many = sentenceOf({ kind, mine, distinct: 3, cards: [{ id: 'a', name: 'A' }] });
      assert.equal(many.card, null);
      for (const count of [1, 3]) assert.doesNotMatch(t(many.key, { count }), /^friends\./, many.key);
    }
  }
  assert.equal(sentenceOf({ kind: 'added', mine: false, distinct: 1, cards: [{ id: 'c', name: 'C', game: 'chess' }] }).card, null,
    'a card this app does not show is not named either');
});

test('the wanted cards of a post, named up to a point', () => {
  const cards = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i), name: `Card ${i + 1}` }));
  assert.equal(wantsText(t, cards(1), 'en'), 'Card 1');
  assert.equal(wantsText(t, cards(4), 'en'), 'Card 1, Card 2, Card 3, and Card 4');
  assert.equal(wantsText(t, cards(5), 'en'), 'Card 1, Card 2, Card 3, and 2 more');
  assert.equal(wantsText(t, cards(12), 'en'), 'Card 1, Card 2, Card 3, and more', 'the server stops counting at twelve');
  assert.equal(wantsText(t, [{ id: 'a', name: 'A' }, { id: 'a', name: 'A', printing: 'Holofoil' }], 'en'), 'A');
});

const page = (ids, next = null) => ({ posts: ids.map(id => ({ id })), next });
const ids = (feed) => feed.posts.map(post => post.id);

test('a fresh first page keeps the older ones below it', () => {
  const shown = { ...page([9, 8, 7, 6, 5, 4], 'after 4'), newest: 9 };
  const fresh = freshFeed(shown, { ...page([10, 9, 8], 'after 8'), newest: 10 });
  assert.deepEqual([ids(fresh), fresh.next, fresh.newest], [[10, 9, 8, 7, 6, 5, 4], 'after 4', 10]);
  assert.deepEqual(ids(freshFeed(shown, page([9, 7, 6], 'after 6'))), [9, 7, 6, 5, 4], 'one that was deleted is gone');
  const far = freshFeed(shown, page([30, 29, 28], 'after 28'));
  assert.deepEqual([ids(far), far.next], [[30, 29, 28], 'after 28'], 'no hole is hidden between the two');
  assert.deepEqual(ids(freshFeed(shown, page([9, 8]))), [9, 8], 'nothing is left below the last page');
  assert.deepEqual(ids(freshFeed(null, page([2, 1], 'after 1'))), [2, 1]);
  const older = olderFeed(shown, page([3, 2]));
  assert.deepEqual([ids(older), older.next], [[9, 8, 7, 6, 5, 4, 3, 2], null]);
});

test('a post is changed or taken out where it is', () => {
  const feed = page([3, 2, 1]);
  assert.deepEqual(changePost(feed, 2, { reaction: 'fire' }).posts[1], { id: 2, reaction: 'fire' });
  assert.equal(changePost(feed, 2, {}).posts[0], feed.posts[0], 'the others are the same objects, so they are not drawn again');
  assert.deepEqual(ids(dropPost(feed, 2)), [3, 1]);
  assert.ok(!('reacted' in dropPost(feed, 2)));
  assert.equal(changePost(undefined, 2, {}), undefined);
  assert.equal(dropPost(undefined, 2), undefined);
});

test('new reactions stay over the feed while older posts are read, and go with their post', () => {
  const first = { ...page([9, 8], 'after 8'), reacted: [{ id: 9 }, { id: 3 }] };
  const reactedOf = (feed) => feed.reacted.map(post => post.id);
  assert.deepEqual(reactedOf(freshFeed(page([9, 8], 'after 8'), first)), [9, 3]);
  assert.deepEqual(reactedOf(olderFeed(first, page([7]))), [9, 3]);
  assert.deepEqual(reactedOf(dropPost(first, 9)), [3]);
  assert.deepEqual(reactedOf(dropPost(first, 3)), [9], 'also one that is not on the page');
  assert.deepEqual(freshFeed(first, { ...page([9, 8], 'after 8'), reacted: [] }).reacted, [], 'until the page is made again');
});

test('only a friend code is taken from a link', () => {
  assert.equal(codeInHash('#bindarr1.abc.d-e_f.1z..x.123456'), 'bindarr1.abc.d-e_f.1z..x.123456');
  for (const hash of ['', '#', null, '#section', '#bindarr1.<b>', '#bindarr1.a b', '#xbindarr1.abc']) assert.equal(codeInHash(hash), null, String(hash));
});

test('a code from a link is still there after signing in, once', () => {
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) };
  const code = 'bindarr1.abc.def.1z..x.123456';
  keepCode(`#${code}`, storage);
  assert.equal(takeCode('', storage), code, 'SSO comes back without the #');
  assert.equal(takeCode('', storage), null, 'read once');
  keepCode(`#${code}`, storage);
  assert.equal(takeCode('#bindarr1.newer', storage), 'bindarr1.newer', 'the one in the address goes first');
  assert.equal(takeCode('', storage), null, 'and the older one is gone with it');
  keepCode('#settings', storage);
  assert.equal(kept.size, 0, 'only a friend code is kept');
  kept.set('bindarr_friend_code', '<b>');
  assert.equal(takeCode('', storage), null, 'and only a friend code is handed back');
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  keepCode(`#${code}`, blocked);
  assert.equal(takeCode(`#${code}`, blocked), code, 'without storage the address still works');
});

test('whose code it is can be read before it is used', () => {
  const pack = (text) => Buffer.from(text, 'utf8').toString('base64url');
  const code = (name, address) => `bindarr1.${'k'.repeat(43)}.secret-_.t5abc1.${pack(name)}.${pack(address)}.abc-_1`;
  assert.deepEqual(codeFrom(code('Zoë 🃏', 'https://cards.example.com/bindarr')), { name: 'Zoë 🃏', host: 'cards.example.com' });
  assert.deepEqual(codeFrom(`Add me! https://x.example/friends#${code('Al', '')}. See you`), { name: 'Al', host: '' });
  assert.deepEqual(codeFrom(code('A\u202Eb\n', 'https://x.example:8443')), { name: 'Ab', host: 'x.example:8443' });
  for (const text of ['', null, 'hello', 'bindarr1.abc', code('Al', 'not an address')]) assert.equal(codeFrom(text), null, String(text));
});

test('how a friend is doing', () => {
  assert.equal(contactOf({ here: true }), 'here');
  assert.equal(contactOf({ address: 'https://x', last: 5, problem: null }), 'ok');
  assert.equal(contactOf({ address: 'https://x', last: 5, problem: 'unreachable' }), 'unreachable');
  assert.equal(contactOf({ address: 'https://x', last: 5, problem: 'elsewhere' }), 'ok', 'said once above the list instead');
  assert.equal(contactOf({ address: null, last: 5, problem: null }), 'callsHere');
  assert.equal(contactOf({ address: 'https://x', last: null, problem: null }), 'never');
  // Whatever the server finds wrong (backend/src/friends) can be said.
  for (const problem of ['unreachable', 'insecure', 'certificate', 'private', 'not_bindarr', 'unknown', 'failed']) {
    assert.ok(en[`friends.contact.${problem}`], problem);
  }
});
