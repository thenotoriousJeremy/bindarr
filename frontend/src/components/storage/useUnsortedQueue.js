import { useState, useMemo, useRef } from 'react';
import { sortCardsByOrder } from '../../utils/cardSort';
import { useMultiSelect } from '../../utils/useMultiSelect';

// The Unsorted queue's own state: search, order, view and multi-select. Its names
// are UnsortedQueue's props.
export default function useUnsortedQueue({ allCards, selectedLoc, setsList, showToast, notifyChanged, refreshAll }) {
  const [unsortedSearch, setUnsortedSearch] = useState('');
  const [unsortedSort, setUnsortedSort] = useState('scanned-desc');
  const [unsortedViewMode, setUnsortedViewMode] = useState('grid'); // 'grid' | 'detail'
  const [unsortedBulkLocation, setUnsortedBulkLocation] = useState('');

  const {
    selectMode: unsortedSelectMode,
    setSelectMode: setUnsortedSelectMode,
    selectedIds: unsortedSelectedIds,
    setSelectedIds: setUnsortedSelectedIds,
    toggleSelect: toggleUnsortedSelect,
    clearSelection: clearUnsortedSelection,
    exitSelectMode: exitUnsortedSelectMode,
    pressHandlers: unsortedPressHandlers,
    longPressFired: unsortedLongPressFired,
    runBulk: runUnsortedBulk,
  } = useMultiSelect({
    showToast,
    onChanged: () => {
      notifyChanged();
      refreshAll();
    }
  });

  const unsortedCards = useMemo(() => {
    let cards = allCards.filter(c => !c.location_id && (
      c.name.toLowerCase().includes(unsortedSearch.toLowerCase()) ||
      (c.set_name || '').toLowerCase().includes(unsortedSearch.toLowerCase())
    ));
    return sortCardsByOrder([...cards], unsortedSort, selectedLoc?.foil_sorting, setsList);
  }, [allCards, unsortedSearch, unsortedSort, selectedLoc, setsList]);
  // For locating a card the windowed queue has not mounted (see the focus effect).
  const unsortedGridRef = useRef(null);
  const unsortedCardsRef = useRef(unsortedCards);
  unsortedCardsRef.current = unsortedCards;

  return {
  unsortedCards, unsortedGridRef, unsortedCardsRef, unsortedSearch, setUnsortedSearch,
  unsortedSort, setUnsortedSort, unsortedViewMode, setUnsortedViewMode, unsortedSelectMode,
  setUnsortedSelectMode, exitUnsortedSelectMode, unsortedSelectedIds, setUnsortedSelectedIds,
  toggleUnsortedSelect, clearUnsortedSelection, unsortedPressHandlers, unsortedLongPressFired,
  runUnsortedBulk, unsortedBulkLocation, setUnsortedBulkLocation,
  };
}
