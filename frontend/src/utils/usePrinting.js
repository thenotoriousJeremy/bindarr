import { useEffect, useRef, useState } from 'react';
import { fetchPrinting } from './fetchPrinting';
import { LatestRequest, isAbortError } from './request';
import { useStableCallback } from './useStableCallback';

// A card in the language its copy is to be recorded in: { shown, language, changeLanguage }.
// Another language swaps in that language's printing, where there is one. A card known only
// from a list (`incomplete`), or first asked for in another language, is looked up as this
// starts. `onShown(card, before)` comes with each printing that is shown.
export function usePrinting(card, start, onShown) {
  const [shown, setShown] = useState(card);
  const [language, setLanguage] = useState(start || card.language || 'English');
  const told = useStableCallback((localized) => onShown?.(localized, shown));
  // Picking German and then Japanese quickly must end on the Japanese printing.
  const requests = useRef(null);
  if (!requests.current) requests.current = new LatestRequest();

  const changeLanguage = async (next) => {
    setLanguage(next);
    const { signal, isLatest } = requests.current.begin();
    let localized = { ...shown, language: next };
    try {
      localized = await fetchPrinting(shown, next, { signal });
    } catch (e) {
      if (isAbortError(e)) return;
      console.warn('Could not switch to localized printing:', e);
    }
    if (!isLatest()) return;
    told(localized);
    setShown(localized);
  };
  useEffect(() => {
    const all = requests.current;
    if (card.incomplete || language !== (card.language || 'English')) changeLanguage(language);
    return () => all.cancel();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as it starts
  }, []);
  return { shown, language, changeLanguage };
}
