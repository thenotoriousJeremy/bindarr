// Showing friends a container: a post its owner makes by hand, about one binder or box as
// it is laid out right now, with a few words if they like.
//
// The post holds the cards and the place each has, so it reads as the binder it is for a
// friend whose Bindarr cannot call this one, and after this phone is closed. It is a
// picture of a moment and is not kept up to date. While it is there, friends may also open
// the container as it is (friends/shelf.js), which shows the rest of one with more cards
// than a post holds. Posting the same container again replaces the post.
//
// Asking first above an amount does not apply: whoever presses the button has said so.
'use strict';

const db = require('../db');
const { boxContent, cleanNote, fitting, shelfCard } = require('./cards');
const composer = require('./composer');
const { deliver } = require('./delivery');
const { randomId } = require('./keys');
const { Refused, agreedOn, decent } = require('./people');
const { nextSeq } = require('./profile');
const { boxOf, copiesIn, gamesWhere } = require('./shelf');
const { copyValue } = require('../utils/priceHelpers');

async function share(userId, locationId, note) {
  decent(note);
  const id = await db.withTransaction(async () => {
    const profile = await agreedOn(userId);
    const box = await boxOf(userId, locationId);
    if (!box) throw new Refused("Couldn't find that binder or box", 404, 'container_not_found');
    // Only the games that are shared, as with every post.
    const games = gamesWhere(profile, false);
    const rows = await copiesIn(userId, locationId, games);
    const cards = rows.map(row => ({ card: shelfCard(row, { place: true }), value: copyValue(row) })).filter(({ card }) => card);
    if (!cards.length) {
      if (games.params.length && (await copiesIn(userId, locationId)).length) {
        throw new Refused("None of these cards are from a game you share with friends.", 400, 'friend_box_unshared');
      }
      throw new Refused("It's empty. Add some cards first.", 400, 'friend_box_empty');
    }

    for (const { id: earlier } of await db.all(
      `SELECT id FROM friend_posts WHERE user_id = ? AND box = ? AND box IS NOT NULL AND state = 'live'`, [userId, locationId]
    )) await composer.takeBack(profile, earlier, { forGood: true });

    // The pages from the first on, as many as fit, and of those the best card first, which
    // is what the feed shows.
    const value = new Map(cards.map(({ card, value: worth }) => [card, worth]));
    const fits = fitting(cards.map(({ card }) => card)).sort((a, b) => value.get(b) - value.get(a));
    const copies = rows.reduce((n, row) => n + row.quantity, 0);
    const made = boxContent(box, cleanNote(note), fits, copies, cards.length);
    const at = Date.now();
    const { lastID } = await db.run(
      `INSERT INTO friend_posts (user_id, post_id, state, seq, at, box, head, cards) VALUES (?, ?, 'live', ?, ?, ?, ?, ?)`,
      [userId, randomId(), await nextSeq(userId), at, locationId, JSON.stringify(made.head), JSON.stringify(made.cards)]
    );
    await deliver(userId, lastID, at, made.cards);
    return lastID;
  });
  composer.tell(userId);
  return { id };
}

module.exports = { share };
