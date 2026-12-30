// A session in somebody else's collection.
//
// The session says whose collection it is in (session_collections), so no request has to
// and none can forget to. Going to another one ends the session and starts a new one.
//
// While in it, req.user is the collection's owner as far as the card code can tell, with
// nothing of the owner's account on it, and req.actor is the person who logged in.
'use strict';

const crypto = require('crypto');
const db = require('../db');
const { hashSessionToken } = require('../utils/authHelpers');
const { mayReach, isWayOut } = require('./access');

const OWNER_COLUMNS = 'id, username, value_by_condition, condition_factors, default_price_paid';

// Whose collection a session is in: null for one's own, or { ownerId, owner }, where
// `owner` is null once the person is no longer in it.
async function collectionOf(tokenHash, userId) {
  const row = await db.get(
    `SELECT s.owner_id, m.member_id FROM session_collections s
       LEFT JOIN collection_members m ON m.owner_id = s.owner_id AND m.member_id = ?
      WHERE s.token_hash = ?`, [userId, tokenHash]
  );
  if (!row) return null;
  const owner = row.member_id == null ? null : await db.get(`SELECT ${OWNER_COLUMNS} FROM users WHERE id = ?`, [row.owner_id]);
  return { ownerId: row.owner_id, owner: owner || null };
}

// What the card code sees. Every field is named here: one that is added to req.user
// later is not passed on until somebody decides whose it should be.
const userIn = (owner, person) => ({
  id: owner.id,
  // The owner decides what the cards are worth.
  value_by_condition: owner.value_by_condition,
  condition_factors: owner.condition_factors ?? null,
  default_price_paid: owner.default_price_paid,
  // The person's own: their name, how the app looks to them, the keys they pay for.
  username: person.username,
  nav_tabs: person.nav_tabs,
  ui_prefs: person.ui_prefs,
  tcg_api_key: person.tcg_api_key,
  psa_api_token: person.psa_api_token,
  graded_price_api_key: person.graded_price_api_key,
  pokeinvest_api_key: person.pokeinvest_api_key,
  graded_price_provider: person.graded_price_provider,
  // Never an admin here, whoever either of them is.
  role: 'member',
  share_token: null,
  share_enabled: 0,
  share_locations: 0,
  api_key: '',
  oidc_sub: null,
  via_api_key: false,
});

// A change that waited for a connection says whose cards it was made to (the app's
// utils/waiting.js). It is not made to anybody else's. Null when it is meant for `ownerId`.
function meantFor(req, ownerId) {
  const meant = req.headers['x-bindarr-collection'];
  if (!meant || Number(meant) === Number(ownerId)) return null;
  return { status: 409, body: { error: 'This change belongs to another collection', code: 'other_collection' } };
}

// The gate's part (middleware/auth.js), with req.user as the person. Answers a refusal
// { status, body }, or null to go on.
async function enter(req) {
  const shared = await collectionOf(req.sessionTokenHash, req.user.id);
  if (!shared) return meantFor(req, req.user.id);
  const url = req.baseUrl + req.url;
  if (!shared.owner) {
    // Out of it, but they can still get back to their own cards.
    if (await isWayOut(req.method, url)) return null;
    return { status: 403, body: { error: "You can't open this collection anymore", code: 'collection_gone' } };
  }
  const elsewhere = meantFor(req, shared.owner.id);
  if (elsewhere) return elsewhere;
  if (!(await mayReach(req.method, url))) {
    return { status: 403, body: { error: "Only the collection's owner can do this", code: 'owner_only' } };
  }
  req.sharedWith = { id: shared.owner.id, username: shared.owner.username };
  req.user = userIn(shared.owner, req.actor);
  return null;
}

// End `tokenHash` and start a session in `ownerId`'s collection, or in the person's own
// (null). It lasts as long as the old one would have. Answers its token, or null when
// they are not in that collection.
async function switchSession(tokenHash, userId, ownerId) {
  return db.withTransaction(async () => {
    const old = await db.get(`SELECT expires_at FROM sessions WHERE token = ? AND user_id = ?`, [tokenHash, userId]);
    if (!old) return null;
    if (ownerId !== null && !(await db.get(`SELECT 1 FROM collection_members WHERE owner_id = ? AND member_id = ?`, [ownerId, userId]))) return null;
    const token = crypto.randomBytes(32).toString('hex');
    const hash = hashSessionToken(token);
    await db.run(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`, [hash, userId, old.expires_at]);
    if (ownerId !== null) await db.run(`INSERT INTO session_collections (token_hash, owner_id) VALUES (?, ?)`, [hash, ownerId]);
    await db.run(`DELETE FROM sessions WHERE token = ?`, [tokenHash]);
    return token;
  });
}

// The collections of others this person helps with.
const helpingWith = (userId) => db.all(
  `SELECT u.id, u.username FROM collection_members m JOIN users u ON u.id = m.owner_id
    WHERE m.member_id = ? ORDER BY u.username COLLATE NOCASE`, [userId]
);

module.exports = { enter, switchSession, helpingWith };
