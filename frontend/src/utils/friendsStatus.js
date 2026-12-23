// What the app knows about Friends outside its own page: whether this server has it,
// whether the account turned it on, and how much is waiting there. One shared state, so the
// tab bar, the number on the tab and the page always agree. Pure (fetch and storage are
// injected), so it runs under node:test; useFriendsStatus.js is the React side.
//
// A server from before Friends answers 404. That reads as mode 'off', like one whose
// operator turned it off (FRIENDS=off), and the tab is not shown. It is remembered between
// visits, or the tab would appear and vanish again at every start.

const OFF_KEY = 'bindarr_friends_off';
const ON_KEY = 'bindarr_friends_on';   // this account has it on, so the app opens there
const NOTHING = { mode: null, on: false, unread: 0, requests: 0, held: 0, reactions: 0, trades: 0, count: 0, news: 0 };
const COUNTS = ['unread', 'requests', 'held', 'reactions', 'trades'];

// Whether the bar offers a tab at all. `mode` null is "not asked yet".
export const showsTab = (mode, tab) => tab !== 'friends' || mode !== 'off';

export function createFriendsStatus({
  // eslint-disable-next-line no-restricted-syntax -- a server without Friends answers 404, which is an answer here
  fetchFn = (...args) => globalThis.fetch(...args), storage = () => globalThis.localStorage, now = Date.now,
} = {}) {
  const knownOff = () => { try { return storage().getItem(OFF_KEY) === '1'; } catch { return false; } };
  const remember = (off) => {
    try { if (off) storage().setItem(OFF_KEY, '1'); else storage().removeItem(OFF_KEY); } catch { /* storage blocked */ }
  };
  const wasOn = () => { try { return storage().getItem(ON_KEY) === '1'; } catch { return false; } };
  const rememberOn = (on) => {
    try { if (on) storage().setItem(ON_KEY, '1'); else storage().removeItem(ON_KEY); } catch { /* storage blocked */ }
  };
  const unknown = () => ({ ...NOTHING, mode: knownOff() ? 'off' : null });

  let state = unknown();
  let latest = 0;      // the newest answer counts, whichever question it was to
  let pending = null;
  let answeredAt = 0;
  const listeners = new Set();

  const replace = (next) => {
    if (Object.keys(next).every(key => next[key] === state[key])) return;
    state = next;
    listeners.forEach(fn => fn());
  };

  function apply(summary) {
    answeredAt = now();
    if (summary.mode !== state.mode) remember(summary.mode === 'off');
    if (!!summary.on !== wasOn()) rememberOn(!!summary.on);
    const counts = Object.fromEntries(COUNTS.map(key => [key, (summary.on && Number(summary[key])) || 0]));
    replace({
      mode: summary.mode, on: !!summary.on, ...counts,
      count: COUNTS.reduce((n, key) => n + counts[key], 0),
      // Goes up when there is something new to fetch, which going down is not.
      news: state.news + (COUNTS.some(key => counts[key] > state[key]) ? 1 : 0),
    });
  }

  // Ask the server. One question at a time, and none when the last answer is newer than
  // `ifOlderThan` milliseconds.
  function check({ ifOlderThan = 0 } = {}) {
    if (pending) return pending;
    if (now() - answeredAt < ifOlderThan) return Promise.resolve();
    const mine = ++latest;
    const asked = fetchFn('/api/friends/summary')
      .then(async (res) => {
        const summary = res.status === 404 ? { mode: 'off' } : res.ok ? await res.json() : null;
        if (mine === latest && summary && summary.mode) apply(summary);
      })
      .catch(() => { /* offline, or the server is down: what was known stands */ })
      .finally(() => { if (pending === asked) pending = null; });
    pending = asked;
    return asked;
  }

  // A summary that came with another answer (POST /seen). Newer than any question still out.
  function set(summary) {
    if (!summary || !summary.mode) return;
    latest++;
    pending = null;
    apply(summary);
  }

  // The next account must not see this one's number.
  function reset() {
    latest++;
    pending = null;
    answeredAt = 0;
    rememberOn(false);
    replace(unknown());
  }

  return {
    check, set, reset, wasOn,
    get: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export const friendsStatus = createFriendsStatus();
