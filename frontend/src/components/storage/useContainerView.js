import { useState, useEffect, useRef } from 'react';

// Which part of the open container is on screen: layout or all cards, the binder
// page, the box row, and on narrow screens which of the two panes.
export default function useContainerView({ compartments, isBinderType }) {
  const [containerViewModes, setContainerViewModes] = useState(() => ({
    box: localStorage.getItem('bindarr_container_view_box') === 'overview' ? 'overview' : 'layout',
    binder: localStorage.getItem('bindarr_container_view_binder') === 'overview' ? 'overview' : 'layout',
  }));
  // A box's cards side by side or to flip through; a binder's pages two at a time or one.
  const [boxLook, setBoxLook] = useState(() => (localStorage.getItem('bindarr_box_look') === 'flip' ? 'flip' : 'shelf'));
  const [onePage, setOnePage] = useState(() => localStorage.getItem('bindarr_binder_one_page') === '1');
  const keepBoxLook = (look) => { localStorage.setItem('bindarr_box_look', look); setBoxLook(look); };
  const keepOnePage = (one) => { localStorage.setItem('bindarr_binder_one_page', one ? '1' : '0'); setOnePage(one); };
  const [containerCardScale, setContainerCardScale] = useState(1);

  const [activePageIndex, setActivePageIndex] = useState(0);
  const [binderActiveEntryId, setBinderActiveEntryId] = useState(null);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  // Stacked = single-column layout (matches the 1024px CSS breakpoint). Below it,
  // the detail panel and Unsorted queue are shown one at a time via a segmented
  // toggle instead of stacked, so you don't scroll between them.
  const [isStacked, setIsStacked] = useState(window.innerWidth <= 1024);
  const [mobilePane, setMobilePane] = useState('container'); // 'container' | 'unsorted'
  // The cards not put away, beside the open container.
  const [pileOpen, setPileOpen] = useState(false);

  const containerKind = isBinderType ? 'binder' : 'box';
  const containerViewMode = containerViewModes[containerKind];
  const setContainerViewMode = (mode) => {
    localStorage.setItem(`bindarr_container_view_${containerKind}`, mode);
    setContainerViewModes(modes => ({ ...modes, [containerKind]: mode }));
  };

  const touchStartRef = useRef({ x: 0, y: 0 });

  const [activeCompartmentId, setActiveCompartmentId] = useState(null);

  // Box map and coverflow, kept in step: boxSeek asks the open row to centre a
  // slot (CompartmentView's seekTo), boxCursor is the slot it reports back.
  const [boxSeek, setBoxSeek] = useState(null);
  const [boxCursor, setBoxCursor] = useState(null);
  const seekNonce = useRef(0);
  const seekBox = (compartmentId, slot, { divider = false, entryId = null } = {}) => {
    seekNonce.current += 1;
    setActiveCompartmentId(compartmentId);
    setBoxSeek({ compartmentId, slot, divider, entryId, nonce: seekNonce.current });
  };

  const handleTouchStart = (e) => {
    if (!e.changedTouches || !e.changedTouches[0]) return;
    touchStartRef.current = {
      x: e.changedTouches[0].clientX,
      y: e.changedTouches[0].clientY
    };
  };

  const handleTouchEnd = (e) => {
    if (!e.changedTouches || !e.changedTouches[0]) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const diffX = touchStartRef.current.x - endX;
    const diffY = touchStartRef.current.y - endY;
    if (Math.abs(diffX) > 35 && Math.abs(diffX) > Math.abs(diffY)) {
      if (diffX > 0) {
        setActivePageIndex(prev => Math.min(compartments.length - 1, prev + 1));
      } else {
        setActivePageIndex(prev => Math.max(0, prev - 1));
      }
    }
  };

  useEffect(() => {
    const handleResize = () => { setIsMobile(window.innerWidth <= 768); setIsStacked(window.innerWidth <= 1024); };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // From the All cards overview back to the layout, at that row or page.
  const openCompartmentInLayout = (compartmentId) => {
    setContainerViewMode('layout');
    if (isBinderType) {
      const idx = compartments.findIndex(c => c.id === compartmentId);
      if (idx !== -1) setActivePageIndex(idx);
    } else {
      setActiveCompartmentId(compartmentId);
    }
  };

  return {
  containerViewMode, setContainerViewMode, boxLook, setBoxLook: keepBoxLook, onePage, setOnePage: keepOnePage,
  pileOpen, setPileOpen, containerCardScale, setContainerCardScale,
  activePageIndex, setActivePageIndex, binderActiveEntryId, setBinderActiveEntryId,
  activeCompartmentId, setActiveCompartmentId, boxSeek, setBoxSeek, boxCursor, setBoxCursor,
  seekBox, isMobile, isStacked, mobilePane, setMobilePane, handleTouchStart, handleTouchEnd,
  openCompartmentInLayout,
  };
}

// Keeps that position valid: a fresh start when another container is opened
// (`onContainerChange` resets what the other hooks hold for it), and a row and
// page that exist. Separate from the hook above because these effects have to run
// after the filing walkthrough's.
export function useViewResets({
  activeLocationId, compartments, view, onContainerChange,
}) {
  const {
    activeCompartmentId, setActiveCompartmentId, activePageIndex, setActivePageIndex,
    setBinderActiveEntryId, setBoxSeek, setBoxCursor,
  } = view;

  useEffect(() => {
    setActiveCompartmentId(null);
    setActivePageIndex(0);
    setBinderActiveEntryId(null);
    setBoxSeek(null);
    setBoxCursor(null);
    onContainerChange();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLocationId]);

  useEffect(() => {
    if (compartments.length > 0) {
      const exists = compartments.some(c => c.id === activeCompartmentId);
      if (!exists) {
        setActiveCompartmentId(compartments[0].id);
      }
    } else {
      setActiveCompartmentId(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the setters are stable
  }, [compartments, activeCompartmentId]);

  useEffect(() => {
    if (activePageIndex >= compartments.length && compartments.length > 0) {
      setActivePageIndex(compartments.length - 1);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the setters are stable
  }, [compartments.length, activePageIndex]);
}
