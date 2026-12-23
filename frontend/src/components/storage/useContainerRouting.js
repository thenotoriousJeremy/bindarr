import { useEffect, useRef } from 'react';
import { useCurrentGame } from '../../utils/currentGame';
import { takesGame } from '../../utils/games';
import { fetchJson } from '../../utils/request';
import { useTabParam, setTabParam } from '../../utils/router';

// Which container is open: asked for by another tab, named in the URL, holding a
// card to locate, or simply the first one that takes the app's game.
export default function useContainerRouting({
  activeLocationId, setActiveLocationId, selectedLocationId, setSelectedLocationId, focusEntryId,
  locations, compartments, allCards, cardsReadRef, mobilePane, setMobilePane, setActivePageIndex,
  setActiveCompartmentId, setBinderActiveEntryId, unsortedCardsRef, unsortedGridRef,
}) {
  const focusNavRef = useRef(null); // focusEntryId already navigated to (run-once guard)
  const game = useCurrentGame();
  const first = locations.find(l => takesGame(l, game))?.id ?? null;

  useEffect(() => {
    if (selectedLocationId) {
      if (selectedLocationId === 'unsorted' || selectedLocationId === 'unassigned') {
        setActiveLocationId(null);
        setMobilePane('unsorted'); // deterministically show the Unsorted pane, not the focus effect's job
      } else {
        setActiveLocationId(selectedLocationId);
        setMobilePane('container');
      }
      setSelectedLocationId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLocationId]);

  // The open container is mirrored in the URL (/storage/:id) so a reload or a
  // link reopens it. Switching containers replaces the entry rather than
  // stacking one per container: Back leaves Storage. But one for another game takes the
  // app there (useAdoptGame in LocationManager), and Back returns to the one before.
  const routeLocationId = useTabParam('storage');
  const routedLocationRef = useRef(null);
  useEffect(() => {
    if (routeLocationId == null || String(activeLocationId) === routeLocationId) return;
    routedLocationRef.current = Number(routeLocationId);
    setActiveLocationId(Number(routeLocationId));
    setMobilePane('container');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeLocationId]);
  useEffect(() => {
    if (activeLocationId == null || String(activeLocationId) === routeLocationId) return;
    const next = locations.find(l => l.id === activeLocationId);
    setTabParam('storage', activeLocationId, { replace: !next || takesGame(next, game) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLocationId]);
  // A link to a container that is gone (or not yours) falls back to the first.
  // Only for ids the URL supplied: one just created is set before the list
  // reloads, and must not be taken for a dead link.
  useEffect(() => {
    if (activeLocationId != null && activeLocationId === routedLocationRef.current
      && locations.length > 0 && !locations.some(l => l.id === activeLocationId)) {
      setActiveLocationId(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setters and refs from the other hooks are stable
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
          if (data.location_id) {
            setActiveLocationId(data.location_id);
          } else {
            setActiveLocationId(null);
            setMobilePane('unsorted');
          }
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
      if (targetCard.location_id) {
        setActiveLocationId(targetCard.location_id);
      } else {
        setActiveLocationId(null);
        setMobilePane('unsorted');
      }
    }

    if (targetCard.location_id && targetCard.compartment_id && compartments.length > 0) {
      const compIdx = compartments.findIndex(c => c.id === targetCard.compartment_id);
      if (compIdx !== -1) {
        setActivePageIndex(compIdx);
        setActiveCompartmentId(targetCard.compartment_id);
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

  useEffect(() => {
    // If the storage tab is opened without a specific container URL (selectedLocationId is falsy),
    // and there are locations available, auto-select the first one.
    if (!selectedLocationId && !activeLocationId && !focusEntryId && mobilePane !== 'unsorted' && first !== null) {
      setActiveLocationId(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setters and refs from the other hooks are stable
  }, [first, selectedLocationId, activeLocationId, focusEntryId, mobilePane]);
}
