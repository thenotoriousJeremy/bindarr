import { useEffect, useRef } from 'react';
import { fetchJson } from '../../utils/request';

// Follows what other tabs ask of Storage: a container or the pile to open, a card to
// show where it lies. Those replace the address, so Back leads to the tab that asked.
export default function useContainerRouting({
  activeLocationId, setActiveLocationId, openLoose, ours, selectedLocationId, setSelectedLocationId, focusEntryId,
  locations, compartments, allCards, cardsReadRef, onPutAway, setActivePageIndex,
  setActiveCompartmentId, setBinderActiveEntryId, seekBox, unsortedCardsRef, unsortedGridRef,
}) {
  const focusNavRef = useRef(null); // focusEntryId already navigated to (run-once guard)

  useEffect(() => {
    if (!selectedLocationId) return;
    if (selectedLocationId === 'put-away') onPutAway();
    else if (selectedLocationId === 'unsorted' || selectedLocationId === 'unassigned') openLoose({ replace: true });
    else setActiveLocationId(selectedLocationId, { replace: true });
    setSelectedLocationId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [selectedLocationId]);

  // A link to a container that is gone (or not yours) shows all the places. One opened
  // from here before the list has it is no dead link until the list has had it.
  useEffect(() => {
    if (activeLocationId == null || !locations.length) return;
    if (locations.some(l => l.id === activeLocationId)) ours.current.delete(activeLocationId);
    else if (!ours.current.has(activeLocationId)) setActiveLocationId(null, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the setter and the ref are stable in what they do
  }, [locations, activeLocationId]);

  // A card to locate that Storage does not hold (it is in a container not open):
  // asked where it is, once per request, and its container opened, whose read
  // then brings it in for the snapping and scrolling below.
  const focusLookupRef = useRef(null);
  const focusScrollRef = useRef(null);
  useEffect(() => {
    // App clears the request when you leave this tab (the tab stays mounted), so
    // forget it here too: locating the same card again must navigate again.
    if (!focusEntryId) { focusNavRef.current = null; focusLookupRef.current = null; focusScrollRef.current = null; return; }
    const targetCard = allCards.find(c => (c.entry_id || c.id) === focusEntryId);
    if (!targetCard) {
      if (!cardsReadRef.current || focusLookupRef.current === focusEntryId || focusNavRef.current === focusEntryId) return;
      const wanted = focusEntryId;
      focusLookupRef.current = wanted;
      fetchJson(`/api/collection/${encodeURIComponent(wanted)}`)
        .then(({ data }) => {
          if (focusLookupRef.current !== wanted || focusNavRef.current === wanted || !data) return;
          focusNavRef.current = wanted;
          if (data.location_id) setActiveLocationId(data.location_id, { replace: true });
          else openLoose({ replace: true });
        })
        .catch(err => console.error(err));
      return;
    }

    // Navigate to the card's location ONCE per focus request. Reruns (compartments
    // reload when you open another container) must NOT re-apply this, or an
    // unsorted focus target would yank you back to Unsorted every time you open a
    // container. Compartment snapping is left to run on reruns so it can settle
    // once the target location's compartments finish loading.
    const firstForThisFocus = focusNavRef.current !== focusEntryId;
    if (firstForThisFocus) {
      focusNavRef.current = focusEntryId;
      if (targetCard.location_id) setActiveLocationId(targetCard.location_id, { replace: true });
      else openLoose({ replace: true });
    }

    if (targetCard.location_id && targetCard.compartment_id && compartments.length > 0) {
      const compIdx = compartments.findIndex(c => c.id === targetCard.compartment_id);
      if (compIdx !== -1) {
        setActivePageIndex(compIdx);
        setActiveCompartmentId(targetCard.compartment_id);
        seekBox(targetCard.compartment_id, null, { entryId: focusEntryId });
        setBinderActiveEntryId(targetCard.entry_id || targetCard.id);
      }
    }

    // Scrolled to once per request, when the card is first here (which, for one
    // asked about above, is a run after the navigation).
    if (focusScrollRef.current !== focusEntryId) {
      focusScrollRef.current = focusEntryId;
      let attempts = 0;
      const tryScroll = () => {
        const el = document.getElementById(`card-${focusEntryId}`) || document.querySelector(`.focus-flash`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        } else if (attempts < 15) {
          attempts++;
          // The Unsorted queue mounts only the rows in view, so the card may have
          // no element yet: scroll its row in, and the next attempt finds it.
          const idx = unsortedCardsRef.current.findIndex(c => c.entry_id === focusEntryId);
          if (idx !== -1 && unsortedGridRef.current) unsortedGridRef.current.scrollToIndex(idx);
          setTimeout(tryScroll, 100);
        }
      };
      tryScroll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setters and refs from the other hooks are stable
  }, [focusEntryId, allCards, compartments]);
}
