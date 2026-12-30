// The account that is signed in, deleted by its owner. A phone on its own has none: there,
// deleting the app's data is Settings' "Remove all data".
const express = require('express');
const db = require('../db');
const { passwordLimiter } = require('../middleware/auth');
const { checkPassword } = require('../utils/authHelpers');
const { deleteAccount } = require('../utils/deleteAccount');
const { Refusal, route } = require('../utils/route');

const router = express.Router();

// Asked for again, since this cannot be undone and a session may be somebody else's by now:
// the password, or for an account that only has single sign-on, its username.
router.delete('/', passwordLimiter, route("Couldn't delete the account", async (req, res) => {
  if (req.user.via_api_key) throw new Refusal(403, "API keys can't delete an account", 'api_key_refused');
  const { password, username } = req.body || {};
  const user = await db.get(`SELECT id, username, role, password_hash FROM users WHERE id = ?`, [req.user.id]);
  const ssoOnly = user.password_hash.startsWith('oidc_locked:');
  const known = ssoOnly
    ? typeof username === 'string' && username.trim().toLowerCase() === user.username.toLowerCase()
    : typeof password === 'string' && await checkPassword(password, user.password_hash);
  if (!known) {
    res.locals.wrongPassword = true;   // what passwordLimiter counts
    // 400, never 401, which the app reads as a session that ended.
    if (ssoOnly) throw new Refusal(400, "That's not your username", 'wrong_username');
    throw new Refusal(400, "That's not your current password", 'wrong_password');
  }

  await deleteAccount(user.id, async () => {
    if (user.role !== 'admin') return;
    const { admins, others } = await db.get(
      `SELECT COALESCE(SUM(role = 'admin'), 0) AS admins, COUNT(*) AS others FROM users WHERE id <> ?`, [user.id]
    );
    // Or nobody could run the server any more. Alone on it, there is nobody to leave behind.
    if (others && !admins) throw new Refusal(409, "You're the only admin. Make someone else an admin first.", 'last_admin');
  });
  res.json({ message: 'Account deleted' });
  // The server is as new again when that was the last account.
  require('./auth').announceSetupCode();
}));

module.exports = router;
