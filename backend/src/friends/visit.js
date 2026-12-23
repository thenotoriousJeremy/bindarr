// Opening a friend's shelf (friends/shelf.js) from here: whose it is, whether it is on
// this server, and asking for it when it is not.
//
// Never waits for a friend's server: the answer is what is known now, with `waiting` when
// there is something newer to come, and the page asks again in a moment. On a phone, where
// one request runs at a time, waiting would keep the answer itself from being read.
'use strict';

const contact = require('./contact');
const shelf = require('./shelf');
const sync = require('./sync');
const wants = require('./wants');
const { mode } = require('./address');
const { linkTo, ownLink } = require('./links');
const { Refused, profileOn } = require('./people');
const { profileOf } = require('./profile');

const asked = (raw) => {
  const ask = shelf.cleanAsk(raw);
  if (!ask) throw new Refused('There is nothing like that to look at.');
  return ask;
};

// Which of a friend's cards the reader wants, worked out here as for a post.
async function marked(userId, shown) {
  const match = shown.cards && shown.cards.length ? await wants.matcherFor(userId) : null;
  if (!match) return shown;
  const wanted = new Set(match(shown.cards));
  return { ...shown, cards: shown.cards.map(card => (wanted.has(card) ? { ...card, wanted: true } : card)) };
}

async function visit(userId, id, raw) {
  const profile = await profileOn(userId);
  const ask = asked(raw);
  const link = await ownLink(userId, id);
  if (!link || link.status !== 'friends') throw new Refused('That friend is no longer there.', 404, 'friend_gone');
  if (link.local_user_id) {
    const other = await profileOf(link.local_user_id);
    const theirs = other && other.enabled && await linkTo(other.user_id, profile.public_key);
    return marked(userId, theirs && theirs.status === 'friends' ? await shelf.look(other, ask) : { refused: true });
  }
  const { shown, waiting, isNew } = shelf.peek(link.id, ask);
  if (isNew) sync.callNow(link.id);
  const { problem = null } = contact.of(link.id);
  return {
    ...(shown ? await marked(userId, shown) : {}), waiting,
    // Why it may take a while: nobody can call them, or they did not answer.
    ...(waiting ? { callable: !!link.address && mode() === 'on', problem } : {}),
  };
}

// One's own, for choosing what to offer.
const mine = async (userId, raw) => shelf.look(await profileOn(userId), asked(raw), { own: true });

module.exports = { visit, mine };
