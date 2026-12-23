import { useState, useMemo } from 'react';
import { sortCardsByOrder } from '../../utils/cardSort';
import { useIsShown } from '../../utils/currentGame';
import { LEGACY_GAME } from '../../utils/games';
import { useBinderArt } from '../../utils/useBinderArt';
import { isDeviceMode } from '../../apiBase';
import { artPocketsByPage } from '../../utils/binderArtGeometry';

// What the open container holds, arranged the way it is shown.
export default function useContainerContents({ allCards, activeLocationId, selectedLoc, isBinderType, compartments, setsList }) {
  const cardsByCompartment = useMemo(() => {
    const map = new Map();
    allCards.forEach(c => {
      if (!c.compartment_id) return;
      if (!map.has(c.compartment_id)) map.set(c.compartment_id, []);
      map.get(c.compartment_id).push(c);
    });
    // Display order must match the container's scheme so the digital layout
    // mirrors the physical binder/box (and the REC SPOT highlight, derived from
    // slot index, points at the right pocket). Custom = manual order, honored
    // via stored position. Structured schemes sort by the scheme directly, which
    // is robust even if stored positions drifted before a re-sort.
    const isCustom = !selectedLoc || selectedLoc.sort_order === 'custom';
    map.forEach(cards => {
      if (isCustom) cards.sort((a, b) => (a.position || 0) - (b.position || 0));
      else sortCardsByOrder(cards, selectedLoc.sort_order, selectedLoc.foil_sorting, setsList);
    });
    return map;
  }, [allCards, selectedLoc, setsList]);

  // Cards physically in the open container (any compartment).
  const cardsInActiveLocation = useMemo(
    () => allCards.filter(c => c.location_id === activeLocationId),
    [allCards, activeLocationId]
  );

  // Distinct values per filterable field from the cards Storage holds (the open
  // container's and Unsorted's, the ones a rule is being written for), so the
  // FilterBuilder value box suggests real options (e.g. subtypes like "Basic")
  // instead of only a hardcoded list. Of the app's game, like the sets it can name.
  const isShown = useIsShown();
  const setsShown = useMemo(() => setsList.filter(s => isShown(s.game || LEGACY_GAME)), [setsList, isShown]);
  const filterFieldOptions = useMemo(() => {
    const cards = allCards.filter(c => isShown(c.game || LEGACY_GAME));
    const uniq = (fn) => Array.from(new Set(cards.flatMap(fn).filter(v => v !== null && v !== undefined && v !== ''))).sort();
    return {
      name: uniq(c => [c.name]),
      supertype: uniq(c => [c.supertype]),
      types: uniq(c => c.types || []),
      subtypes: uniq(c => c.subtypes || []),
      color_identity: uniq(c => c.color_identity || []),
      cmc: uniq(c => [c.cmc]).sort((a, b) => a - b),
      set_name: uniq(c => [c.set_name]),
      set_id: uniq(c => [c.set_id]),
      rarity: uniq(c => [c.rarity]),
      printing: uniq(c => [c.printing]),
    };
  }, [allCards, isShown]);

  // Binder artwork (issue #104): decoration over empty pockets, never a card.
  // Server-only: the embedded phone backend has no sharp and no image store.
  const artworkAvailable = isBinderType && !isDeviceMode();
  const [artworkOpen, setArtworkOpen] = useState(false);
  const binderArt = useBinderArt(selectedLoc?.id, artworkAvailable);
  const artByPage = useMemo(() => {
    const byPage = artPocketsByPage({ layers: binderArt.layers, compartments, pageColumns: selectedLoc?.page_columns });
    for (const pockets of byPage.values()) {
      for (const [slot, piece] of pockets) {
        if (binderArt.srcs[piece.artworkId]) pockets.set(slot, { ...piece, src: binderArt.srcs[piece.artworkId] });
        else pockets.delete(slot);
      }
    }
    return byPage;
  }, [binderArt.layers, binderArt.srcs, compartments, selectedLoc?.page_columns]);

  return {
  cardsByCompartment, cardsInActiveLocation, setsShown, filterFieldOptions, artworkAvailable, artworkOpen,
  setArtworkOpen, binderArt, artByPage,
  };
}
