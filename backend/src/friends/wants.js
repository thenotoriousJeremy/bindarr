// Which cards of a friend's post are on the reader's wishlist.
//
// Worked out here, on the reader's own server, when a post arrives: no friend is ever
// sent a wishlist, or told that something matched. The answer is stored with the post
// (friend_inbox.wants), so a feed page reads it instead of comparing lists, and is
// worked out again only when the wishlist has changed since (refreshWants).
//
// A card matches when it is the same printing, or any printing of a card wanted in
// any printing. The same printing usually means the same id. Pokémon is the
// exception: its ids are the provider's own, and two servers can use two providers,
// so there it is also the same name and number in the same set.
'use strict';

const db = require('../db');
const { numberKey, normName, unpadId } = require('../utils/setCatalogueMatch');

const MAX_SHOWN = 12;
const CHUNK = 100;

// A number that changes with any item added to or taken off the account's wishlists.
// Reads the wishlist's own index and no card data, so it can be asked on every visit.
async function versionOf(userId) {
  const row = await db.get(
    `SELECT COUNT(*) AS n, COALESCE(MAX(i.id), 0) AS newest, COALESCE(SUM(i.id * (1 + i.any_printing)), 0) AS mix
       FROM card_lists l JOIN card_list_items i ON i.list_id = l.id
      WHERE l.user_id = ? AND l.kind = 'wishlist'`,
    [userId]
  );
  return `${row.n}:${row.newest}:${row.mix}`;
}

const sameName = (game, name) => `${game}|${normName(name)}`;

// A function from a post's cards to the ones wanted, or null when nothing is.
async function matcherFor(userId) {
  const wanted = await db.all(
    `SELECT i.card_id, i.any_printing, cc.game, cc.name, cc.set_id, cc.set_name, cc.number
       FROM card_lists l JOIN card_list_items i ON i.list_id = l.id JOIN card_cache cc ON cc.id = i.card_id
      WHERE l.user_id = ? AND l.kind = 'wishlist'`,
    [userId]
  );
  if (!wanted.length) return null;

  const ids = new Set();
  const names = new Set();
  const pokemon = new Map();   // name and number -> the sets it is wanted from
  for (const w of wanted) {
    ids.add(w.card_id);
    if (w.any_printing && normName(w.name)) names.add(sameName(w.game, w.name));
    if (w.game === 'pokemon' && normName(w.name) && numberKey(w.number)) {
      const key = `${normName(w.name)}|${numberKey(w.number)}`;
      pokemon.set(key, [...(pokemon.get(key) || []), { name: normName(w.set_name), id: unpadId(w.set_id) }]);
    }
  }
  const wants = (card) => {
    if (ids.has(card.id)) return true;
    if (!card.game || !normName(card.name)) return false;
    if (names.has(sameName(card.game, card.name))) return true;
    if (card.game !== 'pokemon') return false;
    const set = { name: normName(card.set), id: unpadId(card.set_id) };
    return (pokemon.get(`${normName(card.name)}|${numberKey(card.number)}`) || [])
      .some(w => (set.name && set.name === w.name) || (set.id && set.id === w.id));
  };
  return (cards) => cards.filter(wants);
}

// What goes in friend_inbox.wants: the matching cards themselves, so the feed can
// show them without opening the post's full list.
const stored = (match, cards) => {
  const found = match ? match(cards) : [];
  return found.length ? JSON.stringify(found.slice(0, MAX_SHOWN)) : null;
};

// Bring the stored matches up to date with the wishlist, if it has changed since they
// were worked out. Called when the feed is opened. True when it had to.
async function refreshWants(userId) {
  const version = await versionOf(userId);
  const profile = await db.get(`SELECT wants_version FROM friend_profiles WHERE user_id = ?`, [userId]);
  if (!profile || profile.wants_version === version) return false;
  await db.withTransaction(async () => {
    const match = await matcherFor(userId);
    if (match) {
      const ids = (await db.all(
        `SELECT post FROM friend_inbox WHERE user_id = ? AND hidden IN (0, 2) AND link_id IS NOT NULL`, [userId]
      )).map(row => row.post);
      for (let i = 0; i < ids.length; i += CHUNK) {
        const part = ids.slice(i, i + CHUNK);
        const posts = await db.all(
          `SELECT i.post, i.wants, p.cards FROM friend_posts p JOIN friend_inbox i ON i.post = p.id AND i.user_id = ?
            WHERE p.id IN (${part.map(() => '?').join(',')})`,
          [userId, ...part]
        );
        for (const post of posts) {
          const wants = stored(match, JSON.parse(post.cards || '[]'));
          if (wants !== post.wants) await db.run(`UPDATE friend_inbox SET wants = ? WHERE post = ? AND user_id = ?`, [wants, post.post, userId]);
        }
      }
    } else {
      await db.run(`UPDATE friend_inbox SET wants = NULL WHERE user_id = ? AND wants IS NOT NULL`, [userId]);
    }
    await db.run(`UPDATE friend_profiles SET wants_version = ? WHERE user_id = ?`, [version, userId]);
  });
  return true;
}

module.exports = { MAX_SHOWN, versionOf, matcherFor, stored, refreshWants };
