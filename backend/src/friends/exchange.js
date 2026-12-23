// Two friends' Bindarrs swapping what is new.
//
// One calls (call), the other answers (answer), and both come away up to date: the
// request carries the caller's news and the answer carries the other's. So only one of
// them has to be reachable, and it does not matter which. Usually that is one request
// with nothing in it either way, and nothing is written on either side.
//
// It goes on for more requests only while there is more to say than one message holds,
// mail for mutual friends to hand over (friends/mail.js), or something one of them asked to
// look at (friends/shelf.js).
'use strict';

const db = require('../db');
const { ownAddress } = require('./address');
const contact = require('./contact');
const envelopes = require('./envelope');
const { forget } = require('./links');
const mail = require('./mail');
const { build, changesSince, parting, apply } = require('./messages');
const { profileOf } = require('./profile');
const { receive } = require('./receive');
const shelf = require('./shelf');
const { post, CallError } = require('./transport');

const MAX_ROUNDS = 8;

const withMail = (parts) => (parts ? { mail: parts } : {});
const withShelf = (asks, shows) => ({ ...(asks.length ? { asks } : {}), ...(shows.length ? { shows } : {}) });
const problemOf = (link) => (link.elsewhere ? 'elsewhere' : null);

// Call a friend. Resolves { link, more }: the link as it is afterwards, or null when it
// is no longer one, and whether there is more to exchange than one call is allowed.
// Throws a CallError when they could not be reached or what answered was not them.
async function call(owner, friend) {
  const address = await ownAddress();
  const asked = new Set();
  let link = friend;
  let reply = null;
  let curious = true;   // our questions go along until one goes unanswered
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const profile = round ? await profileOf(owner.user_id) : owner;
    if (!profile || !profile.enabled) return { link, more: false };
    const leaving = link.status === 'leaving';
    const parts = leaving ? null : await mail.parts(profile, link, reply, asked);
    const changes = await changesSince(profile, link, link.acked);
    const shows = leaving || !reply ? [] : await shelf.answer(profile, link, reply.asks);
    const asks = leaving || !curious ? [] : shelf.pending(link.id);
    if (round && !parts && !changes.items.length && !reply.more && !shows.length && !asks.length) return { link, more: false };

    const message = leaving ? parting(profile, link) : await build(profile, link, { address, changes, extra: { ...withMail(parts), ...withShelf(asks, shows) } });
    const { status, body } = await post(link.address, envelopes.seal(profile, link, message));
    if (status === 404) {
      if (leaving) { await forget(link); return { link: null, more: false }; }
      throw new CallError('unknown', 'does not know this account');
    }
    const envelope = envelopes.clean(body);
    const answered = envelope && envelope.from === link.public_key && envelope.to === profile.public_key
      ? envelopes.open(profile, envelope) : null;
    // `re` ties it to this very request: an answer somebody recorded earlier is not one.
    if (!answered || answered.re !== message.id) throw new CallError('not_bindarr', 'the answer was not from this friend');
    if (leaving || answered.bye) {
      await forget(link);
      return { link: null, more: false };
    }

    const before = link.acked;
    link = await apply(profile, link.id, answered);
    if (!link) return { link: null, more: false };
    contact.note(link.id, { okAt: Date.now(), problem: problemOf(link) });
    curious = shelf.take(link.id, answered.shows) > 0 || !asks.length;
    // They did not take what was sent. Sending it again at once would not go better.
    if (changes.items.length && link.acked <= before) return { link, more: false };
    reply = answered;
  }
  return { link, more: true };
}

// Answer a friend's call. Resolves { envelope, link }: the sealed answer, and who it
// was. Null for everything that gets the same "not found": something that is not a
// message, nobody here by that key, and somebody that account does not know.
async function answer(raw) {
  const envelope = envelopes.clean(raw);
  const owner = envelope && await db.get(`SELECT * FROM friend_profiles WHERE public_key = ? AND enabled = 1`, [envelope.to]);
  const received = owner && await receive(owner, envelope);
  if (!received) return null;
  const { link, message } = received;
  if (received.gone || received.removed) {
    return { envelope: envelopes.seal(owner, link, parting(owner, link, { re: message.id, bye: !!received.removed })), link: null };
  }
  contact.note(link.id, { inAt: Date.now(), problem: problemOf(link) });
  const parts = await mail.parts(owner, link, message);
  const profile = await profileOf(owner.user_id);   // receiving may have begun a new log
  shelf.take(link.id, message.shows);
  const shows = await shelf.answer(profile, link, message.asks);
  const extra = { ...withMail(parts), ...withShelf(shelf.pending(link.id), shows) };
  const reply = await build(profile, link, { address: await ownAddress(), re: message.id, extra });
  return { envelope: envelopes.seal(profile, link, reply), link };
}

module.exports = { call, answer };
