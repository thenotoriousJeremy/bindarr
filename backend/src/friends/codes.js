// Friend codes: what one person sends another so their two Bindarrs can find and
// recognise each other.
//
//   bindarr1.<public key>.<one-time secret>.<expiry>.<name>.<address>.<check>
//
// Letters, digits, '-', '_' and '.' only, so it survives a chat app, a QR code and
// the fragment of a link. The address is where the sender's server answers, empty
// for a phone or a server without one. The secret is what lets the first person to
// use the code in without a second question; the server keeps only its hash, and
// forgets that once it is used. `check` catches a code that lost its end in a
// message or a double-click, which would otherwise fail later and less clearly.
'use strict';

const keys = require('./keys');
const { cleanAddress } = require('./address');
const { cleanName } = require('./cards');

const PREFIX = 'bindarr1';
const DAY = 24 * 60 * 60 * 1000;
const LIFETIME_MS = 7 * DAY;
const MAX_LENGTH = 1000;
const SHAPE = /(bindarr1\.([\w-]+)\.([\w-]+)\.([0-9a-z]+)\.([\w-]*)\.([\w-]*))\.([\w-]{6})/;

const utf8 = new TextEncoder();
const text = (part) => {
  const bytes = keys.decode(part);
  try { return bytes ? new TextDecoder('utf-8', { fatal: true }).decode(bytes) : null; } catch { return null; }
};
const checkOf = (body) => keys.hash(body).slice(0, 6);

function encodeCode({ publicKey, secret, expiresAt, name, address }) {
  const body = [
    PREFIX, publicKey, secret, Math.floor(expiresAt / 1000).toString(36),
    keys.encode(utf8.encode(name || '')), keys.encode(utf8.encode(address || '')),
  ].join('.');
  return `${body}.${checkOf(body)}`;
}

// The code inside whatever was pasted: the code, a link that carries it, or the
// whole message it came in. { ok, ... } or { ok: false, reason: 'none' | 'damaged'
// | 'expired' }; an expired one still says whose it was.
function parseCode(pasted, now = Date.now()) {
  const given = String(pasted || '').slice(0, 20000);
  if (!given.includes(`${PREFIX}.`)) return { ok: false, reason: 'none' };
  // Exactly the six characters of its check at the end, whatever follows them: the full
  // stop of the sentence it came in, or a dash, which a check can also end in itself.
  const found = SHAPE.exec(given);
  if (!found || found[0].length > MAX_LENGTH) return { ok: false, reason: 'damaged' };
  const [, body, publicKey, secret, expiry, name, address, check] = found;
  if (checkOf(body) !== check) return { ok: false, reason: 'damaged' };
  const expiresAt = parseInt(expiry, 36) * 1000;
  const where = text(address);
  if (!keys.isKey(publicKey) || !keys.decode(secret, 16) || !Number.isFinite(expiresAt) || where === null) {
    return { ok: false, reason: 'damaged' };
  }
  const parsed = { publicKey, secret, expiresAt, name: cleanName(text(name)), address: cleanAddress(where) };
  return expiresAt <= now ? { ok: false, reason: 'expired', ...parsed } : { ok: true, ...parsed };
}

module.exports = { LIFETIME_MS, encodeCode, parseCode };
