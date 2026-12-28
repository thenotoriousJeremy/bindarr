// Being in somebody else's collection (backend/src/members).
//
// The user the app keeps then has `id` of the collection's owner, as every key by whose
// cards it is needs, `actor_id` of the person who logged in, and `collection_of`
// { id, username }. A page is in one collection from start to end: going to another one
// loads the app again, so nothing on it can be left from the last.
import { clearOfflineData } from './offline.js';
import { sendJson } from './request.js';
import { leaveSessionFor, startAgain } from './session.js';
import { loadStoredUser, saveStoredUser } from './storedUser.js';
import { waiting } from './waiting.js';

// Whose collection this is, when it is not one's own: { id, username } or null.
export const collectionOf = (user = loadStoredUser()) => user?.collection_of || null;

// The person, whichever collection they are in.
export const personId = (user) => user?.actor_id ?? user?.id;

// The pages that belong to the account and not to its cards.
const OWNERS = new Set(['trades', 'friends', 'notes', 'admin']);
export const isOwnersPage = (tab, user) => !!collectionOf(user) && OWNERS.has(tab);

// What the app knows of the user until GET /auth/me has answered.
function userIn(owner, user) {
  const { username, nav_tabs, ui_prefs, helping } = user;
  const me = personId(user);
  return { id: owner ? owner.id : me, actor_id: me, collection_of: owner, role: 'member', username, nav_tabs, ui_prefs, helping };
}

const NOTICE = 'bindarr_collection_gone';

// Go to `owner`'s collection, { id, username }, or back to one's own (null). Rejects when
// the server cannot be reached or says no, and then nothing has changed. `gone` when the
// collection was closed to them: the next page says so.
export async function goToCollection(owner, user, { gone = false } = {}) {
  // What still waits for a connection belongs here. Whatever cannot be sent now stays, and
  // goes when they are back.
  await waiting.flush().catch(() => {});
  const { data } = await sendJson('/api/members/switch', 'POST', { owner_id: owner ? owner.id : null });
  if (gone) sessionStorage.setItem(NOTICE, collectionOf(user)?.username || '');
  saveStoredUser(userIn(owner, user));
  leaveSessionFor(data.token);
  await clearOfflineData();
  startAgain();
}

// The name of the owner whose collection has just been closed to them, once.
export function takeGoneNotice() {
  const name = sessionStorage.getItem(NOTICE);
  if (name !== null) sessionStorage.removeItem(NOTICE);
  return name;
}
