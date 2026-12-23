// Where a friend's Bindarr answers, where ours does, and which addresses this
// server may be sent to.
//
// An address arrives in a friend code, or in a message from a friend, and the
// SERVER then calls it from inside the operator's network. That is the same risk a
// notification channel is, so it gets the same guard (utils/notifyGuard.js has the
// reasons): private and local addresses are refused unless the operator says
// otherwise, link-local ones always, and the check sits in the connection's own DNS
// lookup so a name cannot answer differently a moment later.
//
// FRIENDS_ALLOW_PRIVATE=true lifts the private-network block, for friends who share
// a LAN or a Tailscale network.
'use strict';

const net = require('net');
const dns = require('dns');
const db = require('../db');

const EXCHANGE_PATH = '/api/friend-exchange';
const MAX_ADDRESS = 200;

const allowPrivate = () => process.env.FRIENDS_ALLOW_PRIVATE === 'true';

// 'on' (the default), 'local' (friends on this server only: no codes, nothing in
// or out) or 'off'. The operator's switch, whatever the members choose.
function mode() {
  const value = String(process.env.FRIENDS || '').trim().toLowerCase();
  if (['off', 'false', '0', 'no'].includes(value)) return 'off';
  return value === 'local' ? 'local' : 'on';
}

// An address as it is stored and shown: http(s), no credentials, query or
// fragment, no trailing slash. Null for anything else, and for none.
function cleanAddress(raw) {
  const given = typeof raw === 'string' ? raw.trim() : '';
  if (!given || given.length > MAX_ADDRESS) return null;
  let url;
  try { url = new URL(given); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

// A host nobody outside the network can reach by that name: an address in a
// private range, localhost, a single-label name, or one of the suffixes home
// networks use. A guess from the name alone, with no DNS: it decides whether our
// own address is worth handing out, not whether a connection is safe.
const LOCAL_NAME = /^localhost$|\.(localhost|local|lan|home|internal|intranet|home\.arpa)$/i;
const PRIVATE_V4 = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.)/;
function looksPrivate(address) {
  let host;
  try { host = new URL(address).hostname.replace(/^\[|\]$/g, ''); } catch { return true; }
  if (host.includes(':')) return /^(::1?$|f[cd]|fe[89ab])/i.test(host);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return PRIVATE_V4.test(host);
  return LOCAL_NAME.test(host) || !host.includes('.');
}

// The address friends can call this server at, or null: a phone has none, nor does
// a server whose only address is on its own network. FRIENDS_PUBLIC_URL is for one
// whose friends come in another way than its members do (FRIENDS_PORT).
async function ownAddress() {
  if (mode() !== 'on') return null;
  const row = await db.get(`SELECT public_base_url FROM app_settings WHERE id = 1`);
  const address = cleanAddress(process.env.FRIENDS_PUBLIC_URL || (row && row.public_base_url) || process.env.PUBLIC_BASE_URL);
  return address && (allowPrivate() || !looksPrivate(address)) ? address : null;
}

class BlockedAddressError extends Error {
  constructor(message) {
    super(message);
    this.code = 'FRIEND_ADDRESS_BLOCKED';
  }
}

const refuse = (host, address, problem) => {
  console.warn(`friends: refused to connect to ${host}${address === host ? '' : ` (${address})`}: ${problem}`);
  return new BlockedAddressError('That address is on a private network.');
};

// For the HTTP client: refuses an address literal at once, and gives a name a
// lookup that refuses what it resolves to. Every address it resolves to has to
// pass, because the connection may try any of them.
function guardFor(address) {
  const { addressProblem } = require('../utils/notifyGuard');
  const problemOf = (ip) => addressProblem(ip, allowPrivate(), 'FRIENDS_ALLOW_PRIVATE');
  const host = new URL(address).hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    const problem = problemOf(host);
    if (problem) throw refuse(host, host, problem);
    return undefined;
  }
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, found) => {
      if (error) return callback(error);
      for (const { address: ip } of found) {
        const problem = problemOf(ip);
        if (problem) return callback(refuse(hostname, ip, problem));
      }
      if (options && options.all) return callback(null, found);
      return callback(null, found[0].address, found[0].family);
    });
  };
}

module.exports = {
  EXCHANGE_PATH, allowPrivate, mode, cleanAddress, looksPrivate, ownAddress, guardFor, BlockedAddressError,
};
