import { useState, useEffect, useRef } from 'react';
import { createLatestLoader, createCardStore, readCardPatch, readShownCards, applyCardPatch, shownOnly } from '../../utils/storageQueries';
import { useShownTrigger } from '../../utils/useShownTrigger';

// What Storage reads from the server (containers, the open one's pages, the cards
// shown) and how it reads it again after a change.
export default function useStorageData({ activeLocationId, active, statsTrigger, onUpdate }) {
  const [locations, setLocations] = useState([]);
  const [compartments, setCompartments] = useState([]);
  const [allCards, setAllCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [setsList, setSetsList] = useState([]);

  // Latest-wins reads, one loader per kind (utils/storageQueries), and the
  // bookkeeping that lets a one-card action patch allCards instead of reading
  // the whole collection again.
  const [loaders] = useState(() => ({
    sets: createLatestLoader(),
    locations: createLatestLoader(),
    cards: createLatestLoader(),
    compartments: createLatestLoader(),
  }));
  const [cardStore] = useState(createCardStore);

  useEffect(() => {
    loaders.sets.load('/api/sets')
      .then(result => { if (Array.isArray(result.data)) setSetsList(result.data); })
      .catch(err => console.error(err));
  }, [loaders]);

  // This tab's own writes reload what they changed themselves, then tell App
  // (notifyChanged) so the other tabs refetch. The statsTrigger bump that comes
  // back here is skipped instead of downloading the collection a second time.
  const statsTriggerRef = useRef(statsTrigger);
  statsTriggerRef.current = statsTrigger;
  const ownTriggerRef = useRef(null);
  const notifyChanged = () => {
    ownTriggerRef.current = statsTriggerRef.current + 1;
    if (onUpdate) onUpdate();
  };

  const fetchLocations = async () => {
    try {
      const result = await loaders.locations.load('/api/locations');
      if ('data' in result) setLocations(result.data);
    } catch (err) { console.error(err); }
  };

  // The container open now, for reads that land after it changed.
  const activeLocationIdRef = useRef(activeLocationId);
  activeLocationIdRef.current = activeLocationId;

  // What Storage shows, and only that (DATA-18): every copy in no container,
  // for the Unsorted queue and its filing, and the open container's copies, in
  // slim rows. It used to read the whole collection with every column: 45 MB at
  // 20,000 copies. Another container's copies come in when it is opened (the
  // activeLocationId effect below), as a patch.
  const cardsReadRef = useRef(false);   // a whole read has landed
  const fetchAllCards = async () => {
    const stamp = cardStore.beginRead();
    try {
      const result = await loaders.cards.run(() => readShownCards(activeLocationIdRef.current));
      if ('data' in result) {
        cardsReadRef.current = true;
        setAllCards(shownOnly(cardStore.landRead(result.data, stamp), activeLocationIdRef.current));
      }
    } catch (err) {
      cardStore.failRead(stamp);
      console.error(err);
    }
  };

  // Latest wins, and only for the container still open: pages read for one
  // container must never land under another one opened meanwhile.
  const fetchCompartments = async (locId) => {
    if (!locId) { loaders.compartments.cancel(); setCompartments([]); return; }
    try {
      const result = await loaders.compartments.load(`/api/locations/${locId}/compartments`);
      if ('data' in result && locId === activeLocationIdRef.current) setCompartments(result.data);
    } catch (err) { console.error(err); }
  };

  const refreshAll = async () => {
    await Promise.all([fetchLocations(), fetchAllCards()]);
    if (activeLocationId) await fetchCompartments(activeLocationId);
  };

  // After a one-card action: read back only the compartments and entries it
  // touched and patch them into allCards, in the order the actions happened.
  // Opening another container is a patch too ({ container }). A failed read
  // falls back to reading everything.
  const patchChainRef = useRef(Promise.resolve());
  const refreshCards = (touched) => {
    const ticket = cardStore.issue();
    const read = readCardPatch(touched);
    const step = patchChainRef.current.then(() => read).then((patch) => {
      if (cardStore.accept(ticket, patch)) setAllCards(prev => shownOnly(applyCardPatch(prev, patch), activeLocationIdRef.current));
    });
    patchChainRef.current = step.catch(() => {});
    return step.catch((err) => { console.error(err); return fetchAllCards(); });
  };

  // statsTrigger as this tab should see it: held while the tab is hidden, so an
  // add on another tab does not download the whole collection behind the
  // user's back, and caught up once Storage is shown again.
  const shownTrigger = useShownTrigger(statsTrigger, active);
  useEffect(() => {
    const own = ownTriggerRef.current;
    ownTriggerRef.current = null;
    if (own !== null && shownTrigger === own) return; // this tab's own write, already reloaded
    (async () => {
      if (locations.length === 0 && allCards.length === 0) {
        setLoading(true);
      }
      await refreshAll();
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- length reads only gate the first-load spinner; adding them would loop on refetch
  }, [shownTrigger]);

  useEffect(() => {
    fetchCompartments(activeLocationId);
    // Its copies, in place of the last container's.
    refreshCards({ container: activeLocationId ?? null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new container; refreshAll covers each statsTrigger
  }, [activeLocationId]);

  return {
  locations, compartments, allCards, loading, setsList, notifyChanged, cardsReadRef,
  fetchLocations, fetchCompartments, refreshAll, refreshCards,
  };
}
