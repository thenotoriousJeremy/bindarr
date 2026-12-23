import { useState, useMemo, useRef } from 'react';
import { sortCardsByOrder } from '../../utils/cardSort';
import { useMultiSelect } from '../../utils/useMultiSelect';
import { useIsShown } from '../../utils/currentGame';
import { LEGACY_GAME } from '../../utils/games';

// The Unsorted queue's own state: search, order, view and multi-select. Its names
// are UnsortedQueue's props. It holds the cards of the game the app is in, and filing
// takes them from here.
export default function useUnsortedQueue({ allCards, selectedLoc, setsList, showToast, notifyChanged, refreshAll }) {
  const isShown = useIsShown();
  const [unsortedSearch, setUnsortedSearch] = useState('');
  const [unsortedSort, setUnsortedSort] = useState('scanned-desc');
  const [unsortedViewMode, setUnsortedViewMode] = useState('grid'); // 'grid' | 'detail'

  const unsortedPicks = useMultiSelect({
    showToast,
    onChanged: () => {
      notifyChanged();
      refreshAll();
    }
  });
  const {
    selectMode: unsortedSelectMode,
    setSelectMode: setUnsortedSelectMode,
    selectedIds: unsortedSelectedIds,
    setSelectedIds: setUnsortedSelectedIds,
    toggleSelect: toggleUnsortedSelect,
    exitSelectMode: exitUnsortedSelectMode,
    pressHandlers: unsortedPressHandlers,
    longPressFired: unsortedLongPressFired,
  } = unsortedPicks;

  const unsortedCards = useMemo(() => {
    let cards = allCards.filter(c => !c.location_id && isShown(c.game || LEGACY_GAME) && (
      c.name.toLowerCase().includes(unsortedSearch.toLowerCase()) ||
      (c.set_name || '').toLowerCase().includes(unsortedSearch.toLowerCase())
    ));
    return sortCardsByOrder([...cards], unsortedSort, selectedLoc?.foil_sorting, setsList);
  }, [allCards, isShown, unsortedSearch, unsortedSort, selectedLoc, setsList]);
  // The whole pile: what is picked stays picked while the search narrows what is shown.
  const unsortedPile = useMemo(() => allCards.filter(c => !c.location_id && isShown(c.game || LEGACY_GAME)), [allCards, isShown]);
  // For locating a card the windowed queue has not mounted (see the focus effect).
  const unsortedGridRef = useRef(null);
  const unsortedCardsRef = useRef(unsortedCards);
  unsortedCardsRef.current = unsortedCards;

  return {
  unsortedCards, unsortedPile, unsortedGridRef, unsortedCardsRef, unsortedSearch, setUnsortedSearch,
  unsortedSort, setUnsortedSort, unsortedViewMode, setUnsortedViewMode, unsortedSelectMode,
  setUnsortedSelectMode, exitUnsortedSelectMode, unsortedSelectedIds, setUnsortedSelectedIds,
  toggleUnsortedSelect, unsortedPicks, unsortedPressHandlers, unsortedLongPressFired,
  };
}
