// Deleting an account and everything in it: by an admin (routes/admin.js) or by its owner
// (routes/account.js). For good; nothing of it goes to the trash.
//
// What stays: a card it made up that somebody else has too, with nobody named as its maker; a trade with another member, in that member's history, with the name it had
// then (SET NULL on the account), and whatever a backup made before holds.
'use strict';

const db = require('../db');
const backgroundWork = require('./backgroundWork');
const cardArt = require('../cardArt');
const customApi = require('../customApi');
const library = require('../finder/library');
const { referencingTables, deleteUnreferenced } = require('./cardReferences');
const binderArtStore = require('./binderArtStore');
const { closePendingTradesFor } = require('./transferAssets');
const { mode } = require('../friends/address');
const { seal } = require('../friends/envelope');
const { parting } = require('../friends/messages');
const { profileOf, sharing } = require('../friends/profile');
const { sweep } = require('../friends/pictures');
const { post } = require('../friends/transport');

// The goodbyes to friends on other servers, which take this account's posts off them. Made
// while its keys are still here. One whose server cannot be reached now is not told: there
// is nobody left to tell them later, and their copy goes when it is 90 days old.
async function goodbyes(userId) {
  const profile = mode() === 'on' && await profileOf(userId);
  if (!profile) return [];
  const links = await db.all(
    `SELECT * FROM friend_links WHERE user_id = ? AND local_user_id IS NULL AND address IS NOT NULL AND status IN ('friends', 'leaving')`, [userId]
  );
  return links.map(link => ({ address: link.address, message: seal(profile, link, parting(profile, link)) }));
}

// `check`, inside the transaction, may refuse by throwing.
async function deleteAccount(userId, check = async () => {}) {
  const id = Number(userId);
  const tables = (await referencingTables()).filter(t => t !== 'collection_events');   // as routes/customCards.js
  let madeUp = [];
  const farewell = await db.withTransaction(async () => {
    await check();
    const letters = await goodbyes(id);
    // Nothing may stay pending against an account that no longer exists: open offers are
    // cancelled and records awaiting confirmation rejected first.
    await closePendingTradesFor(id);
    // To its friends here it would stay behind as a friend who never answers.
    await db.run(`DELETE FROM friend_links WHERE local_user_id = ?`, [id]);
    for (const table of ['sessions', 'collection', 'locations']) await db.run(`DELETE FROM ${table} WHERE user_id = ?`, [id]);
    await db.run(`DELETE FROM users WHERE id = ?`, [id]);
    const cards = await db.all(`SELECT c.card_id, k.set_id FROM custom_cards c LEFT JOIN card_cache k ON k.id = c.card_id WHERE c.created_by = ?`, [id]);
    madeUp = (await deleteUnreferenced(cards.map(c => c.card_id), tables)).removed;
    for (const set of new Set(cards.map(c => c.set_id).filter(Boolean))) await customApi.syncSet(set);
    await db.run(`UPDATE custom_cards SET created_by = NULL WHERE created_by = ?`, [id]);
    await sweep();   // its picture, unless a friend elsewhere has the same one
    return letters;
  });
  sharing.delete(id);
  if (madeUp.length) library.forget('custom');
  for (const card of madeUp) cardArt.remove(card);
  // Their binder artwork rows cascade with the user; the files do not.
  binderArtStore.removeUser(id);
  if (farewell.length) {
    backgroundWork.start('friends goodbye', () => Promise.allSettled(farewell.map(({ address, message }) => post(address, message))))
      .catch(() => {});
  }
}

module.exports = { deleteAccount };
