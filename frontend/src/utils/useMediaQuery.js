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
// The same layout on a screen with room for more tabs: a foldable open and upright.
export const useWidePhone = () => useMediaQuery('(min-width: 600px) and (max-width: 768px)');

// A touch screen that is wide but short, such as a foldable opened on its side: room for
// two binder pages, and none to spare above them.
export const useWideShortTouch = () => useMediaQuery('(min-width: 769px) and (min-height: 560px) and (max-height: 760px) and (orientation: landscape) and (pointer: coarse)');
