import { useCallback, useSyncExternalStore } from 'react';

// Whether a media query matches, kept up to date. Without a window (tests render on
// the server) nothing does.
export function useMediaQuery(query) {
  const subscribe = useCallback((fn) => {
    const list = window.matchMedia?.(query);
    list?.addEventListener('change', fn);
    return () => list?.removeEventListener('change', fn);
  }, [query]);
  return useSyncExternalStore(subscribe, () => !!window.matchMedia?.(query).matches, () => false);
}

// The width below which index.css lays the app out for a phone.
export const usePhone = () => useMediaQuery('(max-width: 768px)');
