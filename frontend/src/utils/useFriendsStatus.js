import { useEffect, useSyncExternalStore } from 'react';
import { friendsStatus, showsTab } from './friendsStatus';
import { isOffline } from './offline';

const { subscribe, get } = friendsStatus;
const SECOND = 1000;

// The shared state of utils/friendsStatus.js.
export const useFriendsStatus = () => useSyncExternalStore(subscribe, get, get);

// App's half: keeps that state current while `account` is signed in. Asked once at the
// start, and from then on only for an account with Friends on, while the app is in front and
// online: every two minutes, or every half with the page `open`. App follows only what
// changes its tab bar, so a new number on the tab does not re-render all of it.
export function useFriendsWatch(account, open) {
  const there = useSyncExternalStore(subscribe, () => showsTab(get(), 'friends'), () => showsTab(get(), 'friends'));
  const on = useSyncExternalStore(subscribe, () => get().on, () => get().on);

  useEffect(() => {
    if (!account) return undefined;
    friendsStatus.check();
    return () => friendsStatus.reset();
  }, [account]);

  useEffect(() => {
    if (!account || !on) return undefined;
    const ask = () => {
      if (!document.hidden && !isOffline()) friendsStatus.check({ ifOlderThan: 20 * SECOND });
    };
    const timer = setInterval(ask, (open ? 30 : 120) * SECOND);
    document.addEventListener('visibilitychange', ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [account, on, open]);

  return { on, shows: (tab) => tab !== 'friends' || there };
}
