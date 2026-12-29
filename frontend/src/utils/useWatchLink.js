import { useEffect, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { useShownGames } from './currentGame';
import { useFx } from './useFx';
import { useT } from './i18n';
import { clearWatch, sendToWatch, watchAvailable } from './watchLink';

// Several changes in a row, such as a stack of scanned cards, are sent once.
const WAIT_MS = 3000;

// Keeps the Apple Watch app up to date (utils/watchLink.js): after a change to the
// cards, and whenever the app is opened again, which is when a new day's prices or a
// newly installed watch app are noticed.
export function useWatchLink(signedIn, statsTrigger) {
  const { t } = useT();
  const { currency, show } = useFx();
  const games = useShownGames();
  const [opened, setOpened] = useState(0);

  useEffect(() => {
    if (!watchAvailable()) return undefined;
    const listening = CapacitorApp.addListener('appStateChange', ({ isActive }) => { if (isActive) setOpened(n => n + 1); });
    return () => { listening.then(one => one.remove()); };
  }, []);

  useEffect(() => {
    if (!watchAvailable()) return undefined;
    if (!signedIn) {
      clearWatch().catch(() => { /* no watch */ });
      return undefined;
    }
    const stop = new AbortController();
    const timer = setTimeout(() => {
      sendToWatch({ currency, games, show, t, signal: stop.signal })
        .catch(() => { /* offline, or no watch: it keeps what it has, with its date */ });
    }, WAIT_MS);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [signedIn, statsTrigger, opened, currency, games, show, t]);
}
