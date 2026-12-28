// Who else can open my collection, and whose I can open.
//
//   GET    /api/members              { members: [{ id, username, since }], helping: [{ id, username }] }
//   GET    /api/members/choices      { users: [{ id, username }] }: who there is to pick from
//   POST   /api/members              { ids, username }: let in those picked, and one typed as a whole name.
//                                    All of them or, when one can't be found, nobody
//   DELETE /api/members/:id          take them out again
//   DELETE /api/members/helping/:id  leave that user's collection
//   PUT    /api/members/prefs        { ui_prefs }: how the app looks to them, as PUT /auth/settings
//   POST   /api/members/switch       { owner_id }: a new session in that collection, or in one's own (null)
//
// Everything here is about the person who logged in (req.actor), whichever collection
// they are in. What they can do there: members/access.js.
const express = require('express');
const db = require('../db');
const { memberLimiter } = require('../middleware/auth');
const { helpingWith, switchSession } = require('../members/session');
const { mergeUiPrefs, parseUiPrefs, readUiPrefs } = require('../utils/uiPrefs');
const { route, Refusal } = require('../utils/route');

const router = express.Router();

router.use((req, res, next) => {
  if (!req.user.via_api_key) return next();
  return res.status(403).json({ error: "API keys can't be used for this. Log in instead.", code: 'api_key_refused' });
});

const idOf = (value) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new Refusal(400, "Couldn't find that user", 'user_not_found');
  return id;
};

const membersOf = (userId) => db.all(
  `SELECT u.id, u.username, m.created_at AS since FROM collection_members m JOIN users u ON u.id = m.member_id
    WHERE m.owner_id = ? ORDER BY u.username COLLATE NOCASE`, [userId]
);

// A single sign-on name can be an email address, which is not for the other users to read:
// who has one is let in by typing it, and is not offered.
const OFFERED = `u.id != ? AND instr(u.username, '@') = 0`;

// The most that can be picked at once.
const MOST = 100;

async function pickedUsers(actorId, asked) {
  if (asked === undefined) return [];
  if (!Array.isArray(asked) || asked.length > MOST || !asked.every(id => typeof id === 'number')) throw new Refusal(400, "Couldn't find that user", 'user_not_found');
  const ids = [...new Set(asked.map(idOf))];
  if (!ids.length) return [];
  const found = await db.all(`SELECT u.id FROM users u WHERE ${OFFERED} AND u.id IN (${ids.map(() => '?').join(',')})`, [actorId, ...ids]);
  if (found.length !== ids.length) throw new Refusal(404, 'No user has that name', 'user_not_found');
  return ids;
}

async function typedUser(actorId, typed) {
  const name = typeof typed === 'string' ? typed.trim() : '';
  if (!name || name.length > 200) throw new Refusal(400, 'Enter a username', 'username_required');
  // As typed, or else in any case: phones start a word with a capital.
  const found = await db.all(`SELECT id, username FROM users WHERE username = ? COLLATE NOCASE`, [name]);
  const user = found.find(one => one.username === name) || (found.length === 1 ? found[0] : null);
  if (!user) throw new Refusal(404, 'No user has that name', 'user_not_found');
  if (user.id === actorId) throw new Refusal(400, "That's you", 'member_self');
  return user.id;
}

const answerFor = async (userId) => ({ members: await membersOf(userId), helping: await helpingWith(userId) });

router.get('/', route("Couldn't load who can open your collection", async (req, res) => {
  res.json(await answerFor(req.actor.id));
}));

router.get('/choices', route("Couldn't load the users", async (req, res) => {
  const users = await db.all(
    `SELECT u.id, u.username FROM users u WHERE ${OFFERED}
        AND NOT EXISTS (SELECT 1 FROM collection_members m WHERE m.owner_id = ? AND m.member_id = u.id)
      ORDER BY u.username COLLATE NOCASE`, [req.actor.id, req.actor.id]
  );
  res.json({ users });
}));

router.post('/', memberLimiter, route("Couldn't add that user", async (req, res) => {
  const { ids, username } = req.body;
  const letIn = await pickedUsers(req.actor.id, ids);
  if (username !== undefined || !letIn.length) letIn.push(await typedUser(req.actor.id, username));
  await db.withTransaction(async () => {
    for (const id of letIn) await db.run(`INSERT OR IGNORE INTO collection_members (owner_id, member_id) VALUES (?, ?)`, [req.actor.id, id]);
  });
  res.status(201).json(await answerFor(req.actor.id));
}));

// Their sessions here stay, and say so at their next request (members/session.js enter).
router.delete('/:id', route("Couldn't remove that user", async (req, res) => {
  await db.run(`DELETE FROM collection_members WHERE owner_id = ? AND member_id = ?`, [req.actor.id, idOf(req.params.id)]);
  res.json(await answerFor(req.actor.id));
}));

router.delete('/helping/:id', route("Couldn't leave the collection", async (req, res) => {
  await db.run(`DELETE FROM collection_members WHERE owner_id = ? AND member_id = ?`, [idOf(req.params.id), req.actor.id]);
  res.json(await answerFor(req.actor.id));
}));

router.put('/prefs', route("Couldn't save the settings", async (req, res) => {
  const { error, value } = parseUiPrefs(req.body.ui_prefs);
  if (error) throw new Refusal(400, error, 'invalid_ui_prefs');
  const merged = await db.withTransaction(async () => {
    const row = await db.get(`SELECT ui_prefs FROM users WHERE id = ?`, [req.actor.id]);
    const next = mergeUiPrefs(row.ui_prefs, value);
    await db.run(`UPDATE users SET ui_prefs = ? WHERE id = ?`, [next, req.actor.id]);
    return next;
  });
  res.json({ user: { ui_prefs: readUiPrefs(merged) } });
}));

router.post('/switch', route("Couldn't open the collection", async (req, res) => {
  const { owner_id: asked = null } = req.body;
  const ownerId = asked === null || asked === req.actor.id ? null : idOf(asked);
  const token = await switchSession(req.sessionTokenHash, req.actor.id, ownerId);
  if (!token) throw new Refusal(403, "You can't open this collection anymore", 'collection_gone');
  res.set('Cache-Control', 'no-store');
  // The app asks GET /auth/me with it for the rest.
  res.json({ token, owner_id: ownerId });
}));

module.exports = router;
