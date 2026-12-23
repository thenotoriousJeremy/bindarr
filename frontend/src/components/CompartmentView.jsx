import { useState, useRef, useCallback, useEffect } from 'react';
import { useDroppable, useDraggable } from '@dnd-kit/core';
import { getPrintingBadgeStyle, getPrintingBadgeLabel, getFoilOverlayClass } from '../utils/cardPrinting';
import { getCardRarityBorder, getRarityBadgeLabel, getRarityBadgeStyle } from '../utils/cardRarity';
import { priceText } from '../utils/formatPrice';
import { getSortCategories, changedCategories } from '../utils/sortCategories';
import { useFx } from '../utils/useFx';
import { isBinderType, conditionLabel } from '../utils/cardOptions';
import { displayName } from '../utils/languages';
import { useLongPress } from '../utils/useLongPress';
import { pageColumns as resolvePageColumns, layoutPockets } from '../utils/binderLayout';
import CardImage from './CardImage';
import BinderArtPiece from './BinderArtPiece';
import PageMenu from './storage/PageMenu';
import PageState from './storage/PageState';
import { useT } from '../utils/i18n';

const infoChipStyle = { fontSize: '0.6rem', fontWeight: 700, padding: '2px 6px', borderRadius: '4px', background: 'var(--surface-2)', color: 'var(--text-secondary)', whiteSpace: 'nowrap' };

// A binder pocket that accepts a dragged card. Two components, not one with a
// conditional hook: CompartmentView also renders inside CheckoutWizardModal,
// which has no DndContext above it, so the hook must not mount there at all.
function ActiveDroppable({ dropId, dropData, style, children, ...divProps }) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId, data: dropData });
  return (
    <div
      ref={setNodeRef}
      style={isOver ? { ...style, outline: '3px solid var(--accent-green)', outlineOffset: '2px' } : style}
      {...divProps}
    >
      {children}
    </div>
  );
}

// A pocket holding a card is BOTH: you can drop onto it and drag the card out of
// it, which is what makes re-filing possible at all — a card that can only be
// dragged in has to be tapped back out. One node, two hooks, refs composed by
// hand because dnd-kit has no combiner.
//
// The card rides along as `data` so the drag overlay can draw it without the
// container having to look the id up: the queue knows its own cards, but a card
// dragged out of a pocket is not in that list.
function ActiveDragDropPocket({ dropId, dropData, dragId, dragCard, style, children, ...divProps }) {
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: dropId, data: dropData });
  const { setNodeRef: setDragRef, attributes, listeners, isDragging } = useDraggable({ id: dragId, data: { card: dragCard } });
  return (
    <div
      ref={(node) => { setDropRef(node); setDragRef(node); }}
      style={{
        ...style,
        cursor: 'grab',
        ...(isDragging ? { opacity: 0.4 } : {}),
        ...(isOver && !isDragging ? { outline: '3px solid var(--accent-green)', outlineOffset: '2px' } : {}),
      }}
      {...attributes}
      {...listeners}
      {...divProps}
    >
      {children}
    </div>
  );
}

function DroppablePocket({ enabled, dropId, dropData, dragId, dragCard, children, ...divProps }) {
  if (!enabled) return <div {...divProps}>{children}</div>;
  if (dragId) {
    return (
      <ActiveDragDropPocket dropId={dropId} dropData={dropData} dragId={dragId} dragCard={dragCard} {...divProps}>
        {children}
      </ActiveDragDropPocket>
    );
  }
  return <ActiveDroppable dropId={dropId} dropData={dropData} {...divProps}>{children}</ActiveDroppable>;
}

function PrintingBadge({ printing }) {
  const { t } = useT();
  if (!printing || printing === 'Normal') return null;
  return (
    <div style={{
      position: 'absolute', top: '-4px', right: '-4px',
      fontSize: '0.55rem', fontWeight: 'bold',
      padding: '0.1rem 0.3rem', borderRadius: '4px',
      zIndex: 20, boxShadow: '0 2px 4px rgba(0,0,0,0.5)',
      ...getPrintingBadgeStyle(printing)
    }}>
      {getPrintingBadgeLabel(printing, t)}
    </div>
  );
}

// Detail banner for the currently focused card. Shared by the box coverflow and
// the binder grid so both surfaces describe a selection the same way.
export function FocusedCardInfo({ card, slotNumber, moveSelect = null }) {
  const { t } = useT();
  const { show } = useFx();
  if (!card) return null;
  const isEmpty = !!card.__empty;
  const isDivider = !!card.__divider;
  const isGhost = !!card.__ghost;

  return (
    <div className="focused-card-info-panel" style={{ marginTop: '0.5rem', height: '96px', overflow: 'hidden' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', background: 'var(--surface-2)', padding: '0.5rem 0.7rem', borderRadius: 'var(--radius-sm)', width: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: '0.85rem' }}>
              #{slotNumber || 1} | {isEmpty ? t('compartment.emptySlot') : isDivider ? (card.label || t('compartment.divider')) : isGhost ? t('compartment.recommendedSpot') : displayName(card)}
            </strong>
            <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
              {isEmpty ? t('compartment.emptySlotHint') : isDivider ? t('compartment.dividerHint') : isGhost ? t('compartment.ghostHint') : `${card.set_name || ''} ${card.number ? `• #${card.number}` : ''}`}
            </div>
          </div>
          {moveSelect}
        </div>

        {!isEmpty && !isDivider && !isGhost && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
            {card.rarity && (
              <span style={{ fontSize: '0.6rem', fontWeight: 800, padding: '2px 6px', borderRadius: '4px', textTransform: 'uppercase', letterSpacing: '0.03em', ...getRarityBadgeStyle(card.rarity) }}>
                {getRarityBadgeLabel(card.rarity)}
              </span>
            )}
            {card.printing && card.printing !== 'Normal' && (
              <span style={{ fontSize: '0.6rem', fontWeight: 800, padding: '2px 6px', borderRadius: '4px', ...getPrintingBadgeStyle(card.printing) }}>
                {getPrintingBadgeLabel(card.printing, t)}
              </span>
            )}
            {card.printing === 'Normal' && <span style={infoChipStyle}>{t('compartment.printingNormal')}</span>}
            {card.supertype && <span style={{ ...infoChipStyle, color: 'var(--text-strong)' }} title={t('compartment.supertype')}>{card.supertype}</span>}
            {(card.types || []).length > 0 && <span style={infoChipStyle} title={t('compartment.types')}>{card.types.join(' / ')}</span>}
            {(card.subtypes || []).length > 0 && <span style={infoChipStyle} title={t('compartment.subtypes')}>{card.subtypes.join(' / ')}</span>}
            {card.condition && <span style={infoChipStyle}>{conditionLabel(t, card.condition)}</span>}
            {card.language && card.language !== 'English' && <span style={infoChipStyle}>{card.language}</span>}
            {card.quantity > 1 && <span style={{ ...infoChipStyle, color: 'var(--text-strong)' }}>x{card.quantity}</span>}
            {card.price_trend > 0 && (
              <span style={{ ...infoChipStyle, color: 'var(--accent-yellow)', marginLeft: 'auto' }}>
                {t('compartment.value', { price: show(card.price_trend, card.price_currency).text })}
              </span>
            )}
            {card.purchase_price > 0 && <span style={infoChipStyle}>{t('compartment.paid', { price: priceText(card.purchase_price) })}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export default function CompartmentView({
  compartment,
  cards = [],
  locationType,
  // Container has allow_stacking: every copy of a card shares one pocket instead
  // of taking one each. See stackPocketCards in utils/stackTiles.
  allowStacking = false,
  // Binder's locations.page_columns: pockets per row on a binder page. null is
  // automatic, worked out from the page's capacity (see utils/binderLayout).
  pageColumns = null,
  sortOrder = 'custom',
  setsList = [],
  highlightPositions = [], // Array of positions to highlight (1-indexed)
  highlightEntryIds = [], // Cards to highlight by entry_id (exact, packing-independent)
  targetActiveIndex = null,
  onCardClick = null,
  pulledEntryIds = [], // pull-mode: cards already pulled (show the checkout banner)
  pullMode = false, // single click fires onCardClick directly (no select-first)

  // Lifted state for binder active card
  activeEntryId = undefined,
  onActiveEntryIdChange = null,
  hideFocusedCardInfo = false,

  // Storage Management Props (can be omitted for read-only view). A binder page
  // with onRename gets a header; a box row's header is BoxViewPanel's.
  onRename = null,
  onSetCapacity = null,
  onRemove = null,
  onInsertBefore = null,
  onInsertAfter = null,
  onReorderBefore = null,
  onReorderAfter = null,
  reorderTargets = [],
  onMoveToLocation = null,
  moveTargetLocations = [],
  onMoveCard = null,
  moveTargets = [],
  canRemove = false,
  recommendedSpot = null,
  focusEntryId = null,

  // Multi-select (optional; enabled when onCardLongPress is provided)
  selectMode = false,
  selectedIds = null,
  onCardLongPress = null,
  onCardToggle = null,

  // Per-compartment filing rules editor (optional)
  onEditRules = null,

  // Lock toggle (optional): a locked row/page is skipped by auto-filing.
  onToggleLock = null,
  // When the whole container is locked, every row/page is skipped regardless of
  // its own lock. Shows the per-row toggle as effectively-locked and disabled.
  containerLocked = false,

  // Manual tap-to-place ("Arrange"). placementMode arms it; a picked card is
  // placed/swapped when a slot is tapped. onPlaceSlot(compartmentId, slot,
  // occupantEntryId|null); onPickCard(entryId).
  placementMode = false,
  pickedEntryId = null,
  onPickCard = null,
  onPlaceSlot = null,

  // Drag-and-drop filing: makes every pocket on this page a drop target for a
  // card dragged from elsewhere. Requires a DndContext above this component —
  // LocationManager provides one; nothing else that renders this view does.
  dropEnabled = false,

  // Box map (boxes only). seekTo = { compartmentId, slot, divider, nonce } asks
  // the coverflow to centre a 0-based slot of this row; `divider` lands on the
  // divider card in front of it instead, and a new nonce repeats a request.
  // onActiveSlotChange(compartmentId, slot) reports the slot it centres, so the
  // map follows arrow keys, swipes and the wheel as well as its own seeks.
  seekTo = null,
  onActiveSlotChange = null,

  // Binder artwork (binders only): Map of 0-based pocket index to
  // { src, style } for the pockets that show a picture. A card filed in such a
  // pocket still shows as the card; only an empty pocket shows the artwork.
  artPockets = null,
  // How much of a card shows, 0 to 1: one of another game than the app's is faint, and
  // comes forward while it is the one picked.
  fade = null
}) {
  const { t } = useT();
  const opacityOf = (card, picked) => (fade ? Math.max(fade(card), picked ? 0.55 : 0) : 1);
  const isBinder = isBinderType(locationType);
  const isSelected = (entryId) => !!(selectedIds && selectedIds.has(entryId));
  const highlightSet = new Set(highlightEntryIds);
  const pulledSet = new Set(pulledEntryIds);
  // Pull mode: cards that aren't part of this pull (neither to-pull nor pulled)
  // are context only — greyed out and inert.
  const isGrey = (id) => pullMode && !highlightSet.has(id) && !pulledSet.has(id);
  // The stamp on a card taken out for a deck: pulled (in a pull), some copies
  // out, or every copy in play.
  const outLabel = (card) => (pullMode ? t('compartment.pulled')
    : card.checked_out_qty < card.quantity ? t('compartment.partlyOut', { out: card.checked_out_qty, total: card.quantity })
      : t('deck.inPlayShort'));

  // Long-press arms selection (shared gesture, mirrors CopyList). Coexists
  // with the swipe/coverflow touch handlers because a >10px move cancels it. A
  // null onCardLongPress disables arming (selection is optional here).
  const { handlers: pressHandlers, fired: longPressFired } = useLongPress(onCardLongPress);
  // Returns true if the click was consumed by selection (caller should stop).
  const handleSelectClick = (entryId) => {
    if (longPressFired.current) { longPressFired.current = false; return true; }
    if (selectMode) { onCardToggle && onCardToggle(entryId); return true; }
    return false;
  };
  const selectedOutline = { outline: '3px solid var(--accent-blue)', outlineOffset: '1px' };

  const recIdx = recommendedSpot ? recommendedSpot.index : -1;
  const cardsWithGhost = [...cards];
  if (recIdx >= 0) {
    while (cardsWithGhost.length < recIdx) cardsWithGhost.push(null);
    cardsWithGhost.splice(recIdx, 0, {
      __ghost: true,
      ...(recommendedSpot.card || {}),
      image_url: recommendedSpot.image_url,
      name: recommendedSpot.name,
      set_name: recommendedSpot.set_name
    });
  }

  // --- Box Coverflow State ---
  const slotCountBox = Math.max(compartment?.capacity || 1, cardsWithGhost.length);
  const filledCardsBox = Array.from({ length: slotCountBox }, (_, i) => cardsWithGhost[i] || null);
  
  const initialActiveIndex = highlightPositions.length > 0 
    ? Math.max(0, highlightPositions[0] - 1) 
    : 0;
    
  const [coverflowActiveIndex, setCoverflowActiveIndex] = useState(0);
  const lastTargetActiveRef = useRef(null);
  const totalCardsRef = useRef(0);

  const touchStartRef = useRef({ x: 0, y: 0 });
  const lastWheelTimeRef = useRef(0);
  const isDraggingRef = useRef(false);
  const dragStartXRef = useRef(0);
  // True when the last pointer gesture was a drag-scroll, so the trailing click
  // doesn't also open the card popup (drag to scroll would otherwise pop a modal).
  const draggedRef = useRef(false);

  const handleCoverflowTouchStart = (e) => {
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY
    };
  };

  const handleCoverflowTouchEnd = (e, totalCards) => {
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const diffX = touchStartRef.current.x - endX;
    const diffY = touchStartRef.current.y - endY;

    if (Math.abs(diffX) > 30 && Math.abs(diffX) > Math.abs(diffY)) {
      if (diffX > 0) {
        setCoverflowActiveIndex(prev => Math.min(totalCards - 1, prev + 1));
      } else {
        setCoverflowActiveIndex(prev => Math.max(0, prev - 1));
      }
    }
  };

  // Callback ref (not useEffect): the coverflow div is absent on first render
  // (cards load async, so an empty row renders first). A []-dep effect would bind
  // to a null ref and never re-run, leaving wheel-scroll dead on desktop. A
  // callback ref binds the non-passive wheel listener whenever the node mounts.
  // Non-passive is required so preventDefault can stop the page from scrolling.
  const wheelCleanup = useRef(null);
  const coverflowContainerRef = useCallback((el) => {
    if (wheelCleanup.current) { wheelCleanup.current(); wheelCleanup.current = null; }
    if (!el) return;

    const onWheel = (e) => {
      // Prevent browser vertical window scroll bouncing while scrolling through container box cards
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheelTimeRef.current < 75) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 8) return;

      const maxIdx = Math.max(0, totalCardsRef.current - 1);
      if (delta > 0) {
        setCoverflowActiveIndex(prev => Math.min(maxIdx, prev + 1));
        lastWheelTimeRef.current = now;
      } else if (delta < 0) {
        setCoverflowActiveIndex(prev => Math.max(0, prev - 1));
        lastWheelTimeRef.current = now;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    wheelCleanup.current = () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handleCoverflowMouseDown = (e) => {
    isDraggingRef.current = true;
    draggedRef.current = false;
    dragStartXRef.current = e.clientX;
    // Focus the coverflow so its arrow-key handler works. Nothing else focuses
    // this tabIndex=0 div on desktop, so keys were dead until now. preventScroll
    // stops the page from jumping to it.
    e.currentTarget.focus({ preventScroll: true });
  };

  const handleCoverflowMouseUp = (e, totalCards) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    const diff = dragStartXRef.current - e.clientX;
    if (diff > 35) { draggedRef.current = true; setCoverflowActiveIndex(prev => Math.min(totalCards - 1, prev + 1)); }
    else if (diff < -35) { draggedRef.current = true; setCoverflowActiveIndex(prev => Math.max(0, prev - 1)); }
  };

  const handleCoverflowKeyDown = (e, totalCards) => {
    if (['ArrowRight', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      setCoverflowActiveIndex(prev => Math.min(totalCards - 1, prev + 1));
    } else if (['ArrowLeft', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      setCoverflowActiveIndex(prev => Math.max(0, prev - 1));
    } else if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      // Keyboard stand-in for tapping the front card.
      const active = e.currentTarget.querySelector('.box-coverflow-card.active');
      if (active) { e.preventDefault(); active.click(); }
    }
  };

  // --- Binder Grid State ---
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState(compartment?.display_label || '');
  const [binderActiveEntryId, setBinderActiveEntryId] = useState(null);

  const currentActiveId = activeEntryId !== undefined ? activeEntryId : binderActiveEntryId;
  const setCurrentActiveId = (id) => {
    if (onActiveEntryIdChange) onActiveEntryIdChange(id);
    else setBinderActiveEntryId(id);
  };

  // --- Box map link ---
  // The coverflow's items are only known once the box branch below has built
  // them, so that branch leaves them here for these effects, which run after it.
  // Both set state on the next frame, never from inside the commit: an update
  // made there is still pending when a held arrow key or a fast wheel brings the
  // next step, React counts each of those as a nested update, and past 50 it
  // throws (error #185) and takes the page down.
  const renderedCardsRef = useRef([]);
  const activeSlotRef = useRef(null);
  const appliedSeekRef = useRef(null);
  const reportedSlotRef = useRef(null);
  const reportFrameRef = useRef(0);
  const seekFrameRef = useRef(0);
  useEffect(() => {
    if (!seekTo || seekTo.nonce === appliedSeekRef.current) return;
    if (!compartment || seekTo.compartmentId !== compartment.id) return;
    appliedSeekRef.current = seekTo.nonce;
    const items = renderedCardsRef.current;
    let idx = items.findIndex(c => !c.__divider && c.__slotNumber === seekTo.slot + 1);
    // Past the last card: the coverflow does not draw the empty tail of a row,
    // so the nearest thing to it is the last card.
    if (idx === -1) idx = items.length - 1;
    if (seekTo.divider) while (idx > 0 && items[idx - 1].__divider) idx--;
    if (idx < 0) return;
    cancelAnimationFrame(seekFrameRef.current);
    seekFrameRef.current = requestAnimationFrame(() => setCoverflowActiveIndex(idx));
  }, [seekTo, compartment]);
  useEffect(() => {
    if (!onActiveSlotChange || !compartment || isBinderType(locationType)) return;
    const report = `${compartment.id}:${activeSlotRef.current}`;
    if (reportedSlotRef.current === report) return;
    reportedSlotRef.current = report;
    const id = compartment.id;
    const slot = activeSlotRef.current;
    cancelAnimationFrame(reportFrameRef.current);
    reportFrameRef.current = requestAnimationFrame(() => onActiveSlotChange(id, slot));
  });
  useEffect(() => () => {
    cancelAnimationFrame(reportFrameRef.current);
    cancelAnimationFrame(seekFrameRef.current);
    reportedSlotRef.current = null;
    appliedSeekRef.current = null;
  }, []);

  if (!compartment) return null;

  if (isBinder) {
    const cols = resolvePageColumns(compartment.capacity, pageColumns);
    // Don't let the recommendation grow the page past capacity — that rendered a
    // phantom extra pocket (a 10th slot on a full 9-card page). Filing into a full
    // page shifts the others; the displaced last card moves to the next page.
    const pockets = layoutPockets(cards, compartment.capacity, allowStacking);

    if (recommendedSpot && recommendedSpot.index >= 0) {
      const recIdx = Math.min(recommendedSpot.index, pockets.length - 1);
      const ghostObj = {
        __ghost: true,
        // Spread the card first so the ghost preview can resolve contributed art
        // and the right game's card back, same as the grid ghost above.
        ...(recommendedSpot.card || {}),
        image_url: recommendedSpot.image_url,
        name: recommendedSpot.name,
        set_name: recommendedSpot.set_name
      };
      if (!pockets[recIdx]) {
        pockets[recIdx] = ghostObj;
      } else {
        // Occupied: insert and shift the rest down, but keep the page at its slot
        // count — the card pushed off the end belongs to the next page.
        const cap = pockets.length;
        pockets.splice(recIdx, 0, ghostObj);
        if (pockets.length > cap) pockets.length = cap;
      }
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', height: '100%' }}>
        {onRename && (
          <div className="row-flash page-header">
            {editingLabel ? (
              <input
                autoFocus
                className="input-control"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={() => { if (editingLabel) { setEditingLabel(false); onRename(labelDraft); } }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { setEditingLabel(false); onRename(labelDraft); }
                  else if (e.key === 'Escape') { e.preventDefault(); setEditingLabel(false); }
                }}
                style={{ padding: '0.15rem 0.4rem', fontSize: '0.75rem', width: '110px' }}
              />
            ) : (
              <strong onDoubleClick={() => { setLabelDraft(compartment.label || ''); setEditingLabel(true); }} title={t('compartment.renameHint')} style={{ cursor: 'pointer', fontSize: '0.8rem' }}>
                {compartment.display_label}
              </strong>
            )}
            
            {(compartment.assignedFilters || []).length > 0 && (
              <span title={t('compartment.assignedCatsHint')} style={{ fontSize: '0.55rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {compartment.assignedFilters.length === 1 ? compartment.assignedFilters[0] : t('compartment.catsCount', { count: compartment.assignedFilters.length })}
              </span>
            )}

            <PageState compartment={compartment} containerLocked={containerLocked} />
            <PageMenu
              compartment={compartment}
              containerLocked={containerLocked}
              canRemove={canRemove}
              reorderTargets={reorderTargets}
              moveTargetLocations={moveTargetLocations}
              onInsertBefore={onInsertBefore}
              onInsertAfter={onInsertAfter}
              onRename={() => { setLabelDraft(compartment.label || ''); setEditingLabel(true); }}
              onEditRules={onEditRules}
              onSetCapacity={onSetCapacity}
              onToggleLock={onToggleLock}
              onReorderBefore={onReorderBefore}
              onReorderAfter={onReorderAfter}
              onMoveToLocation={onMoveToLocation}
              onRemove={onRemove}
            />
          </div>
        )}
        
        <div className="binder-pocket-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
          {(() => {
            let lastNonGhostCats = [];
            return pockets.map((card, i) => {
              const pos = i + 1;
              const cats = card && card.__ghost ? [] : getSortCategories(card, sortOrder, setsList);
              const newDividers = changedCategories(cats, lastNonGhostCats);
              if (cats.length > 0) lastNonGhostCats = cats;

              const categoryStart = newDividers.length > 0;
              const isHighlighted = highlightPositions.includes(pos);
              const isTarget = isHighlighted || (card && !card.__ghost && highlightSet.has(card.entry_id));

              if (card && card.__ghost) {
                return (
                  <div key={`ghost-${i}`} id="recommended-spot" className={`binder-pocket recommended-ghost ${categoryStart ? 'set-start' : ''}`}>
                    <CardImage card={card} loading="lazy" decoding="async" style={{ opacity: 0.85 }} />
                    <div className="rec-ghost-label">Slot {pos}</div>
                    {newDividers.length > 0 && (
                      <div style={{ position: 'absolute', top: 0, left: 0, transform: 'translateY(-100%)', display: 'flex', flexDirection: 'column', gap: '2px', paddingBottom: '2px', zIndex: 20 }}>
                        {newDividers.map((div, dIdx) => (
                          <div key={dIdx} className="set-divider-label" title={div.label} style={{ position: 'relative', top: 'auto', left: 'auto', backgroundColor: div.color }}>{div.label}</div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }
              return card ? (
                <DroppablePocket
                  enabled={dropEnabled}
                  dropId={`pocket-${compartment.id}-${pos}`}
                  dropData={{ compartmentId: compartment.id, slot: pos, occupantEntryId: card.entry_id || null }}
                  dragId={card.entry_id || null}
                  dragCard={card}
                  key={card.entry_id || `slot-${i}`}
                  id={card.entry_id ? `card-${card.entry_id}` : undefined}
                  className={`binder-pocket ${categoryStart ? 'set-start' : ''} ${card.entry_id === focusEntryId ? 'focus-flash' : ''}`}
                  style={{
                    ...getCardRarityBorder(card.rarity),
                    ...(isTarget ? {
                      border: '2.5px solid var(--accent-green)',
                      boxShadow: '0 0 15px var(--accent-green-glow), inset 0 0 20px var(--accent-green-glow)'
                    } : {}),
                    ...(card.entry_id === currentActiveId ? { border: '2.5px solid var(--accent-yellow)', boxShadow: '0 0 10px rgba(250,204,21,0.5)' } : {}),
                    ...(isSelected(card.entry_id) ? selectedOutline : {}),
                    ...(placementMode && pickedEntryId === card.entry_id ? selectedOutline : {}),
                    opacity: opacityOf(card, card.entry_id === currentActiveId || isSelected(card.entry_id) || pickedEntryId === card.entry_id),
                    ...(isGrey(card.entry_id) ? { opacity: 0.3, filter: 'grayscale(1) brightness(0.5)' } : {})
                  }}
                  {...pressHandlers(card.entry_id)}
                  onClick={() => {
                    if (placementMode) {
                      if (pickedEntryId && pickedEntryId !== card.entry_id) onPlaceSlot(compartment.id, pos, card.entry_id);
                      else onPickCard(card.entry_id);
                      return;
                    }
                    if (handleSelectClick(card.entry_id)) return;
                    if (pullMode) {
                      // Only cards that belong to this pull are actionable.
                      if (onCardClick && (highlightSet.has(card.entry_id) || pulledSet.has(card.entry_id))) onCardClick(card);
                      return;
                    }
                    if (card.entry_id === currentActiveId) onCardClick && onCardClick(card);
                    else setCurrentActiveId(card.entry_id);
                  }}
                >
                  <CardImage card={card} alt={displayName(card)} title={displayName(card)} loading="lazy" decoding="async" />
                  {getFoilOverlayClass(card.printing) && <div className={getFoilOverlayClass(card.printing)} style={{ borderRadius: '4px' }} />}
                  <PrintingBadge printing={card.printing} />
                  {allowStacking && card.quantity > 1 && (
                    <span title={t('compartment.stackedHere', { count: card.quantity })} style={{ position: 'absolute', bottom: '3px', left: '3px', zIndex: 24, fontSize: '0.6rem', fontWeight: 900, padding: '1px 4px', borderRadius: '4px', background: 'rgba(0,0,0,0.75)', border: '1px solid var(--border-glass-hover)', color: 'var(--text-strong)' }}>
                      &times;{card.quantity}
                    </span>
                  )}
                  {(pullMode ? pulledSet.has(card.entry_id) : card.checked_out_qty > 0) && (
                    <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.62)', borderRadius: '4px', zIndex: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                      <span style={{ fontSize: '0.5rem', fontWeight: 900, letterSpacing: '0.04em', color: 'var(--text-on-accent)', background: 'var(--accent-red)', padding: '2px 5px', borderRadius: '4px', transform: 'rotate(-8deg)', textTransform: 'uppercase' }}>
                        {outLabel(card)}
                      </span>
                    </div>
                  )}
                  {selectMode && (
                    <div style={{ position: 'absolute', top: '3px', left: '3px', zIndex: 25, width: '18px', height: '18px', borderRadius: '50%', background: isSelected(card.entry_id) ? 'var(--accent-blue)' : 'rgba(0,0,0,0.6)', border: '2px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-strong)', fontSize: '0.65rem', fontWeight: 900 }}>{isSelected(card.entry_id) ? '✓' : ''}</div>
                  )}
                  {newDividers.length > 0 && (
                    <div style={{ position: 'absolute', top: 0, left: 0, transform: 'translateY(-100%)', display: 'flex', flexDirection: 'column', gap: '2px', paddingBottom: '2px', zIndex: 20 }}>
                      {newDividers.map((div, dIdx) => (
                        <div key={dIdx} className="set-divider-label" title={div.label} style={{ position: 'relative', top: 'auto', left: 'auto', backgroundColor: div.color }}>{div.label}</div>
                      ))}
                    </div>
                  )}

                  {isTarget && (
                    <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', background: 'var(--accent-green)', color: 'var(--on-green)', width: '30px', height: '30px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: '1rem', boxShadow: '0 4px 10px rgba(0,0,0,0.5)' }}>✓</div>
                  )}
                </DroppablePocket>
              ) : (
                <DroppablePocket
                  enabled={dropEnabled}
                  dropId={`pocket-${compartment.id}-${pos}`}
                  dropData={{ compartmentId: compartment.id, slot: pos, occupantEntryId: null }}
                  key={`empty-${i}`}
                  className={`binder-pocket empty ${artPockets?.get(i) ? 'has-art' : ''}`}
                  onClick={placementMode && pickedEntryId ? () => onPlaceSlot(compartment.id, pos, null) : undefined}
                  style={{
                    ...(isTarget ? { borderColor: 'var(--accent-green)', background: 'rgba(34,197,94,0.1)' } : {}),
                    ...(placementMode && pickedEntryId ? { cursor: 'pointer', borderColor: 'var(--accent-blue)', background: 'var(--surface-2)' } : {})
                  }}
                >
                  {artPockets?.get(i)
                    ? <BinderArtPiece src={artPockets.get(i).src} style={artPockets.get(i).style} />
                    : <span className="slot-number">{pos}</span>}
                  {isTarget && (
                    <div style={{ color: 'var(--accent-green)', fontWeight: 'bold', fontSize: '0.8rem', marginTop: '0.5rem' }}>{t('compartment.pull')}</div>
                  )}
                  {placementMode && pickedEntryId && !isTarget && (
                    <div style={{ color: 'var(--accent-blue)', fontWeight: 'bold', fontSize: '0.7rem', marginTop: '0.4rem' }}>{t('compartment.place')}</div>
                  )}
                </DroppablePocket>
              );
            })})()}
        </div>

        {(() => {
          if (hideFocusedCardInfo) return null;
          const activeCard = cards.find(c => c.entry_id === currentActiveId);
          if (!activeCard) return null;
          const slotNumber = pockets.findIndex(p => p && p.entry_id === currentActiveId) + 1;
          const moveSelect = sortOrder === 'custom' && moveTargets.length > 1 && onMoveCard ? (
            <select
              className="select-control"
              value=""
              onChange={(e) => { if (e.target.value) onMoveCard(activeCard.entry_id, parseInt(e.target.value, 10)); }}
              style={{ fontSize: '0.65rem', padding: '0.15rem 0.3rem', width: '110px', flexShrink: 0 }}
            >
              <option value="">{t('compartment.moveTo')}</option>
              {moveTargets.filter(t => t.id !== compartment.id).map(t => (
                <option key={t.id} value={t.id}>{t.display_label}</option>
              ))}
            </select>
          ) : null;
          return <FocusedCardInfo card={activeCard} slotNumber={slotNumber} moveSelect={moveSelect} />;
        })()}
      </div>
    );
  } else {
    // --- Box Coverflow Rendering ---
    const renderedCards = [];
    let slotCounter = 1;
    
    let lastFilledIdx = -1;
    for (let i = filledCardsBox.length - 1; i >= 0; i--) {
      if (filledCardsBox[i]) {
        lastFilledIdx = i;
        break;
      }
    }
    
    const highestTargetIdx = highlightPositions.length > 0 ? Math.max(...highlightPositions) - 1 : -1;
    // While arranging, expose one trailing empty slot so a picked card can be
    // dropped at the end of the row (not just inserted before an existing card).
    const arrangePad = placementMode && pickedEntryId ? 1 : 0;
    const renderLimit = Math.min(slotCountBox - 1, Math.max(lastFilledIdx, highestTargetIdx) + arrangePad);

    let currentCats = [];
    for (let i = 0; i <= renderLimit; i++) {
      const card = filledCardsBox[i];
      if (card) {
        if (card.__ghost) {
          // Ghost cards don't have full metadata (price, type, etc.) and aren't 
          // permanently in the compartment, so they shouldn't trigger dividers.
          renderedCards.push({ ...card, __slotNumber: slotCounter });
        } else {
          const cats = getSortCategories(card, sortOrder, setsList);
          const newDividers = changedCategories(cats, currentCats);
          newDividers.forEach(div => {
            renderedCards.push({
              __divider: true,
              entry_id: `div-${card.entry_id || i}-${div.field}-${div.label}`,
              label: div.label,
              color: div.color
            });
          });
          if (newDividers.length > 0) currentCats = cats;
          renderedCards.push({ ...card, __slotNumber: slotCounter });
        }
      } else {
        renderedCards.push({
          __empty: true,
          __slotNumber: slotCounter,
          entry_id: `spacer-${slotCounter}`
        });
      }
      slotCounter++;
    }

    totalCardsRef.current = renderedCards.length;
    let actualActiveIndex = coverflowActiveIndex;
    if (focusEntryId) {
      const targetIdx = renderedCards.findIndex(c => c.entry_id === focusEntryId);
      if (targetIdx !== -1) {
        const focusKey = `focus-${focusEntryId}`;
        if (lastTargetActiveRef.current !== focusKey) {
          lastTargetActiveRef.current = focusKey;
          actualActiveIndex = targetIdx;
          setTimeout(() => setCoverflowActiveIndex(targetIdx), 0);
        }
      }
    } else if (targetActiveIndex !== null && targetActiveIndex !== undefined) {
      // Map slot index (or recommended ghost) to renderedCards index
      const targetIdx = renderedCards.findIndex(c => c.__ghost || (c.__slotNumber === targetActiveIndex + 1 && !c.__divider));
      if (targetIdx !== -1) {
        actualActiveIndex = targetIdx;
        const spotKey = `${compartment.id}-${targetActiveIndex}-${recommendedSpot?.index ?? ''}`;
        if (lastTargetActiveRef.current !== spotKey) {
          lastTargetActiveRef.current = spotKey;
          setTimeout(() => setCoverflowActiveIndex(targetIdx), 0);
        }
      }
    }
    
    // Also fix initialization on first render if targetActiveIndex wasn't provided
    if (actualActiveIndex === 0 && initialActiveIndex > 0 && (targetActiveIndex === null || targetActiveIndex === undefined)) {
      const targetIdx = renderedCards.findIndex(c => c.__slotNumber === initialActiveIndex + 1 && !c.__divider);
      if (targetIdx !== -1 && actualActiveIndex !== targetIdx && lastTargetActiveRef.current !== 'init') {
        lastTargetActiveRef.current = 'init';
        actualActiveIndex = targetIdx;
        setTimeout(() => setCoverflowActiveIndex(targetIdx), 0);
      }
    }

    const activeCardIndex = Math.min(actualActiveIndex, Math.max(0, renderedCards.length - 1));
    // For the box map. A divider card sits in front of the card it introduces,
    // so a centred divider reports that card's slot.
    renderedCardsRef.current = renderedCards;
    const activeSlotItem = renderedCards.slice(activeCardIndex).find(c => !c.__divider);
    activeSlotRef.current = activeSlotItem ? activeSlotItem.__slotNumber - 1 : null;
    // ponytail: coverflow renders every slot's card div for nav/positioning, but
    // only load the image for cards near the active one — the rest are rotated
    // ~48deg and faded to near-invisible, so loading their full-res art just
    // stalls the network. Widen IMG_WINDOW if distant cards ever need art.
    const IMG_WINDOW = 8;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', width: '100%', overflow: 'hidden' }}>
        {renderedCards.length === 0 ? (
          <div className="glass-panel" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)', fontStyle: 'italic', fontSize: '0.8rem' }}>
            {t('compartment.emptyRow')}
          </div>
        ) : (
          <>
          {/* The coverflow is one keyboard stop: arrows move between cards and
              Enter/Space taps the front one (handleCoverflowKeyDown). The cards'
              own click handlers are the pointer path; giving each a tab stop
              would put a whole row of cards in the tab order. */}
          {/* eslint-disable jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-tabindex */}
          <div
            ref={coverflowContainerRef}
            className="box-coverflow-container"
            tabIndex={0}
            onTouchStart={handleCoverflowTouchStart}
            onTouchEnd={(e) => handleCoverflowTouchEnd(e, renderedCards.length)}
            onMouseDown={handleCoverflowMouseDown}
            onMouseUp={(e) => handleCoverflowMouseUp(e, renderedCards.length)}
            onMouseLeave={(e) => handleCoverflowMouseUp(e, renderedCards.length)}
            onKeyDown={(e) => handleCoverflowKeyDown(e, renderedCards.length)}
          >
            <button
              type="button"
              className="box-coverflow-nav left"
              disabled={activeCardIndex <= 0}
              onClick={() => setCoverflowActiveIndex(prev => Math.max(0, prev - 1))}
              aria-label={t('compartment.prevCard')}
            >
              &larr;
            </button>

            <div className="box-coverflow-track">
              {renderedCards.map((card, i) => {
                const offset = i - activeCardIndex;
                const absOffset = Math.abs(offset);
                let transform;
                let zIndex = 10 - absOffset;
                let opacity;
                let filter = 'none';

                if (offset === 0) {
                  transform = `translateX(0px) scale(1.22) translateZ(0px)`;
                  opacity = 1;
                } else {
                  const dir = offset > 0 ? 1 : -1;
                  const translateX = dir * (85 + absOffset * 35);
                  const rotateY = dir * -48;
                  transform = `translateX(${translateX}px) scale(0.8) rotateY(${rotateY}deg)`;
                  opacity = Math.max(0.12, 1 - absOffset * 0.22);
                  filter = `brightness(${Math.max(0.35, 1 - absOffset * 0.18)})`;
                }
                
                const pos = card.__slotNumber;
                const isTarget = highlightPositions.includes(pos) || (!card.__divider && !card.__empty && !card.__ghost && highlightSet.has(card.entry_id));
                
                const highlightStyle = isTarget ? { 
                  border: '2px solid var(--accent-green)', 
                  boxShadow: '0 0 20px var(--accent-green-glow)' 
                } : {};

                if (card.__empty) {
                  return (
                    <div
                      key={card.entry_id}
                      className={`box-coverflow-card ${offset === 0 ? 'active' : ''}`}
                      style={{ transform, zIndex, opacity: opacity * 0.6, filter, ...highlightStyle, ...(placementMode && pickedEntryId ? { border: '2px solid var(--accent-blue)' } : {}) }}
                      onClick={() => {
                        if (placementMode && pickedEntryId) { onPlaceSlot(compartment.id, card.__slotNumber, null); return; }
                        setCoverflowActiveIndex(i);
                      }}
                    >
                      <div style={{ width: '100%', height: '100%', background: 'rgba(0,0,0,0.3)', border: '2px dashed rgba(255,255,255,0.1)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', borderRadius: '5px' }}>
                        <span style={{ color: 'rgba(255,255,255,0.3)', fontSize: '0.8rem', fontWeight: 'bold' }}>Slot {card.__slotNumber}</span>
                        {isTarget && (
                          <div style={{ color: 'var(--accent-green)', fontWeight: 'bold', fontSize: '1rem', marginTop: '0.5rem' }}>{t('compartment.pull')}</div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (card.__divider) {
                  return (
                    <div
                      key={card.entry_id}
                      className={`box-coverflow-card ${offset === 0 ? 'active' : ''}`}
                      style={{ transform, zIndex, opacity, filter: 'none', background: card.color || 'var(--accent-blue)', border: `1px solid ${card.color || 'var(--accent-blue)'}`, display: 'flex', flexDirection: 'column', overflow: 'visible' }}
                      onClick={() => setCoverflowActiveIndex(i)}
                    >
                      <div style={{ position: 'absolute', top: '-18px', left: '10px', background: card.color || 'var(--accent-blue)', color: card.color ? '#fff' : 'var(--on-blue)', padding: '2px 12px', borderRadius: '6px 6px 0 0', fontSize: '0.7rem', fontWeight: 'bold', boxShadow: '0 -2px 5px rgba(0,0,0,0.3)', whiteSpace: 'nowrap' }}>
                        {card.label}
                      </div>
                      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '0.5rem', color: 'var(--text-strong)' }}>
                        <div style={{ fontSize: '1.2rem', fontWeight: 'bold', textAlign: 'center', padding: '0 1rem' }}>{card.label}</div>
                      </div>
                    </div>
                  );
                }

                if (card.__ghost) {
                  return (
                    <div
                      key="ghost"
                      id="recommended-spot"
                      className={`box-coverflow-card recommended-ghost ${offset === 0 ? 'active' : ''}`}
                      style={{ transform, zIndex, opacity: opacity * 0.85, filter }}
                      onClick={() => setCoverflowActiveIndex(i)}
                    >
                      {absOffset <= IMG_WINDOW && <CardImage card={card} decoding="async" />}
                      <div className="rec-ghost-label">Slot {pos}</div>
                    </div>
                  );
                }

                return (
                  <div
                    key={card.entry_id}
                    className={`box-coverflow-card ${offset === 0 ? 'active' : ''}`}
                    style={{ transform, zIndex, opacity: opacity * opacityOf(card, offset === 0), filter, ...highlightStyle, ...getCardRarityBorder(card.rarity), ...(isSelected(card.entry_id) ? selectedOutline : {}), ...(placementMode && pickedEntryId === card.entry_id ? selectedOutline : {}), ...(isGrey(card.entry_id) ? { opacity: opacity * 0.3, filter: 'grayscale(1) brightness(0.5)' } : {}) }}
                    {...pressHandlers(card.entry_id)}
                    onClick={() => {
                      if (draggedRef.current) { draggedRef.current = false; return; }
                      if (placementMode) {
                        if (pickedEntryId && pickedEntryId !== card.entry_id) onPlaceSlot(compartment.id, card.__slotNumber, card.entry_id);
                        else onPickCard(card.entry_id);
                        return;
                      }
                      if (handleSelectClick(card.entry_id)) return;
                      if (pullMode) {
                        // Off-center: bring it forward. Centered: only actionable
                        // if it's part of this pull.
                        if (offset !== 0) { setCoverflowActiveIndex(i); return; }
                        if (onCardClick && (highlightSet.has(card.entry_id) || pulledSet.has(card.entry_id))) onCardClick(card);
                        return;
                      }
                      if (offset === 0 && onCardClick) onCardClick(card);
                      else setCoverflowActiveIndex(i);
                    }}
                  >
                    {absOffset <= IMG_WINDOW && <CardImage card={card} decoding="async" />}
                    {getFoilOverlayClass(card.printing) && <div className={getFoilOverlayClass(card.printing)} style={{ borderRadius: '4.5px' }} />}
                    <PrintingBadge printing={card.printing} />
                    {(pullMode ? pulledSet.has(card.entry_id) : card.checked_out_qty > 0) && (
                      <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.62)', borderRadius: '5px', zIndex: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                        <span style={{ fontSize: '0.7rem', fontWeight: 900, letterSpacing: '0.04em', color: 'var(--text-on-accent)', background: 'var(--accent-red)', padding: '3px 8px', borderRadius: '4px', transform: 'rotate(-8deg)', textTransform: 'uppercase' }}>
                          {outLabel(card)}
                        </span>
                      </div>
                    )}
                    {selectMode && (
                      <div style={{ position: 'absolute', top: '4px', left: '4px', zIndex: 25, width: '20px', height: '20px', borderRadius: '50%', background: isSelected(card.entry_id) ? 'var(--accent-blue)' : 'rgba(0,0,0,0.6)', border: '2px solid #fff', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-strong)', fontSize: '0.7rem', fontWeight: 900 }}>{isSelected(card.entry_id) ? '✓' : ''}</div>
                    )}
                    
                    {isTarget && (
                      <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', background: 'var(--accent-green)', color: 'var(--on-green)', width: '40px', height: '40px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 'bold', fontSize: '1.5rem', boxShadow: '0 4px 10px rgba(0,0,0,0.5)' }}>✓</div>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              className="box-coverflow-nav right"
              disabled={activeCardIndex >= renderedCards.length - 1}
              onClick={() => setCoverflowActiveIndex(prev => Math.min(renderedCards.length - 1, prev + 1))}
              aria-label={t('compartment.nextCard')}
            >
              &rarr;
            </button>
          </div>
          {/* eslint-enable jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-tabindex */}

          {(() => {
            const activeCard = renderedCards[activeCardIndex];
            if (!activeCard) return null;

            const moveSelect = sortOrder === 'custom' && moveTargets.length > 1 && onMoveCard && !activeCard.__ghost && !activeCard.__divider && !activeCard.__empty ? (
              <select
                className="select-control"
                value=""
                onChange={(e) => { if (e.target.value) onMoveCard(activeCard.entry_id, parseInt(e.target.value, 10)); }}
                style={{ fontSize: '0.65rem', padding: '0.15rem 0.3rem', width: '110px', flexShrink: 0 }}
              >
                <option value="">{t('compartment.moveTo')}</option>
                {moveTargets.filter(t => t.id !== compartment.id).map(t => (
                  <option key={t.id} value={t.id}>{t.display_label}</option>
                ))}
              </select>
            ) : null;

            // A divider names the slot its category starts at, same as its tab.
            return <FocusedCardInfo card={activeCard} slotNumber={activeSlotItem?.__slotNumber || activeCardIndex + 1} moveSelect={moveSelect} />;
          })()}
          </>
        )}
      </div>
    );
  }
}
