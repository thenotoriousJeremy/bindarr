// How each friend was last reached, in memory: what the Friends page shows next to a
// name, and what decides how often to call (friends/sync.js). A restart forgets it, and
// the first call after one finds it out again, which is why none of it is worth a write
// to the database every few minutes.
//
//   okAt               when a call of ours last got through
//   inAt               when they last called here
//   triedAt            our last call that did not get through
//   lookedAt           when we last answered a question of theirs (friends/shelf.js)
//   problem            why it did not (friends/transport.js), or 'elsewhere': it did, and
//                      they follow a newer copy of this account (friends/messages.js)
'use strict';

const contacts = new Map();   // friend_links.id -> the above

function of(linkId) {
  let contact = contacts.get(linkId);
  if (!contact) contacts.set(linkId, contact = {});
  return contact;
}

module.exports = {
  of,
  note: (linkId, what) => Object.assign(of(linkId), what),
  forget: (linkId) => contacts.delete(linkId),
  clear: () => contacts.clear(),
};
