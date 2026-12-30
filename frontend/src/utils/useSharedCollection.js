import { useEffect } from 'react';
import { failureText } from './apiError';
import { useT } from './i18n';
import { isSuperseded, startAgain } from './session';
import { collectionOf, goToCollection, takeGoneNotice } from './sharedCollection';
import { showToast } from './toast';
import { useStableCallback } from './useStableCallback';

// App's part of utils/sharedCollection.js: the way to another collection, the way home
// when it is closed to them, and starting again when another tab has gone elsewhere.
export function useSharedCollection(user) {
  const { t } = useT();
  const go = useStableCallback(async (owner) => {
    try {
      await goToCollection(owner, user);
    } catch (err) {
      showToast(failureText(t, err, 'shared.errOpen'), { error: true });
    }
  });

  useEffect(() => {
    let leaving = false;
    // Every request in flight says it, and one trip home is enough.
    const goHome = async () => {
      if (leaving) return;
      leaving = true;
      try { await goToCollection(null, user, { gone: true }); } catch { leaving = false; }
    };
    const onStorage = (e) => { if (e.key === 'bindarr_token' && isSuperseded()) startAgain(); };
    window.addEventListener('bindarr_collection_gone', goHome);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('bindarr_collection_gone', goHome);
      window.removeEventListener('storage', onStorage);
    };
  }, [user]);

  useEffect(() => {
    const name = takeGoneNotice();
    if (name !== null) showToast(t('shared.gone', { name }));
  }, [t]);

  return { shared: collectionOf(user), go };
}
