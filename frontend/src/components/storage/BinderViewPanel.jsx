import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react';
import CompartmentView, { FocusedCardInfo } from '../CompartmentView';
import { binderSpread } from '../../utils/cardOptions';
import { useT } from '../../utils/i18n';
import './BinderPageNav.css';

// A binder's page layout: the pages to turn to above it, and the open page or spread with
// the focused card's details below. Page index, handlers and drag state all belong to
// LocationManager. `single` shows one page at a time, a phone always does.

export function BinderPageNav({ compartments, activePageIndex, setActivePageIndex, single, located }) {
  const { t } = useT();
  const total = compartments.length;
  const index = Math.min(activePageIndex, total - 1);
  // What is turned to at once: a page, or the two that face each other (page 1 has none).
  const stops = [];
  for (let i = 0; i < total; i += single || i === 0 ? 1 : 2) stops.push(i);
  const at = Math.max(0, stops.findLastIndex(i => i <= index));
  const text = (i) => {
    const pages = [i, ...(!single && i > 0 && i + 1 < total ? [i + 1] : [])];
    const names = pages.map(n => compartments[n].label).filter(Boolean).join(', ');
    const place = t(pages.length > 1 ? 'places.turnPages' : 'places.turnPage', { a: i + 1, b: i + 2, total });
    return names ? `${place}: ${names}` : place;
  };
  return (
    <div className="binder-page-nav">
      <button type="button" className="btn btn-secondary btn-icon-only" disabled={at <= 0} onClick={() => setActivePageIndex(stops[at - 1])} aria-label={t('places.pageBack')}><ArrowLeft size={18} aria-hidden="true" /></button>
      <select className="select-control" value={stops[at]} onChange={(e) => setActivePageIndex(Number(e.target.value))} aria-label={t('places.turnTo')}>
        {stops.map(i => <option key={compartments[i].id} value={i}>{text(i)}</option>)}
      </select>
      <button type="button" className="btn btn-secondary btn-icon-only" disabled={at >= stops.length - 1} onClick={() => setActivePageIndex(stops[at + 1])} aria-label={t('places.pageOn')}><ArrowRight size={18} aria-hidden="true" /></button>
      {located && <p className="binder-located"><MapPin size={18} aria-hidden="true" /> {located}</p>}
    </div>
  );
}

export default function BinderViewPanel({
  compartments, cardsByCompartment, cardsInActiveLocation, selectedLoc, locations, setsList, fade,
  single, activePageIndex, handleTouchStart, handleTouchEnd,
  handleAddCompartment, handleReorderCompartment, handleMoveCompartmentToBinder, handleRenameCompartment,
  handleSetCapacity, handleRemoveCompartment, handleToggleCompartmentLock, openCompartmentRules,
  openCard, handleDeleteCard, handleMoveCard,
  focusEntryId, storage, keptPockets, onKeptCard,
  moveMode, pickedEntryId, handlePickCard, handlePlaceSlot, dndEnabled, planned,
  binderActiveEntryId, setBinderActiveEntryId, artByPage,
  // The pages fill the screen, so the pressed card's details lie over them.
  spread = false,
}) {
  const { t } = useT();
  if (compartments.length === 0) return null;
  const pageProps = (c) => ({
    compartment: c,
    cards: cardsByCompartment.get(c.id) || [],
    fade,
    allowStacking: !!selectedLoc.allow_stacking,
    pageColumns: selectedLoc.page_columns,
    sortOrder: selectedLoc.sort_order,
    setsList,
    canRemove: compartments.length > 1,
    moveTargets: compartments,
    moveTargetLocations: locations.filter(loc => loc.id !== selectedLoc.id && loc.type === 'Binder' && !loc.locked),
    reorderTargets: compartments.filter(page => page.id !== c.id),
    onInsertBefore: () => handleAddCompartment({ before_id: c.id }),
    onInsertAfter: () => handleAddCompartment({ after_id: c.id }),
    onReorderBefore: (targetId) => handleReorderCompartment(c.id, { before_id: targetId }),
    onReorderAfter: (targetId) => handleReorderCompartment(c.id, { after_id: targetId }),
    onMoveToLocation: (targetLocationId) => handleMoveCompartmentToBinder(c.id, targetLocationId),
    onRename: (label) => handleRenameCompartment(c.id, label),
    onSetCapacity: (cap) => handleSetCapacity(c.id, cap),
    onRemove: () => handleRemoveCompartment(c.id),
    onToggleLock: () => handleToggleCompartmentLock(c.id, !c.locked),
    containerLocked: !!selectedLoc.locked,
    onCardClick: openCard,
    onDeleteCard: handleDeleteCard,
    onMoveCard: handleMoveCard,
    keptPockets: keptPockets.get(c.id) || null,
    onKeptCard,
    plans: planned.view.pages.get(c.id) || null,
    onPlanPocket: selectedLoc.sort_order === 'custom' && !selectedLoc.locked && !c.locked
      ? (compartmentId, pocket) => planned.setPicking({ compartmentId, pocket }) : null,
    onOpenPlan: planned.setOpened,
    focusEntryId,
    selectMode: storage.selectMode,
    selectedIds: storage.selectedIds,
    onCardLongPress: storage.arm,
    onCardToggle: storage.toggleSelect,
    onEditRules: openCompartmentRules,
    placementMode: moveMode,
    pickedEntryId,
    onPickCard: handlePickCard,
    onPlaceSlot: handlePlaceSlot,
    dropEnabled: dndEnabled,
    activeEntryId: binderActiveEntryId,
    onActiveEntryIdChange: setBinderActiveEntryId,
    hideFocusedCardInfo: true,
    artPockets: artByPage.get(c.id) || null
  });

  // A swipe turns the page, or the two. Cards are dragged with a mouse only (useCardMoves).
  const swipe = { onTouchStart: handleTouchStart, onTouchEnd: handleTouchEnd, style: { touchAction: 'pan-y' } };

  let binderPages;
  if (single) {
    const targetIdx = Math.min(activePageIndex, compartments.length - 1);
    const activePage = compartments[targetIdx];
    if (!activePage) return null;
    binderPages = (
      <div className="binder-page-container is-single" {...swipe}>
        <div className="glass-panel binder-page-left">
          <CompartmentView {...pageProps(activePage)} locationType={selectedLoc.type} />
        </div>
      </div>
    );
  } else {
    const { leftIdx, rightIdx } = binderSpread(Math.min(activePageIndex, compartments.length - 1));
    const left = leftIdx >= 0 ? compartments[leftIdx] : null;
    const right = compartments[rightIdx];

    // The missing half of an opening or closing spread keeps its side, so the page that
    // is there stays on its own.
    binderPages = (
      <div className="binder-page-container" {...swipe}>
        <div className={left ? 'glass-panel binder-page-left' : 'binder-no-page'}>
          {left && <CompartmentView {...pageProps(left)} locationType={selectedLoc.type} />}
        </div>
        <div className={right ? 'glass-panel binder-page-right' : 'binder-no-page'}>
          {right && <CompartmentView {...pageProps(right)} locationType={selectedLoc.type} />}
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {binderPages}
      {(() => {
        if (!binderActiveEntryId) return null;
        const activeCard = cardsInActiveLocation.find(c => c.entry_id === binderActiveEntryId);
        if (!activeCard) return null;
        const compCards = cardsByCompartment.get(activeCard.compartment_id) || [];
        const slotNumber = compCards.findIndex(c => c.entry_id === binderActiveEntryId) + 1;
        
        const moveSelect = selectedLoc.sort_order === 'custom' && compartments.length > 1 ? (
          <select
            className="select-control"
            value=""
            onChange={(e) => { if (e.target.value) handleMoveCard(activeCard.entry_id, parseInt(e.target.value, 10)); }}
            aria-label={t('pick.put')}
            style={{ fontSize: '0.65rem', padding: '0.15rem 0.3rem', width: '110px', flexShrink: 0 }}
          >
            <option value="">{t('pick.put')}</option>
            {compartments.filter(t => t.id !== activeCard.compartment_id).map(t => (
              <option key={t.id} value={t.id}>{t.display_label}</option>
            ))}
          </select>
        ) : null;
        
        return <FocusedCardInfo card={activeCard} slotNumber={slotNumber} moveSelect={moveSelect} onClose={spread ? () => setBinderActiveEntryId(null) : null} />;
      })()}
    </div>
  );
}
