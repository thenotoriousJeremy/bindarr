import { useState, useEffect } from 'react';
import { useBackGuard } from '../../utils/useBackGuard';
import { fileAsShown } from '../../utils/pockets';
import { applyAllText } from '../../utils/storageQueries';
import { apiErrorText } from '../../utils/apiError';
import { ApiError, fetchJson, sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

// Filing Unsorted cards into the open container: the card-by-card walkthrough
// (also used to review a re-sort) and filing them all at once.
export default function useFiling({
  activeLocationId, setActiveLocationId, locations, selectedLoc, compartments, isBinderType,
  unsortedCards, setActivePageIndex, setActiveCompartmentId, setMobilePane, stopArranging,
  refreshAll, refreshCards, fetchLocations, notifyChanged, onUpdate, showToast,
}) {
  const { t } = useT();
  const [filingMode, setFilingMode] = useState(false);
  const [filingQueue, setFilingQueue] = useState([]);
  const [filingIndex, setFilingIndex] = useState(0);
  // Re-sort review reuses the filing UI, but the cards are already placed in the
  // DB by /resort — so "Placed" just advances instead of issuing a move.
  const [filingReadOnly, setFilingReadOnly] = useState(false);
  // Collapse the mobile filing bar to a slim strip so it stops covering the binder.
  const [filingBarCollapsed, setFilingBarCollapsed] = useState(false);

  // Back gesture exits filing mode. Declared HERE, after filingMode/filingReadOnly:
  // useBackGuard reads filingMode during render, so placing it above the useState
  // above would hit the temporal dead zone (crashes the whole view on mount).
  useBackGuard(filingMode, () => { setFilingMode(false); setFilingReadOnly(false); refreshAll(); });

  // The recommended slot for the card currently under review in filing mode —
  // drives the ghost preview shown in the container view.
  const currentRecSpot = filingMode ? (filingQueue[filingIndex]?.recommended || null) : null;
  const recCard = filingMode && filingQueue[filingIndex]?.recommended ? filingQueue[filingIndex].entry : null;

  useEffect(() => {
    if (filingMode && filingQueue[filingIndex]?.recommended) {
      const rec = filingQueue[filingIndex].recommended;
      // Filing is scoped to the open container, so rec.location_id normally
      // matches it. Guard anyway (re-sort review reuses this path) — switch,
      // then compartments reload and this effect reruns to snap to the slot.
      if (rec.location_id && rec.location_id !== activeLocationId) {
        setActiveLocationId(rec.location_id);
        return;
      }
      if (isBinderType) {
        const compIdx = compartments.findIndex(c => c.id === rec.compartment_id);
        if (compIdx !== -1) setActivePageIndex(compIdx);
      } else {
        setActiveCompartmentId(rec.compartment_id);
      }
      
      let attempts = 0;
      const tryScroll = () => {
        const el = document.getElementById('recommended-spot');
        if (el) {
          if (isBinderType) {
            el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
          }
          el.classList.remove('flash-highlight');
          void el.offsetWidth;
          el.classList.add('flash-highlight');
        } else if (attempts < 10) {
          attempts++;
          setTimeout(tryScroll, 100);
        }
      };
      tryScroll();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the setters are stable
  }, [filingMode, filingIndex, filingQueue, compartments, isBinderType, activeLocationId]);

  const handleApplyAll = async () => {
    if (!activeLocationId || unsortedCards.length === 0) return;
    const target = locations.find(l => l.id === activeLocationId);
    if (!window.confirm(t('loc.confirmAutoFile', { count: unsortedCards.length, name: target?.name }))) return;
    try {
      const { data } = await sendJson(`/api/locations/${activeLocationId}/apply-all`, 'POST', { entry_ids: unsortedCards.map(c => c.entry_id) });
      showToast(applyAllText(t, data));
      await refreshAll();
      notifyChanged();
    } catch (err) {
      if (!(err instanceof ApiError)) console.error(err);
      showToast(err instanceof ApiError ? apiErrorText(t, err.body, 'loc.errFileBatch') : t('loc.errFileBatch'));
    }
  };

  const startFilingMode = async () => {
    if (unsortedCards.length === 0 || !activeLocationId) return;
    const target = locations.find(l => l.id === activeLocationId);
    try {
      // Scope the walkthrough to the open container only — file just the cards
      // that fit its rules and capacity; the rest stay in the Unsorted queue.
      const { data } = await sendJson(`/api/locations/${activeLocationId}/recommend-batch`, 'POST', { entry_ids: unsortedCards.map(c => c.entry_id) });
      const placeable = data.filter(d => d.recommended);
      const noRoom = data.filter(d => !d.recommended);

      if (placeable.length === 0) {
        showToast(t('loc.filingNoFit', { name: target?.name, count: noRoom.length }));
        return;
      }

      setFilingQueue(placeable);
      setFilingIndex(0);
      setFilingMode(true);
      setMobilePane('container'); // keep the binder visible on mobile; guide is the pinned bar
      stopArranging();
      if (noRoom.length > 0) {
        showToast(t('loc.filingStarted', { count: placeable.length, name: target?.name, left: noRoom.length }));
      }
    } catch (err) {
      console.error(err);
      showToast(t(err instanceof ApiError ? 'loc.errFilingMode' : 'loc.errFilingModeGeneric'));
    }
  };

  // Advance the walkthrough one card; end it when past the last card.
  const advanceFiling = () => {
    if (filingIndex < filingQueue.length - 1) {
      setFilingIndex(filingIndex + 1);
    } else {
      showToast(t(filingReadOnly ? 'loc.resortComplete' : 'loc.filingComplete'));
      setFilingMode(false);
      setFilingReadOnly(false);
      onUpdate();
    }
  };

  // Snap the container view to a recommendation's slot and flash it. Shared by
  // the desktop guide card and the mobile filing bar.
  const locateRecommendedSpot = (rec) => {
    if (!rec) return;
    if (rec.location_id && rec.location_id !== activeLocationId) setActiveLocationId(rec.location_id);
    if (isBinderType) {
      const compIdx = compartments.findIndex(c => c.id === rec.compartment_id);
      if (compIdx !== -1) setActivePageIndex(compIdx);
    } else {
      setActiveCompartmentId(rec.compartment_id);
    }
    let attempts = 0;
    const tryScroll = () => {
      const el = document.getElementById('recommended-spot');
      if (el) {
        if (isBinderType) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        el.click(); // Rotates coverflow in Box view
        el.classList.remove('flash-highlight');
        void el.offsetWidth;
        el.classList.add('flash-highlight');
      } else if (attempts < 10) {
        attempts++;
        setTimeout(tryScroll, 100);
      }
    };
    tryScroll();
  };

  const handleFilingPlaced = async (entryId, locationId, compartmentId, position) => {
    // Re-sort review: the DB already reflects this placement, just advance.
    if (filingReadOnly) { advanceFiling(); return; }
    try {
      const rec = { location_id: locationId, compartment_id: compartmentId, position };
      // Filled up since the recommendation was made: the card stays unfiled.
      const filed = await fileAsShown(entryId, rec, locations.find(l => l.id === locationId));
      if (filed.container_full) showToast(t('loc.containerFull'));
      // Read back only the page or row it landed in (the server picks the
      // slot, and re-sorts that compartment), not the whole collection per card.
      const landed = !filed.container_full && filed.placement && filed.placement.compartment_id;
      if (landed) await Promise.all([refreshCards({ compartments: [landed], entries: [entryId] }), fetchLocations()]);
      else await refreshAll();
      advanceFiling();
    } catch (err) {
      console.error(err);
      showToast(t(err instanceof ApiError ? 'loc.errFileCard' : 'loc.errFileCardGeneric'));
    }
  };

  const startResort = async (skipConfirm = false) => {
    if (!selectedLoc) return;
    if (!skipConfirm && !window.confirm(t('loc.confirmResort', { name: selectedLoc.name }))) return;
    try {
      const { data } = await fetchJson(`/api/locations/${selectedLoc.id}/resort`, { method: 'POST' });
      await refreshAll();
      if (!Array.isArray(data) || data.length === 0) { showToast(t('loc.nothingToResort')); return; }
      setFilingQueue(data);
      setFilingIndex(0);
      setFilingReadOnly(true);
      setFilingMode(true);
      setMobilePane('container'); // keep the binder visible on mobile; guide is the pinned bar
      setActiveLocationId(selectedLoc.id);
      showToast(t('loc.resorted'));
    } catch (err) {
      console.error(err);
      showToast(t(err instanceof ApiError ? 'loc.errResort' : 'loc.errResortGeneric'));
    }
  };

  return {
  filingMode, setFilingMode, filingQueue, setFilingQueue, filingIndex, filingReadOnly,
  setFilingReadOnly, filingBarCollapsed, setFilingBarCollapsed, currentRecSpot, recCard,
  handleApplyAll, startFilingMode, advanceFiling, locateRecommendedSpot, handleFilingPlaced,
  startResort,
  };
}
