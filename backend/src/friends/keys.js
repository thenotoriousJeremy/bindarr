// Keys and sealed messages between two friends.
//
// Every account that turns Friends on gets one X25519 key pair. A message from A
// to B is sealed with NaCl's box (X25519, XSalsa20-Poly1305): only B can read it,
// and B knows that only A or B can have written it. That last part is worth being
// exact about, because it decides how received posts are stored (friends/schema.js):
//
//   · It proves a message to its RECIPIENT, not to anyone else. There is no
//     signature a third party could check, so nothing received from a friend is
//     ever passed on as that friend's word.
//   · One key opens everything ever sent to it. There is no forward secrecy: a
//     stolen key reads old messages somebody recorded.
//
// tweetnacl is plain JavaScript, so the server and the phone run the same code.
'use strict';

const crypto = require('crypto');
const { Unzlib, zlibSync } = require('fflate');
const nacl = require('tweetnacl');

// From our own crypto module on both: a phone's stand-in for it is WebCrypto.
nacl.setPRNG((bytes, n) => { bytes.set(crypto.randomBytes(n).subarray(0, n)); });

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder('utf-8', { fatal: true });

// base64url without padding. A server uses Buffer, which is far quicker on a
// message of a few hundred kilobytes; a phone has none (AGENTS.md, device mode).
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VALUES = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) VALUES[ALPHABET.charCodeAt(i)] = i;

function encodeSlowly(bytes) {
  const parts = [];
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    out += ALPHABET[a >> 2] + ALPHABET[((a & 3) << 4) | ((b || 0) >> 4)];
    if (b !== undefined) out += ALPHABET[((b & 15) << 2) | ((c || 0) >> 6)];
    if (c !== undefined) out += ALPHABET[c & 63];
    if (out.length > 8192) { parts.push(out); out = ''; }
  }
  return parts.join('') + out;
}

function decodeSlowly(text) {
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let at = 0;
  let bits = 0;
  let held = 0;
  for (let i = 0; i < text.length; i++) {
    held = (held << 6) | VALUES[text.charCodeAt(i)];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (held >> bits) & 255;
      held &= (1 << bits) - 1;
    }
  }
  return out;
}

const hasBuffer = typeof Buffer !== 'undefined' && typeof Buffer.from === 'function';
const encode = (bytes) => (hasBuffer
  ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64url')
  : encodeSlowly(bytes));

// Null for anything that is not base64url, or not `size` bytes when that is given.
// Buffer skips characters it does not know, so the text is checked first.
function decode(text, size) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const bytes = hasBuffer ? new Uint8Array(Buffer.from(text, 'base64url')) : decodeSlowly(text);
  return size !== undefined && bytes.length !== size ? null : bytes;
}

const randomId = (bytes = 16) => encode(new Uint8Array(crypto.randomBytes(bytes)));

// sha256 as base64url: what is stored of a one-time secret, and how a friend is
// named to someone who may not know them (friends/mail.js).
const hash = (text) => encode(new Uint8Array(crypto.createHash('sha256').update(String(text)).digest()));

function newKeys() {
  const pair = nacl.box.keyPair();
  return { publicKey: encode(pair.publicKey), secretKey: encode(pair.secretKey) };
}

// Whether a public key is really this secret one's: nobody can restore a backup that
// makes them somebody else (friends/backup.js).
function isPair(publicKey, secretKey) {
  const secret = decode(secretKey, nacl.box.secretKeyLength);
  return !!secret && encode(nacl.box.keyPair.fromSecretKey(secret).publicKey) === publicKey;
}

const isKey = (text) => decode(text, nacl.box.publicKeyLength) !== null;

// The key two friends share, from one's secret and the other's public key.
//
// Working it out takes a couple of milliseconds and it never changes, so the last
// few hundred are kept: an exchange that finds nothing new then costs no curve
// arithmetic at all. Named by the two public keys, never by the secret one.
//
// A public key of low order gives an all-zero secret whatever the other side's key
// is, which means anyone at all could seal messages as that "friend". tweetnacl
// does not check, so this does.
const CACHE_MAX = 4096;   // more than one account's friends (friends/links.js), and 32 bytes each
const sharedKeys = new Map();

function sharedKey({ publicKey, secretKey }, theirKey) {
  const name = `${publicKey}|${theirKey}`;
  const known = sharedKeys.get(name);
  if (known) {
    sharedKeys.delete(name);
    sharedKeys.set(name, known);
    return known;
  }
  const secret = decode(secretKey, nacl.box.secretKeyLength);
  const theirs = decode(theirKey, nacl.box.publicKeyLength);
  if (!secret || !theirs) return null;
  if (nacl.scalarMult(secret, theirs).every(byte => byte === 0)) return null;
  const shared = nacl.box.before(theirs, secret);
  if (sharedKeys.size >= CACHE_MAX) sharedKeys.delete(sharedKeys.keys().next().value);
  sharedKeys.set(name, shared);
  return shared;
}

// What is sealed is the message as JSON, deflated when it is big enough to gain from it.
// Before sealing, because nothing shrinks afterwards: a post of fifty cards says the same
// set, rarity and picture address fifty times. fflate, like tweetnacl, is the same code on
// servers and phones. JSON begins with "{" and a deflated message never does, so a reader
// can tell the two apart.
const PACK_FROM = 1024;
const UNPACKED_MAX = 2 * 1024 * 1024;
const PIECE = 16 * 1024;

function pack(message) {
  const bytes = utf8.encode(JSON.stringify(message));
  if (bytes.length < PACK_FROM) return bytes;
  const packed = zlibSync(bytes);
  return packed.length < bytes.length ? packed : bytes;
}

// The JSON again, or null. A few hundred kilobytes can unpack to a thousand times as much,
// so it is done a piece at a time and given up as soon as it is more than any message is.
function unpack(bytes) {
  if (bytes[0] === 0x7b) return bytes;
  const parts = [];
  let size = 0;
  let whole = false;
  const stream = new Unzlib((part, final) => { parts.push(part); size += part.length; whole = final; });
  try {
    for (let at = 0; at < bytes.length; at += PIECE) {
      stream.push(bytes.subarray(at, at + PIECE), at + PIECE >= bytes.length);
      if (size > UNPACKED_MAX) return null;
    }
  } catch {
    return null;
  }
  if (!whole) return null;
  const out = new Uint8Array(size);
  let end = 0;
  for (const part of parts) { out.set(part, end); end += part.length; }
  return out;
}

// { n, c }: `message` (anything JSON can hold), readable only by the other holder
// of `shared`.
function seal(shared, message) {
  const nonce = nacl.randomBytes(nacl.box.nonceLength);
  return { n: encode(nonce), c: encode(nacl.box.after(pack(message), nonce, shared)) };
}

// The object sealed in { n, c }, or null for anything that was not: another key,
// one changed byte, or a sealed thing that is not a JSON object.
function open(shared, n, c) {
  const nonce = decode(n, nacl.box.nonceLength);
  const sealed = decode(c);
  if (!nonce || !sealed) return null;
  const opened = nacl.box.open.after(sealed, nonce, shared);
  const bytes = opened && unpack(opened);
  if (!bytes) return null;
  try {
    const message = JSON.parse(fromUtf8.decode(bytes));
    return message && typeof message === 'object' && !Array.isArray(message) ? message : null;
  } catch {
    return null;
  }
}

module.exports = {
  encode, decode, encodeSlowly, decodeSlowly, randomId, hash, newKeys, isPair, isKey, sharedKey, seal, open,
};
