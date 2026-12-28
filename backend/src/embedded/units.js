// Turns at the phone's one database connection, for device mode (MOB-02).
//
// On a server, db.js keeps a transaction's statements apart from everyone else's
// with AsyncLocalStorage. A WebView has no async context, so in the app every
// statement issued while ANY transaction is open joins it (shims/async_hooks.js).
// With nothing running beside a request that was harmless, but background jobs
// do run beside it, and the two went wrong both ways: a background job that
// rolled back took a request's answered save with it, and a request whose own
// transaction became a savepoint in a background one failed at RELEASE after its
// rows had committed, so retrying it added the copy twice.
//
// So the work that touches the database takes turns, first come first served:
//   - each request, from the moment handle() starts it until it has answered;
//   - each background job (embedded/index.js schedules every one of them as a
//     unit: set refreshes, price sweeps, exchange rates, the trash purge, the
//     TCGCSV syncs, a TCGplayer-catalogue game's first write, the Pokémon
//     product map), and each piece of work a request starts and does not wait
//     for (utils/backgroundWork.start), as a "background" unit.
//
// A unit never waits, holding the turn, for work another unit runs: that work may
// need the turn to finish. Work several callers share is waited for with the turn
// let go (utils/backgroundWork.join, through away() below).
// While a unit holds the lock, the only transaction-opening code running is its
// own, which is the one thing the shim cannot work out for itself.
//
// No unit waits on the network while holding it. A background unit lets go for
// its downloads (away(): index.js sends every axios request a background unit
// makes through it), for its place in a provider's line and the pauses there
// (utils/providerClient) and, between two transactions, for any request queued behind
// it (yield()). A request is the exception it cannot be: the route makes
// its provider calls in the middle of its turn, which on a phone with one user
// means the next request waits for that answer, at most a provider timeout. A longer
// download is a job of its own that the request joins (riftcodexApi, marvelcdbApi).
'use strict';

function abortError() {
  // The WebView's DOMException, so fetch's callers see the AbortError they expect.
  if (typeof DOMException === 'function') return new DOMException('The request was aborted.', 'AbortError');
  return Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
}

// unit: any object, compared by identity; { name, background } by convention.
function createUnitLock() {
  let holder = null;
  let current = null;   // whose code ran last: the holder, once it has carried on
  const queue = [];   // { unit, grant, cancelled }

  function grantNext() {
    while (!holder && queue.length) {
      const next = queue.shift();
      if (next.cancelled) continue;
      // A unit that ended while it waited to come back (away() below) has
      // nothing left to do with the turn: its waiters go on without it.
      if (next.unit && next.unit.finished) {
        next.grant();
        continue;
      }
      holder = next.unit;
      next.grant();
    }
  }

  // Resolves once `unit` holds the lock. A signal that aborts while it is still
  // queued takes it out of the queue, so it never runs at all.
  function acquire(unit, { signal } = {}) {
    if (signal && signal.aborted) return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
      const entry = { unit, grant: resolve, cancelled: false };
      if (signal) {
        const onAbort = () => {
          entry.cancelled = true;
          reject(abortError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        entry.grant = () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        };
      }
      queue.push(entry);
      grantNext();
    }).then(() => { if (!unit.finished) current = unit; });
  }

  function release(unit) {
    if (holder !== unit) throw new Error(`${(unit && unit.name) || 'a unit'} released a lock it does not hold`);
    holder = null;
    grantNext();
  }

  async function run(unit, fn, options) {
    await acquire(unit, options);
    try {
      return await fn(unit);
    } finally {
      unit.finished = true;
      if (holder === unit) release(unit);
    }
  }

  const waiting = () => queue.filter(e => !e.cancelled).length;

  // Let whoever is queued go first, then carry on. Only between transactions:
  // a unit that yielded inside one would let a request's statements into it.
  async function yieldTurn(unit) {
    if (holder !== unit || waiting() === 0) return;
    release(unit);
    await regain(unit);
  }

  // Run fn (a download: no database work) with the unit's turn let go, and carry
  // on only once the unit holds it again. A unit may have several downloads under
  // way at once (Promise.all over a provider), or end before one it did not wait
  // for: the turn is let go if the unit holds it, and every download, once back,
  // waits for the unit to hold it again — one shared place in the queue, so the
  // unit is never handed the turn twice. A unit that has ended is not given it
  // back. Never call it inside a transaction: the caller checks (a request would
  // join the transaction, as for yield()).
  //
  // A unit takes its turn back once the last of its downloads is in. Back after the
  // first, it held the turn while it waited for the others, and so held up the app.
  // `shared`: fn waits for work somebody else runs, which may be the unit's own other
  // half (a list both asked for), so nothing waits for that one.
  async function away(unit, fn, { shared = false } = {}) {
    if (holder === unit) release(unit);
    if (!shared) unit.downloads = (unit.downloads || 0) + 1;
    try {
      return await fn();
    } finally {
      if (!shared) unit.downloads--;
      if (!unit.downloads && unit.landed) { unit.landed.resolve(); unit.landed = null; }
      while (!unit.finished && (unit.downloads || holder !== unit)) await (unit.downloads ? landing(unit) : regain(unit));
    }
  }

  function landing(unit) {
    if (!unit.landed) {
      unit.landed = {};
      unit.landed.promise = new Promise(resolve => { unit.landed.resolve = resolve; });
    }
    return unit.landed.promise;
  }

  // Whose code is asking: the unit that carried on last, not whoever holds the turn. A
  // unit that starts two downloads in one breath lets the turn go with the first, and the
  // unit granted it has not started yet: the second download is still the first unit's.
  const running = () => (current && !current.finished ? current : null);

  function regain(unit) {
    if (holder === unit || unit.finished) return Promise.resolve();
    if (!unit.regaining) unit.regaining = acquire(unit).finally(() => { unit.regaining = null; });
    return unit.regaining;
  }

  return { acquire, release, run, yieldTurn, away, waiting, running, holder: () => holder };
}

module.exports = { createUnitLock, abortError };
