// One request to a friend's server.
//
// axios, so that on a phone it goes out the way every provider request does. On a
// server the address is guarded first (friends/address.js), redirects are not followed
// (one could lead a checked address somewhere unchecked), and the whole exchange has a
// deadline and a size limit: the other end is somebody else's machine.
'use strict';

const axios = require('axios');
const { EXCHANGE_PATH, guardFor } = require('./address');
const { VERSION } = require('./envelope');

const DEADLINE_MS = 20 * 1000;
const MAX_BYTES = 1024 * 1024;

let onPhone = false;
const calls = new Set();   // AbortControllers of the requests going on

class CallError extends Error {
  constructor(problem, message) {
    super(message);
    this.problem = problem;   // 'unreachable' | 'insecure' | 'certificate' | 'private' | 'not_bindarr'
  }
}

// Why there was no answer, from the error a request ended with.
function problemOf(address, { code }) {
  if (code === 'FRIEND_ADDRESS_BLOCKED') return 'private';
  // The phone's own system refuses plain http, before anything is sent, and says no more
  // about it than about a server that is down.
  if (onPhone && address.startsWith('http:')) return 'insecure';
  return /CERT|SIGNATURE/.test(code) ? 'certificate' : 'unreachable';
}

async function request(address, send) {
  let lookup;
  try {
    lookup = onPhone ? undefined : guardFor(address);
  } catch (error) {
    throw new CallError('private', error.message);
  }
  const controller = new AbortController();
  calls.add(controller);
  const deadline = setTimeout(() => controller.abort(), DEADLINE_MS);
  try {
    const response = await send(`${address}${EXCHANGE_PATH}`, {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      timeout: DEADLINE_MS,
      signal: controller.signal,
      maxRedirects: 0,
      proxy: false,   // through one, the guard would be checking the proxy's address
      maxContentLength: MAX_BYTES,
      maxBodyLength: MAX_BYTES,
      validateStatus: () => true,
      ...(lookup ? { lookup } : {}),
    });
    // A web server that is not Bindarr answers too: a router's login page, a parked
    // domain, a proxy's "bad gateway".
    if (![200, 404].includes(response.status)) {
      throw new CallError([502, 503, 504, 429].includes(response.status) ? 'unreachable' : 'not_bindarr', `answered ${response.status}`);
    }
    if (!response.data || typeof response.data !== 'object') throw new CallError('not_bindarr', 'answered something else');
    return { status: response.status, body: response.data };
  } catch (error) {
    if (error instanceof CallError) throw error;
    throw new CallError(problemOf(address, error), error.code || error.message);
  } finally {
    clearTimeout(deadline);
    calls.delete(controller);
  }
}

// { status, body } for any answer a Bindarr could have given; a CallError for the rest.
// axios.post, not axios.request: on a phone it is what lets other work go on meanwhile
// (embedded/index.js wraps the method it calls).
const post = (address, envelope) => request(address, (url, options) => axios.post(url, envelope, options));

// Whether a Bindarr with Friends on answers at an address, and if not, why: { answers,
// problem }. It asks for what anybody who opens the address sees (routes/friendExchange.js).
async function answersAt(address) {
  try {
    const { status, body } = await request(address, (url, options) => axios.get(url, options));
    return { answers: status === 200 && body.bindarr === 'friends' && body.v === VERSION, problem: null };
  } catch (error) {
    if (error instanceof CallError) return { answers: false, problem: error.problem };
    throw error;
  }
}

module.exports = {
  post,
  answersAt,
  CallError,
  setOnPhone: (value) => { onPhone = value; },
  abortAll: () => { for (const controller of calls) controller.abort(); },
};
