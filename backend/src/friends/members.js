// The members of this server find each other without anybody turning anything on: Friends
// is on for every account of a server with more than one, unless its owner turned it off,
// or an admin turned this off for everybody (app_settings.friends_members).
//
// It is turned on the way its owner would (friends/profile.js): nothing from before is
// posted, and nobody is anybody's friend until one of them adds the other. The account is
// marked `by_server` until its owner has made a choice of their own, any choice. Until
// then the page says that it is on and what that means, and the admin's switch takes it
// along. A phone has one account, so none of this happens there.
'use strict';

const db = require('../db');
const { mode } = require('./address');
const { cleanName } = require('./cards');
const { turnOn, turnOff } = require('./profile');

const membersMeet = async () => {
  const row = await db.get(`SELECT friends_members AS on_here FROM app_settings WHERE id = 1`);
  return !row || !!row.on_here;
};

// What an account is called until its owner says otherwise. A single sign-on name can be an
// email address, which is not for the other members to read.
const nameOf = (username) => cleanName(String(username).split('@')[0]) || '?';

// Bring every account in line with the admin's switch: at startup, for a new account, and
// when the switch is changed.
async function meet() {
  if (mode() === 'off') return;
  if (await membersMeet()) {
    if ((await db.get(`SELECT COUNT(*) AS n FROM users`)).n < 2) return;
    const waiting = await db.all(
      `SELECT u.id, u.username, p.name FROM users u LEFT JOIN friend_profiles p ON p.user_id = u.id
        WHERE p.user_id IS NULL OR (p.by_server = 1 AND p.enabled = 0)`
    );
    for (const { id, username, name } of waiting) await turnOn(id, name || nameOf(username), { byServer: true });
    return;
  }
  // Somebody who has a friend, or gave out a code, is using it.
  const unused = await db.all(
    `SELECT user_id AS id FROM friend_profiles p WHERE by_server = 1 AND enabled = 1
        AND NOT EXISTS (SELECT 1 FROM friend_links l WHERE l.user_id = p.user_id)
        AND NOT EXISTS (SELECT 1 FROM friend_invites i WHERE i.user_id = p.user_id)`
  );
  for (const { id } of unused) await turnOff(id);
}

// For whoever only sets it off: an account is made, or the server started, all the same.
const meetQuietly = () => meet().catch(error => console.error('Friends could not be turned on for the members:', error));

module.exports = { nameOf, membersMeet, meet, meetQuietly };
