// What the app knows about Friends outside its own page: whether this server has it,
// whether the account turned it on, and how much is waiting there. One shared state, so the
// tab bar, the number on the tab and the page always agree. Pure (fetch and storage are
// injected), so it runs under node:test; useFriendsStatus.js is the React side.
//
// A server from before Friends answers 404. That reads as mode 'off', like one whose
// operator turned it off (FRIENDS=off), and the tab is not shown. It is remembered between
// visits, or the tab would appear and vanish again at every start. So is an account whose
// owner turned the feed off (`closed`).

const OFF_KEY = 'bindarr_friends_off';
const ON_KEY = 'bindarr_friends_on';   // this account has it on, so the app opens there
const CLOSED_KEY = 'bindarr_friends_closed';   // this account wants no feed
const NOTHING = { mode: null, on: false, closed: false, picture: null, unread: 0, requests: 0, held: 0, reactions: 0, trades: 0, count: 0, news: 0 };
const COUNTS = ['unread', 'requests', 'held', 'reactions', 'trades'];

// Whether there is such a tab at all, by the state below. `mode` null is "not asked yet".
export const showsTab = ({ mode, closed }, tab) => tab !== 'friends' || (mode !== 'off' && !closed);

export function createFriendsStatus({
  // eslint-disable-next-line no-restricted-syntax -- a server without Friends answers 404, which is an answer here
  fetchFn = (...args) => globalThis.fetch(...args), storage = () => globalThis.localStorage, now = Date.now,
} = {}) {
  const known = (key) => { try { return storage().getItem(key) === '1'; } catch { return false; } };
  const remember = (key, yes) => {
    if (yes === known(key)) return;
    try { if (yes) storage().setItem(key, '1'); else storage().removeItem(key); } catch { /* storage blocked */ }
  };
  const wasOn = () => known(ON_KEY);
  const unknown = () => ({ ...NOTHING, mode: known(OFF_KEY) ? 'off' : null, closed: known(CLOSED_KEY) });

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
    remember(OFF_KEY, summary.mode === 'off');
    remember(ON_KEY, !!summary.on);
    remember(CLOSED_KEY, !!summary.closed);
    const counts = Object.fromEntries(COUNTS.map(key => [key, (summary.on && Number(summary[key])) || 0]));
    replace({
      mode: summary.mode, on: !!summary.on, closed: !!summary.closed, picture: summary.picture || null, ...counts,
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
    remember(ON_KEY, false);
    remember(CLOSED_KEY, false);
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
