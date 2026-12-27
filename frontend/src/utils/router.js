import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { createNavHistory } from './navHistory.js';
import { parseRoute, routePath, appPath, withBase, rememberIntended, clearIntended, takeIntended } from './routes.js';

// The app's router: a small store over the History API (no react-router). The
// URL is the source of truth for which tab is shown and what is open inside the
// deck, list and storage tabs; utils/routes.js has the path scheme.
//
// Tabs stay mounted while hidden (App.jsx), so each tab remembers the last path
// it was shown at: switching back to Decks returns to the deck that was open,
// and a hidden tab's sub-view never changes because another tab's URL did.

const BASE = (import.meta.env && import.meta.env.BASE_URL) || '/';

let nav = null;
export function getNav() {
  if (!nav) nav = createNavHistory(window);
  return nav;
}

const readPath = () => appPath(window.location.pathname, window.location.search, BASE);

let current = readPath();
const lastPathByTab = {};
const listeners = new Set();

function setCurrent(path) {
  const route = parseRoute(path);
  if (route) lastPathByTab[route.tab] = path;
  if (path === current) return;
  current = path;
  listeners.forEach(fn => fn());
}
setCurrent(current);

// Back/Forward (and anything else that pops history) moves the store too.
let hooked = false;
function subscribe(fn) {
  if (!hooked) {
    hooked = true;
    getNav().subscribe(() => setCurrent(readPath()));
  }
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// A new session must not inherit the last one's open decks and lists.
function forgetTabPaths() {
  for (const tab of Object.keys(lastPathByTab)) delete lastPathByTab[tab];
  setCurrent(current);
}

export const currentPath = () => current;

export function navigate(path, { replace = false } = {}) {
  if (path === current && !replace) return;
  const from = current;
  setCurrent(path);
  if (replace) getNav().replace(withBase(path, BASE), { from: getNav().state()?.from });
  else getNav().push(withBase(path, BASE), { from });
}

// Forget what was open in these tabs, but for the one shown: it belongs to a game the
// app is no longer in (utils/switchGame.js), so each starts on its first page again.
export function forgetSubViews(tabs) {
  const shown = parseRoute(current)?.tab;
  for (const tab of tabs) if (tab !== shown) delete lastPathByTab[tab];
  listeners.forEach(fn => fn());
}

// Go up to `path` (deck -> deck list). When the current entry was opened from
// there, step back to it rather than stacking a new entry, so Back afterwards
// leaves the tab instead of reopening what was just closed. Answers whether it stepped back.
export function navigateUp(path) {
  const n = getNav();
  const back = n.state()?.from === path && n.canGoBack();
  if (back) {
    setCurrent(path);
    n.back();
  } else {
    navigate(path);
  }
  return back;
}

// Leave a page by its own button: to where it was opened from, or to `tab` if the app was
// opened on it.
export function leaveFor(tab) {
  const from = getNav().state()?.from;
  if (from) navigateUp(from);
  else goToTab(tab);
}

// Switch tab, landing on whatever the tab last showed.
export function goToTab(tab) {
  const route = parseRoute(current);
  if (route && route.tab === tab) return;
  navigate(lastPathByTab[tab] || routePath(tab));
}

// Switch to a tab at one of its sections: /settings#sharing. The page follows the hash
// (settings/useSectionNav.js), and is told of it even if the address was this one already.
export function goToSection(tab, id) {
  const from = parseRoute(current)?.tab === tab ? getNav().state()?.from : current;
  goToTab(tab);
  getNav().replace(`${withBase(current, BASE)}#${id}`, { from });
  window.dispatchEvent(new Event('hashchange'));
}

// What is open in a tab: the route's id segment, or null. Read from the tab's
// last path, so a hidden tab keeps its value.
export function getTabParam(tab) {
  const route = parseRoute(lastPathByTab[tab] || '');
  return route ? route.param : null;
}

// Open (value) or close (null) a tab's sub-view. On the shown tab this is
// navigation; on a hidden one it only updates what the tab will show next.
export function setTabParam(tab, value, { replace = false } = {}) {
  const path = routePath(tab, value);
  const route = parseRoute(current);
  if (!route || route.tab !== tab) {
    if (lastPathByTab[tab] !== path) {
      lastPathByTab[tab] = path;
      listeners.forEach(fn => fn());
    }
    return;
  }
  if (path === current) return;
  if (value == null && !replace) navigateUp(path);
  else navigate(path, { replace });
}

// Close what a tab has open and be at the top of its first page, which says what was done.
// After a step back the browser puts the page where it was left, so the top is asked for
// again then. A tab that isn't shown any more only shows its first page next.
export function closeToTop(tab) {
  if (parseRoute(current)?.tab !== tab) { setTabParam(tab, null); return; }
  const top = () => window.scrollTo(0, 0);
  const path = routePath(tab);
  if (path !== current && navigateUp(path)) window.addEventListener('popstate', () => requestAnimationFrame(top), { once: true });
  top();
}

// Each snapshot doubles as the server snapshot, which react-dom/server requires
// (utils/renderSmoke.test.js renders the app under Node).
export function useRoutePath() {
  return useSyncExternalStore(subscribe, currentPath, currentPath);
}

export function useTabParam(tab) {
  const snapshot = () => getTabParam(tab);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// App.jsx's half: keeps the shown tab in step with the URL, and carries a deep
// link through the login screen.
//   enabled  - false on public share pages, which the router leaves alone
//   signedIn - whether the app (not the login screen) is showing
//   showTab  - App's tab switch (it saves the scroll offset of the tab it leaves)
//   onLost   - says that an address is none of the app's, on Home
//   onAdd    - opens the menu of ways to add cards, for the address that page had
export function useRouteSync({ enabled, signedIn, activeTab, showTab, onAdd, onLost }) {
  const path = useRoutePath();
  const wasSignedIn = useRef(signedIn);
  const expired = useRef(false);

  // A 401 ends the session where you are; come back here after signing in.
  useEffect(() => {
    const onExpired = () => {
      expired.current = true;
      rememberIntended(currentPath());
    };
    window.addEventListener('bindarr_logout', onExpired);
    return () => window.removeEventListener('bindarr_logout', onExpired);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const was = wasSignedIn.current;
    wasSignedIn.current = signedIn;
    if (!signedIn) {
      if (was) forgetTabPaths();
      if (was && !expired.current) {
        // Logging out on purpose: the next sign-in starts fresh.
        clearIntended();
        navigate('/', { replace: true });
      } else {
        rememberIntended(path);
      }
      return;
    }
    expired.current = false;
    if (!was) {
      const intended = takeIntended();
      if (intended && intended !== path) navigate(intended, { replace: true });
    }
  }, [enabled, signedIn, path]);

  // Layout effect: the tab changes in the same frame as the URL.
  useLayoutEffect(() => {
    if (!enabled || !signedIn) return;
    const route = parseRoute(path);
    if (!route) { navigate('/', { replace: true }); onLost(); return; }
    // An address the page had before, or one typed with a slash too many.
    const own = routePath(route.tab, route.param);
    if (own !== path) navigate(own, { replace: true });
    if (route.tab !== activeTab) showTab(route.tab);
    if (route.open === 'add') onAdd();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- showTab is a fresh closure every App render
  }, [enabled, signedIn, path, activeTab]);
}

// The tab to show on first render, before any effect runs.
export function initialTab() {
  const route = parseRoute(current);
  return route ? route.tab : 'dashboard';
}
