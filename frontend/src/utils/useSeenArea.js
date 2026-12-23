import { useLayoutEffect } from 'react';

// The part of the page an on-screen keyboard leaves in sight, as --seen-top and
// --seen-h on `ref`'s element while `on`. A phone's browser does not make the page
// itself any smaller for one, so what is fixed to its bottom edge lies behind it.
// (Zoomed in by hand, the visible part is small for another reason, and is left alone.)
export function useSeenArea(ref, on) {
  useLayoutEffect(() => {
    const seen = window.visualViewport;
    const style = ref.current?.style;
    if (!on || !seen || !style) return undefined;
    const clear = () => { style.removeProperty('--seen-top'); style.removeProperty('--seen-h'); };
    const fit = () => {
      if (seen.scale > 1.01) { clear(); return; }
      style.setProperty('--seen-top', `${seen.offsetTop}px`);
      style.setProperty('--seen-h', `${seen.height}px`);
    };
    fit();
    seen.addEventListener('resize', fit);
    seen.addEventListener('scroll', fit);
    return () => {
      seen.removeEventListener('resize', fit);
      seen.removeEventListener('scroll', fit);
      clear();
    };
  }, [ref, on]);
}
