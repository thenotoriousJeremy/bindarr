// A sealed message with what it takes to deliver it on the outside:
//
//   { v, from, to, n, c, i? }
//
// `from` and `to` are public keys, which is how the server finds whose it is and which
// key opens it. `i` is the hash of a friend code's secret, on a first message from
// somebody the reader does not know yet, so the reader can look the invitation up
// before doing any work on the rest.
'use strict';

const keys = require('./keys');

const VERSION = 1;
const MAX_SEALED = 900 * 1024;

// The envelope in something that arrived, with nothing else that came along, or null.
function clean(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const { v, from, to, n, c, i } = raw;
  if (v !== VERSION || !keys.isKey(from) || !keys.isKey(to) || typeof n !== 'string' || typeof c !== 'string') return null;
  if (n.length !== 32 || c.length > MAX_SEALED) return null;
  return { v, from, to, n, c, ...(typeof i === 'string' && /^[A-Za-z0-9_-]{43}$/.test(i) ? { i } : {}) };
}

const ownKeys = (profile) => ({ publicKey: profile.public_key, secretKey: profile.secret_key });

function seal(profile, link, message) {
  const shared = keys.sharedKey(ownKeys(profile), link.public_key);
  if (!shared) throw new Error('a friend\'s public key is not usable');
  return {
    v: VERSION, from: profile.public_key, to: link.public_key,
    ...(link.secret ? { i: keys.hash(link.secret) } : {}),
    ...keys.seal(shared, message),
  };
}

// The message inside, or null. Its own `from` and `to` have to agree with the outside:
// both sides seal with the same key, so without that a message this account sent could
// be handed back to it as one from its friend.
function open(profile, envelope) {
  const shared = keys.sharedKey(ownKeys(profile), envelope.from);
  const message = shared && keys.open(shared, envelope.n, envelope.c);
  return message && message.from === envelope.from && message.to === envelope.to ? message : null;
}

module.exports = { VERSION, clean, seal, open };
