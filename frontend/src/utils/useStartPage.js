import { useEffect, useRef } from 'react';
import { currentPath, initialTab, navigate } from './router';
import { routePath } from './routes';
import { hiddenTabs, isOpening } from './navTabs';
import { friendsStatus } from './friendsStatus';

// Where the app opens: on the friends feed for an account with Friends on, unless its tab
// is turned off, and on Home for the others. Only when it is opened or signed in to, at no
// address in particular: a link leads where it says, and pressing Home stays on Home, also
// when it is reloaded after that.
const FEED = routePath('friends');

// Whether this browser tab has opened on the feed before.
const BEFORE = 'bindarr_opened_feed';
const openedBefore = () => { try { return sessionStorage.getItem(BEFORE) === '1'; } catch { return true; } };
const opened = () => {
  try { return isOpening(performance.getEntriesByType('navigation')[0]?.type ?? 'navigate', openedBefore()); } catch { return true; }
};
const toFeed = () => {
  try { sessionStorage.setItem(BEFORE, '1'); } catch { /* storage blocked: a reload stays where it is */ }
  if (currentPath() === '/') navigate(FEED, { replace: true });
};

// The tab of the first render, by what was so last time: Home would flash by otherwise.
export function startTab(user) {
  if (opened() && friendsStatus.wasOn() && !hiddenTabs(user).includes('friends')) toFeed();
  return initialTab();
}

// The same once the server has said so, after signing in for instance. Not when that takes
// long, or somebody has begun to do something on Home.
const PATIENCE = 4000;

export function useStartPage(signedIn, wanted) {
  const due = useRef(opened());

  useEffect(() => {
    if (!signedIn) { due.current = true; return undefined; }
    const stop = () => { due.current = false; };
    const timer = setTimeout(stop, PATIENCE);
    window.addEventListener('pointerdown', stop);
    window.addEventListener('keydown', stop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn || !wanted || !due.current) return;
    due.current = false;
    toFeed();
  }, [signedIn, wanted]);
}
