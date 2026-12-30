import { memo, useCallback, useMemo, useState, Suspense, useEffect } from 'react';
import { DndContext, DragOverlay, pointerWithin } from '@dnd-kit/core';
import { ArrowLeft, Lock, X } from 'lucide-react';
import OpenedCard from './finder/OpenedCard';
import MixedBar from './MixedBar';
import { isOffline } from '../utils/offline';
import { isDeviceMode } from '../apiBase';
import { useMultiSelect } from '../utils/useMultiSelect';
import { useStableHandlers } from '../utils/useStableCallback';
import { isBinderType as computeIsBinder, namedPages } from '../utils/cardOptions';
import { slotText } from '../utils/finder';
import { displayName } from '../utils/languages';
import { useCurrentGame } from '../utils/currentGame';
import { takesGame, LEGACY_GAME } from '../utils/games';
import { useMixedGames } from '../utils/mixedGames';
import { useAdoptGame } from '../utils/useAdoptGame';
import ContainerOverview from './ContainerOverview';
import CreateContainerModal from './CreateContainerModal';
import { lazyWithReload } from '../utils/lazyWithReload';
import { useWideShortTouch } from '../utils/useMediaQuery';
import { useT } from '../utils/i18n';
import ContainerHead from './storage/ContainerHead';
import PutAway from './storage/PutAway';
import StorageOverview from './storage/StorageOverview';
import ContainerSettingsModal, { CompartmentRulesModal, CapacitySyncModal } from './storage/ContainerSettings';
import BinderViewPanel, { BinderPageNav } from './storage/BinderViewPanel';
import BoxViewPanel from './storage/BoxViewPanel';
import UnsortedQueue from './storage/UnsortedQueue';
import useStorageData from './storage/useStorageData';
import useUnsortedQueue from './storage/useUnsortedQueue';
import useContainerView, { useViewResets } from './storage/useContainerView';
import useContainerContents from './storage/useContainerContents';
import useContainerRouting from './storage/useContainerRouting';
import useCardMoves from './storage/useCardMoves';
import useFiling from './storage/useFiling';
import useCompartmentActions from './storage/useCompartmentActions';
import useContainerActions from './storage/useContainerActions';
import useContainerSettings from './storage/useContainerSettings';
import useStoragePlace from './storage/useStoragePlace';
import { useKeptPockets } from './storage/useKeptPockets';
import usePlannedPockets from './storage/usePlannedPockets';
import PlanDialogs from './storage/PlanDialogs';
import { planCost } from '../utils/plannedPockets';
import { navigateUp } from '../utils/router';

// Only opened from a binder's page bar, so it is its own chunk, not Storage's.
const BinderArtworkEditor = lazyWithReload(() => import('./BinderArtworkEditor'));

const gameOf = (card) => card.game || LEGACY_GAME;
const copiesOf = (card) => card.quantity || 1;
// Only a mouse drags here (a finger picks a card, then its place), so there are no keys to
// tell a screen reader about. dnd-kit would name some, in English.
const MOUSE_ONLY = {
  screenReaderInstructions: { draggable: '' },
  announcements: { onDragStart() {}, onDragOver() {}, onDragEnd() {}, onDragCancel() {} },
};

function LocationManager({ active = true, statsTrigger, onUpdate, showToast, selectedLocationId, setSelectedLocationId, focusEntryId, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const { activeLocationId, setActiveLocationId, loose, openLoose, ours } = useStoragePlace();

  const {
    locations, compartments: readCompartments, allCards, loading, setsList, notifyChanged, cardsReadRef,
    fetchLocations, fetchCompartments, refreshAll, refreshCards,
  } = useStorageData({
    activeLocationId, active, statsTrigger, onUpdate,
  });

  // The "this binder sorts itself" heads-up: dismissible, and stays dismissed
  // across sessions so it doesn't permanently occupy screen space.
  const [binderTipDismissed, setBinderTipDismissed] = useState(
    () => localStorage.getItem('bindarr_binder_tip_dismissed') === '1'
  );
  const dismissBinderTip = () => {
    localStorage.setItem('bindarr_binder_tip_dismissed', '1');
    setBinderTipDismissed(true);
  };

  const selectedLoc = locations.find(l => l.id === activeLocationId);
  const isBinderType = computeIsBinder(selectedLoc?.type);
  const compartments = useMemo(() => namedPages(t, readCompartments, selectedLoc?.type), [t, readCompartments, selectedLoc?.type]);
  const isCustom = selectedLoc?.sort_order === 'custom';

  const unsorted = useUnsortedQueue({ allCards, selectedLoc, setsList, showToast, notifyChanged, refreshAll });
  const {
    unsortedCards, unsortedPile, unsortedGridRef, unsortedCardsRef, unsortedSelectMode, toggleUnsortedSelect, unsortedLongPressFired,
  } = unsorted;

  // Multi-select over cards inside the open container. A locked container blocks
  // arming and bulk actions (guard); a successful action exits select mode.
  const storage = useMultiSelect({
    showToast,
    guard: () => selectedLoc?.locked ? t('loc.isLocked') : null,
    onChanged: () => { storage.exitSelectMode(); refreshAll(); notifyChanged(); },
  });

  // Picked in one place at a time: the container or the pile, and on a phone the one shown.
  const { exitSelectMode: leaveContainer, selectMode: picksContainer } = storage;
  const { exitUnsortedSelectMode: leaveUnsorted } = unsorted;
  const leave = useStableHandlers({ leaveContainer, leaveUnsorted });
  useEffect(() => { if (picksContainer) leave.leaveUnsorted(); }, [picksContainer, leave]);
  useEffect(() => { if (unsortedSelectMode) leave.leaveContainer(); }, [unsortedSelectMode, leave]);

  const [openedCard, setOpenedCard] = useState(null);
  // Without its server the page goes by the rows it has. A phone on its own has everything here.
  const openCard = useCallback((card) => setOpenedCard(isOffline() && !isDeviceMode() ? { rows: [card] } : { entries: card.member_ids || [card.entry_id] }), []);
  const openCopies = (ids) => setOpenedCard(isOffline() && !isDeviceMode() ? { rows: allCards.filter(c => ids.includes(c.entry_id)) } : { entries: ids });

  const view = useContainerView({ compartments, isBinderType });
  const {
    containerViewMode, setContainerViewMode, boxLook, setBoxLook, onePage, setOnePage, pileOpen, setPileOpen, containerCardScale, setContainerCardScale,
    activePageIndex, setActivePageIndex, binderActiveEntryId, setBinderActiveEntryId,
    activeCompartmentId, setActiveCompartmentId, boxSeek, boxCursor, setBoxCursor, seekBox, isMobile,
    isStacked, mobilePane, setMobilePane, handleTouchStart, handleTouchEnd, openCompartmentInLayout,
  } = view;

  const planned = usePlannedPockets({
    location: selectedLoc, compartments, cards: allCards, byHand: isBinderType && isCustom, showToast,
  });

  const {
    moveMode, setMoveMode, pickedEntryId, setPickedEntryId, handleMoveCard, handlePickCard,
    handlePlaceSlot, draggingCard, setDraggingCard, dndEnabled, dndSensors, handleDragEnd,
    handleDeleteCard,
  } = useCardMoves({
    selectedLoc, isBinderType, isCustom, compartments, allCards, showToast, notifyChanged,
    refreshAll, refreshCards, fetchLocations, planned,
  });

  const { walk, stopWalk, startPutAway, putAllAway, startFilingMode, handleApplyAll, startResort } = useFiling({
    selectedLoc, unsortedCards, unsortedPile, refreshAll, notifyChanged, showToast,
  });

  // Arrange works on the layout (tap-to-place), in a box on the row to flip through.
  const viewMode = moveMode ? 'layout' : containerViewMode;
  const look = moveMode ? 'flip' : boxLook;
  const single = isMobile || onePage;
  const wideShort = useWideShortTouch();

  useViewResets({
    activeLocationId, compartments, view,
    onContainerChange: () => {
      storage.exitSelectMode();
      setMoveMode(false);
      setPickedEntryId(null);
    },
  });

  const activateUnsortedCard = (card) => {
    if (unsortedLongPressFired.current) return;
    if (moveMode) {
      handlePickCard(card.entry_id);
      return;
    }
    if (unsortedSelectMode) {
      toggleUnsortedSelect(card.entry_id);
      return;
    }
    openCard(card);
  };

  const {
    cardsByCompartment, cardsInActiveLocation, setsShown, filterFieldOptions, artworkAvailable, artworkOpen,
    setArtworkOpen, binderArt, artByPage,
  } = useContainerContents({
    allCards, activeLocationId, selectedLoc, isBinderType, compartments, setsList,
  });

  // A container can hold cards of several games. Here a card keeps its place whatever
  // is shown, so one of another game is not left out but faded.
  const game = useCurrentGame();
  const onlyGame = selectedLoc?.game && selectedLoc.game !== 'any' ? selectedLoc.game : null;
  const mixed = useMixedGames(cardsInActiveLocation, gameOf, { only: onlyGame, size: copiesOf });
  const fade = (card) => (!mixed.isOther(card) ? 1 : mixed.bar?.everything ? 0.55 : 0.12);
  const locationsHere = locations.filter(l => takesGame(l, game));

  const {
    capacityUpdatePending, setCapacityUpdatePending, rulesComp, setRulesComp, compRuleDraft,
    setCompRuleDraft, handleAddCompartment, handleMoveCompartmentToBinder, handleReorderCompartment,
    handleRemoveCompartment, handleToggleCompartmentLock, handleRenameCompartment, handleSetCapacity,
    openCompartmentRules, saveCompartmentRules,
  } = useCompartmentActions({
    selectedLoc, activeLocationId, compartments, isBinderType, setActiveCompartmentId,
    setActivePageIndex, fetchCompartments, fetchLocations, refreshAll, notifyChanged, showToast,
  });

  const {
    showCreate, setShowCreate, handleCreateLocation, handleContainerImportFile, handleDeleteLocation,
    handleUpdateLocationFields, handleToggleContainerLock,
  } = useContainerActions({
    selectedLoc, activeLocationId, setActiveLocationId, fetchLocations, refreshAll, notifyChanged,
    showToast,
  });

  const {
    showRulesModal, setShowRulesModal, sortDraft, setSortDraft, filterDraft, setFilterDraft,
    nameDraft, setNameDraft, capacityDraft, setCapacityDraft, countDraft, setCountDraft,
    stackingDraft, setStackingDraft, columnsDraft, setColumnsDraft, fixedDraft, setFixedDraft,
    gameDraft, setGameDraft, openContainerSettings, saveContainerSettings,
  } = useContainerSettings({
    selectedLoc, isBinderType, compartments, showToast, fetchCompartments, fetchLocations,
    handleUpdateLocationFields, startResort, refreshAll, notifyChanged,
  });

  useContainerRouting({
    activeLocationId, setActiveLocationId, openLoose, ours, selectedLocationId, setSelectedLocationId, focusEntryId,
    locations, compartments, allCards, cardsReadRef, setActivePageIndex,
    setActiveCompartmentId, setBinderActiveEntryId, seekBox, unsortedCardsRef, unsortedGridRef,
    onPutAway: () => { setActiveLocationId(null, { replace: true }); startPutAway(); },
  });
  // After the routing: the way back it offers is the one the URL has by then.
  const located = focusEntryId ? allCards.find(c => c.entry_id === focusEntryId) : null;
  useAdoptGame(active, onlyGame || (located ? gameOf(located) : null));

  // What the binder and the box layout both take.
  const panelProps = {
    compartments, cardsByCompartment, selectedLoc, setsList, fade,
    handleAddCompartment, handleRenameCompartment, handleSetCapacity, handleRemoveCompartment,
    handleToggleCompartmentLock, openCompartmentRules,
    openCard, handleDeleteCard, handleMoveCard,
    focusEntryId, storage,
    moveMode, pickedEntryId, handlePickCard, handlePlaceSlot,
  };

  const keptPockets = useKeptPockets(isBinderType ? selectedLoc : null, compartments, setsList);
  const locatedAt = located?.location_id === activeLocationId ? compartments.find(c => c.id === located?.compartment_id) : null;
  const locatedText = locatedAt && `${displayName(located)} · ${locatedAt.display_label}, ${slotText(t, isBinderType, Math.max(1, Math.floor((located.position || 0) / 1000)))}`;

  if (loading) return <div className="spinner" />;
  if (walk) return <PutAway walk={walk} locations={locations} onStop={stopWalk} onAll={putAllAway} showToast={showToast} />;

  const pile = (
    <UnsortedQueue
      {...unsorted}
      locations={locationsHere}
      activeLocationId={activeLocationId}
      focusEntryId={focusEntryId}
      showToast={showToast}
      onBulkEdited={() => { unsorted.exitUnsortedSelectMode(); refreshAll(); notifyChanged(); }}
      activateUnsortedCard={activateUnsortedCard}
      onPutAway={startPutAway}
      startFilingMode={startFilingMode}
      handleApplyAll={handleApplyAll}
      moveMode={moveMode}
      pickedEntryId={pickedEntryId}
      dndEnabled={dndEnabled}
    />
  );
  // On a narrow screen the pile takes the container's place rather than stand beside it.
  const beside = pileOpen || moveMode;
  // Two facing pages take the whole screen where it is short (storage.css, .is-spread).
  const spread = wideShort && compartments.length > 0 && viewMode === 'layout' && isBinderType && !single && !beside;
  const pileOnly = isStacked && beside && mobilePane === 'unsorted';
  const looks = isBinderType ? [
    ...(isMobile ? [] : [{ key: 'pages', on: viewMode === 'layout' && !onePage, pick: () => { setContainerViewMode('layout'); setOnePage(false); } }]),
    { key: 'single', on: viewMode === 'layout' && single, pick: () => { setContainerViewMode('layout'); setOnePage(true); } },
    { key: 'all', on: viewMode === 'overview', pick: () => setContainerViewMode('overview') },
  ] : [
    { key: 'shelf', on: viewMode === 'layout' && look === 'shelf', pick: () => { setContainerViewMode('layout'); setBoxLook('shelf'); } },
    { key: 'flip', on: viewMode === 'layout' && look === 'flip', pick: () => { setContainerViewMode('layout'); setBoxLook('flip'); } },
    { key: 'all', on: viewMode === 'overview', pick: () => setContainerViewMode('overview') },
  ];

  return (
    <DndContext
      sensors={dndSensors}
      collisionDetection={pointerWithin}
      accessibility={MOUSE_ONLY}
      // The dragged card travels as drag data: a card pulled OUT of a pocket is
      // not in the queue's list, so looking it up there would leave the overlay
      // empty for exactly the drags that move cards around inside the binder.
      onDragStart={({ active }) => setDraggingCard(active.data?.current?.card || unsortedCards.find(c => c.entry_id === active.id) || null)}
      onDragCancel={() => setDraggingCard(null)}
      onDragEnd={handleDragEnd}
    >
    <div className={selectedLoc && beside && !isStacked ? 'storage-page has-pile' : 'storage-page'}>
      {draggingCard && (
        <DragOverlay dropAnimation={null}>
          <img
            src={draggingCard.image_url}
            alt={displayName(draggingCard)}
            style={{ width: '90px', aspectRatio: 0.718, objectFit: 'cover', borderRadius: '4px', boxShadow: '0 8px 20px rgba(0,0,0,0.6)', cursor: 'grabbing' }}
          />
        </DragOverlay>
      )}
      {showCreate && (
        <CreateContainerModal
          onClose={() => setShowCreate(false)}
          onCreate={handleCreateLocation}
          setsList={setsShown}
          filterFieldOptions={filterFieldOptions}
        />
      )}

      {rulesComp && (
        <CompartmentRulesModal
          rulesComp={rulesComp}
          setRulesComp={setRulesComp}
          isBinderType={isBinderType}
          compRuleDraft={compRuleDraft}
          setCompRuleDraft={setCompRuleDraft}
          setsList={setsShown}
          filterFieldOptions={filterFieldOptions}
          saveCompartmentRules={saveCompartmentRules}
          game={selectedLoc?.game}
        />
      )}

      {capacityUpdatePending && (
        <CapacitySyncModal
          capacityUpdatePending={capacityUpdatePending}
          setCapacityUpdatePending={setCapacityUpdatePending}
          handleSetCapacity={handleSetCapacity}
        />
      )}

      {showRulesModal && selectedLoc && (
        <ContainerSettingsModal
          selectedLoc={selectedLoc}
          cards={cardsInActiveLocation}
          isBinderType={isBinderType}
          setsList={setsShown}
          filterFieldOptions={filterFieldOptions}
          nameDraft={nameDraft}
          setNameDraft={setNameDraft}
          countDraft={countDraft}
          setCountDraft={setCountDraft}
          capacityDraft={capacityDraft}
          setCapacityDraft={setCapacityDraft}
          columnsDraft={columnsDraft}
          setColumnsDraft={setColumnsDraft}
          stackingDraft={stackingDraft}
          setStackingDraft={setStackingDraft}
          fixedDraft={fixedDraft}
          setFixedDraft={setFixedDraft}
          sortDraft={sortDraft}
          setSortDraft={setSortDraft}
          filterDraft={filterDraft}
          setFilterDraft={setFilterDraft}
          gameDraft={gameDraft}
          setGameDraft={setGameDraft}
          setShowRulesModal={setShowRulesModal}
          saveContainerSettings={saveContainerSettings}
        />
      )}

      {!selectedLoc ? (loose ? (
        <div className="places">
          <button type="button" className="finder-link sets-back" onClick={() => navigateUp('/storage')}><ArrowLeft size={16} aria-hidden="true" /> {t('nav.storage')}</button>
          <div className="cards-head"><div className="cards-title"><h2>{t('cards.unsorted')}</h2><p>{t('cards.nCards', { count: unsortedPile.length })}</p></div></div>
          <div className="glass-panel storage-pile is-wide">{pile}</div>
        </div>
      ) : activeLocationId == null && (
        <StorageOverview
          locations={locations}
          loose={unsortedPile}
          onOpen={setActiveLocationId}
          onOpenLoose={openLoose}
          onPutAway={() => startPutAway()}
          onNew={() => setShowCreate(true)}
          onImport={handleContainerImportFile}
        />
      )) : (
        <>
        <div className={`storage-open${spread ? ' is-spread' : ''}`}>
          <ContainerHead
            location={selectedLoc}
            locations={locations}
            cards={cardsInActiveLocation}
            shownCards={mixed.shown}
            isBinder={isBinderType}
            isCustom={isCustom}
            compact={spread}
            looks={looks}
            onArtwork={artworkAvailable && compartments.length > 0 ? () => setArtworkOpen(true) : null}
            moveMode={moveMode}
            onArrange={() => { setMoveMode(m => !m); setPickedEntryId(null); setMobilePane('container'); }}
            storage={storage}
            looseCount={unsortedPile.length}
            pileOpen={beside}
            onPile={() => { const open = !beside; setPileOpen(open); if (moveMode) setMoveMode(false); setMobilePane(open ? 'unsorted' : 'container'); }}
            cardScale={containerCardScale}
            setCardScale={viewMode === 'overview' ? setContainerCardScale : null}
            onAddCompartment={handleAddCompartment}
            onResort={startResort}
            onSettings={openContainerSettings}
            onToggleLock={handleToggleContainerLock}
            onDelete={() => handleDeleteLocation(selectedLoc.id, selectedLoc.name)}
            onBulkEdited={() => { storage.exitSelectMode(); refreshAll(); notifyChanged(); }}
            onUp={() => navigateUp('/storage')}
            toBuy={planCost(planned.view.toBuy)}
            showToast={showToast}
          />

          {isStacked && beside && (
            <div className="sub-nav-tabs storage-pane-tabs" style={{ marginBottom: 0, position: 'sticky', top: 0, zIndex: 50 }}>
              <button type="button" className={`sub-nav-tab ${mobilePane === 'container' ? 'active' : ''}`} onClick={() => setMobilePane('container')}>{selectedLoc.name}</button>
              <button type="button" className={`sub-nav-tab ${mobilePane === 'unsorted' ? 'active' : ''}`} onClick={() => setMobilePane('unsorted')}>
                {t('cards.unsorted')} <span className={`tab-count-badge ${unsortedCards.length > 0 ? 'has-unsorted' : ''}`}>{unsortedCards.length}</span>
              </button>
            </div>
          )}

          {!pileOnly && <>
            {!!selectedLoc.locked && (
              <div className="storage-note">
                <Lock size={16} aria-hidden="true" />
                <span>{t('loc.lockedNote')}</span>
                <button type="button" className="finder-chip" onClick={handleToggleContainerLock}>{t('places.menu.unlock')}</button>
              </div>
            )}

            {/* Only a binder that sorts itself, and only once there is a card for
                a new one to move. New binders keep pockets, so most never see it. */}
            {isBinderType && !isCustom && (selectedLoc.total_cards || 0) > 0 && !binderTipDismissed && (
              <div className="storage-note">
                <span>{t('loc.sortedBinderTip')}</span>
                {!selectedLoc.locked && <button type="button" className="finder-chip" onClick={openContainerSettings}>{t('importer.change')}</button>}
                <button type="button" className="finder-tool" onClick={dismissBinderTip} title={t('common.dismiss')} aria-label={t('common.dismiss')}><X size={16} aria-hidden="true" /></button>
              </div>
            )}

            {/* Sorting moves cards between pockets, so plans wait out a binder that
                sorts itself. Said, so they don't seem lost. */}
            {!(isBinderType && isCustom) && planned.plans.length > 0 && (
              <p className="storage-note">{t('planned.hidden', { count: planned.plans.length })}</p>
            )}

            {moveMode && (
              <p className="storage-note" role="status">
                {t(!pickedEntryId ? 'loc.arrangeStepPick' : isBinderType ? 'loc.arrangeStepPocket' : 'loc.arrangeStepSlot')}
              </p>
            )}

            {mixed.bar && <MixedBar {...mixed.bar} />}

            {viewMode === 'layout' && isBinderType && compartments.length > 0 && (
              <BinderPageNav
                compartments={compartments}
                activePageIndex={activePageIndex}
                setActivePageIndex={setActivePageIndex}
                single={single}
                located={locatedText}
              />
            )}

            {viewMode === 'overview' && (
              <ContainerOverview
                location={selectedLoc}
                compartments={compartments}
                cardsByCompartment={cardsByCompartment}
                fade={fade}
                setsList={setsList}
                cardScale={containerCardScale}
                selectedIds={storage.selectMode ? storage.selectedIds : null}
                onCardClick={(card) => (storage.selectMode ? storage.toggleSelect(card.entry_id) : openCard(card))}
                onOpenCompartment={openCompartmentInLayout}
              />
            )}
            {viewMode === 'layout' && (isBinderType ? (
                <BinderViewPanel
                  {...panelProps}
                  cardsInActiveLocation={cardsInActiveLocation}
                  locations={locationsHere}
                  single={single}
                  spread={spread}
                  keptPockets={keptPockets}
                  onKeptCard={(card) => setOpenedCard({ card: { ...card, price_trend: card.price } })}
                  activePageIndex={activePageIndex}
                  handleTouchStart={handleTouchStart}
                  handleTouchEnd={handleTouchEnd}
                  handleReorderCompartment={handleReorderCompartment}
                  handleMoveCompartmentToBinder={handleMoveCompartmentToBinder}
                  dndEnabled={dndEnabled}
                  binderActiveEntryId={binderActiveEntryId}
                  setBinderActiveEntryId={setBinderActiveEntryId}
                  artByPage={artByPage}
                  planned={planned}
                />
              ) : (
                <BoxViewPanel
                  {...panelProps}
                  look={look}
                  openCopies={openCopies}
                  activeCompartmentId={activeCompartmentId}
                  boxSeek={boxSeek}
                  boxCursor={boxCursor}
                  setBoxCursor={setBoxCursor}
                  seekBox={seekBox}
                />
              ))}
          </>}
        </div>
        {beside && (!isStacked || pileOnly) && <div className="glass-panel storage-pile">{pile}</div>}
        </>
      )}

      {artworkOpen && selectedLoc && artworkAvailable && compartments.length > 0 && (
        <Suspense fallback={null}>
          <BinderArtworkEditor
            location={selectedLoc}
            compartments={compartments}
            pageIndex={activePageIndex}
            cardsByCompartment={cardsByCompartment}
            layers={binderArt.layers}
            onClose={() => setArtworkOpen(false)}
            onSaved={binderArt.reload}
            showToast={showToast}
          />
        </Suspense>
      )}

      {selectedLoc && (
        <PlanDialogs location={selectedLoc} planned={planned} onOpenCard={(card) => setOpenedCard({ card })} />
      )}

      <OpenedCard
        what={openedCard}
        onClose={() => setOpenedCard(null)}
        onChanged={onUpdate}
        showToast={showToast}
        onProposeTrade={onProposeTrade}
        onViewTrade={onViewTrade}
      />
    </div>
    </DndContext>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(LocationManager);
