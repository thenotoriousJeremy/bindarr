import { memo, useCallback, useState, Suspense, useEffect } from 'react';
import { DndContext, DragOverlay, pointerWithin } from '@dnd-kit/core';
import { X, Lock, Plus } from 'lucide-react';
import OpenedCard from './finder/OpenedCard';
import MixedBar from './MixedBar';
import { isOffline } from '../utils/offline';
import { useMultiSelect } from '../utils/useMultiSelect';
import { useStableHandlers } from '../utils/useStableCallback';
import { isBinderType as computeIsBinder } from '../utils/cardOptions';
import { displayName } from '../utils/languages';
import { useCurrentGame } from '../utils/currentGame';
import { gameLabel, takesGame, LEGACY_GAME } from '../utils/games';
import { useMixedGames } from '../utils/mixedGames';
import { useAdoptGame } from '../utils/useAdoptGame';
import ContainerOverview from './ContainerOverview';
import CreateContainerModal from './CreateContainerModal';
import { lazyWithReload } from '../utils/lazyWithReload';
import { useT } from '../utils/i18n';
import ContainerList from './storage/ContainerList';
import ContainerSettingsModal, { CompartmentRulesModal, CapacitySyncModal } from './storage/ContainerSettings';
import BinderViewPanel, { BinderPageNav } from './storage/BinderViewPanel';
import BoxViewPanel from './storage/BoxViewPanel';
import UnsortedQueue from './storage/UnsortedQueue';
import { FilingGuidePanel, FilingBar } from './storage/FilingGuide';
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

// Only opened from a binder's page bar, so it is its own chunk, not Storage's.
const BinderArtworkEditor = lazyWithReload(() => import('./BinderArtworkEditor'));

const gameOf = (card) => card.game || LEGACY_GAME;
const copiesOf = (card) => card.quantity || 1;

function LocationManager({ active = true, statsTrigger, onUpdate, showToast, selectedLocationId, setSelectedLocationId, focusEntryId, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const [activeLocationId, setActiveLocationId] = useState(null);

  const {
    locations, compartments, allCards, loading, setsList, notifyChanged, cardsReadRef,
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
  const isCustom = selectedLoc?.sort_order === 'custom';

  const unsorted = useUnsortedQueue({ allCards, selectedLoc, setsList, showToast, notifyChanged, refreshAll });
  const {
    unsortedCards, unsortedGridRef, unsortedCardsRef, unsortedSelectMode, toggleUnsortedSelect, unsortedLongPressFired,
  } = unsorted;

  // Multi-select over cards inside the open container. A locked container blocks
  // arming and bulk actions (guard); a successful action exits select mode.
  const storage = useMultiSelect({
    showToast,
    guard: () => selectedLoc?.locked ? t('loc.lockedModifyCards') : null,
    onChanged: () => { storage.exitSelectMode(); refreshAll(); notifyChanged(); },
  });

  // Picked in one place at a time: the container or the pile, and on a phone the one shown.
  const { exitSelectMode: leaveContainer, selectMode: picksContainer } = storage;
  const { exitUnsortedSelectMode: leaveUnsorted } = unsorted;
  const leave = useStableHandlers({ leaveContainer, leaveUnsorted });
  useEffect(() => { if (picksContainer) leave.leaveUnsorted(); }, [picksContainer, leave]);
  useEffect(() => { if (unsortedSelectMode) leave.leaveContainer(); }, [unsortedSelectMode, leave]);

  const [openedCard, setOpenedCard] = useState(null);
  const openCard = useCallback((card) => setOpenedCard(isOffline() ? { rows: [card] } : { entries: card.member_ids || [card.entry_id] }), []);

  const view = useContainerView({ compartments, isBinderType });
  const {
    containerViewMode, setContainerViewMode, containerCardScale, setContainerCardScale,
    activePageIndex, setActivePageIndex, binderActiveEntryId, setBinderActiveEntryId,
    activeCompartmentId, setActiveCompartmentId, boxSeek, boxCursor, setBoxCursor, seekBox, isMobile,
    isStacked, mobilePane, setMobilePane, handleTouchStart, handleTouchEnd, openCompartmentInLayout,
  } = view;

  const {
    moveMode, setMoveMode, pickedEntryId, setPickedEntryId, handleMoveCard, handlePickCard,
    handlePlaceSlot, draggingCard, setDraggingCard, dndEnabled, dndSensors, handleDragEnd,
    handleDeleteCard,
  } = useCardMoves({
    selectedLoc, isBinderType, isCustom, compartments, allCards, showToast, notifyChanged,
    refreshAll, refreshCards, fetchLocations,
  });

  const {
    filingMode, setFilingMode, filingQueue, setFilingQueue, filingIndex, filingReadOnly,
    setFilingReadOnly, filingBarCollapsed, setFilingBarCollapsed, currentRecSpot, recCard,
    handleApplyAll, startFilingMode, advanceFiling, locateRecommendedSpot, handleFilingPlaced,
    startResort,
  } = useFiling({
    activeLocationId, setActiveLocationId, locations, selectedLoc, compartments, isBinderType,
    unsortedCards, setActivePageIndex, setActiveCompartmentId, setMobilePane,
    stopArranging: () => { setMoveMode(false); setPickedEntryId(null); }, refreshAll, refreshCards,
    fetchLocations, notifyChanged, onUpdate, showToast,
  });

  // Filing and Arrange both work on the layout (the ghost slot, tap-to-place)
  // and hide the view switch while they run, so they always get the layout.
  const viewMode = (filingMode || moveMode) ? 'layout' : containerViewMode;

  useViewResets({
    activeLocationId, compartments, view,
    onContainerChange: () => {
      if (!filingReadOnly) setFilingQueue([]);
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
    activeLocationId, setActiveLocationId, selectedLocationId, setSelectedLocationId, focusEntryId,
    locations, compartments, allCards, cardsReadRef, mobilePane, setMobilePane,
    setActivePageIndex, setActiveCompartmentId, setBinderActiveEntryId, unsortedCardsRef, unsortedGridRef,
  });
  // After the routing: the way back it offers is the one the URL has by then.
  const located = focusEntryId ? allCards.find(c => c.entry_id === focusEntryId) : null;
  useAdoptGame(active, onlyGame || (located ? gameOf(located) : null), onlyGame ? 'box' : 'card');

  // What the binder and the box layout both take.
  const panelProps = {
    compartments, cardsByCompartment, selectedLoc, setsList, fade,
    handleAddCompartment, handleRenameCompartment, handleSetCapacity, handleRemoveCompartment,
    handleToggleCompartmentLock, openCompartmentRules,
    openCard, handleDeleteCard, handleMoveCard,
    currentRecSpot, recCard, focusEntryId, storage,
    moveMode, pickedEntryId, handlePickCard, handlePlaceSlot,
  };

  if (loading) return <div className="spinner" />;

  return (
    <DndContext
      sensors={dndSensors}
      collisionDetection={pointerWithin}
      // The dragged card travels as drag data: a card pulled OUT of a pocket is
      // not in the queue's list, so looking it up there would leave the overlay
      // empty for exactly the drags that move cards around inside the binder.
      onDragStart={({ active }) => setDraggingCard(active.data?.current?.card || unsortedCards.find(c => c.entry_id === active.id) || null)}
      onDragCancel={() => setDraggingCard(null)}
      onDragEnd={handleDragEnd}
    >
    <div className="storage-workspace-grid">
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

      {/* Tabs stay visible during filing so there's always a way back — otherwise
          starting the filing walkthrough hides them and dismissing the filing popup leaves no
          navigation. Switching to Unsorted cancels filing (its column is hidden
          while filing, so it must exit to be shown). */}
      {isStacked && (
        <div className="sub-nav-tabs storage-pane-tabs" style={{ gridColumn: '1 / -1', marginBottom: 0, position: 'sticky', top: 0, zIndex: 50 }}>
          <button type="button" className={`sub-nav-tab ${mobilePane === 'container' ? 'active' : ''}`} onClick={() => setMobilePane('container')}>{t('loc.paneContainer')}</button>
          <button type="button" className={`sub-nav-tab ${mobilePane === 'unsorted' ? 'active' : ''}`} onClick={() => { if (filingMode) { setFilingMode(false); setFilingReadOnly(false); refreshAll(); } setMobilePane('unsorted'); }}>
            {t('loc.paneUnsorted')} <span className={`tab-count-badge ${unsortedCards.length > 0 ? 'has-unsorted' : ''}`}>{unsortedCards.length}</span>
          </button>
        </div>
      )}

      {/* Selected location detail. During mobile filing the binder stays visible
          (the recommended slot blinks in it); the compact filing bar is pinned
          at the bottom of the screen. */}
      <div className="glass-panel" style={{ padding: '0.9rem', display: (isStacked && !filingMode && mobilePane !== 'container') ? 'none' : 'flex', flexDirection: 'column', gap: '0.75rem', overflowY: 'auto' }}>
        <ContainerList
          locations={locations}
          activeLocationId={activeLocationId}
          setActiveLocationId={setActiveLocationId}
          selectedLoc={selectedLoc}
          compartments={compartments}
          cardsByCompartment={cardsByCompartment}
          cardsInActiveLocation={cardsInActiveLocation}
          shownCards={mixed.shown}
          isBinderType={isBinderType}
          isCustom={isCustom}
          filingMode={filingMode}
          moveMode={moveMode}
          setMoveMode={setMoveMode}
          setPickedEntryId={setPickedEntryId}
          containerViewMode={containerViewMode}
          setContainerViewMode={setContainerViewMode}
          viewMode={viewMode}
          containerCardScale={containerCardScale}
          setContainerCardScale={setContainerCardScale}
          storage={storage}
          setShowCreate={setShowCreate}
          handleContainerImportFile={handleContainerImportFile}
          handleToggleContainerLock={handleToggleContainerLock}
          handleAddCompartment={handleAddCompartment}
          handleRemoveCompartment={handleRemoveCompartment}
          startResort={startResort}
          openContainerSettings={openContainerSettings}
          handleDeleteLocation={handleDeleteLocation}
          showToast={showToast}
          onBulkEdited={() => { storage.exitSelectMode(); refreshAll(); notifyChanged(); }}
        />

        {!selectedLoc && !locationsHere.length ? (
          <div className="storage-none">
            <p>{game && locations.length ? t('loc.noneForGame', { game: gameLabel(game, true) }) : t('loc.none')}</p>
            <button type="button" className="btn btn-primary" onClick={() => setShowCreate(true)}><Plus size={16} /> {t('loc.createContainer')}</button>
          </div>
        ) : !selectedLoc ? (
          <p style={{ color: 'var(--text-secondary)' }}>{t('loc.selectPrompt')}</p>
        ) : (
          <>
            {!!selectedLoc.locked && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', background: 'rgba(255,193,7,0.12)', border: '1px solid var(--accent-yellow)', padding: '0.55rem 0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.72rem', color: 'var(--text-primary)', lineHeight: 1.4 }}>
                <Lock size={16} color="var(--accent-yellow)" style={{ flexShrink: 0 }} />
                <span style={{ flex: 1 }}>{t('loc.lockedNote')}</span>
                <button type="button" className="btn btn-secondary" onClick={handleToggleContainerLock} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.68rem', padding: '0.25rem 0.6rem', flexShrink: 0, borderColor: 'var(--accent-yellow)', color: 'var(--accent-yellow)' }}>
                  <Lock size={13} /> {t('loc.unlockContainer')}
                </button>
              </div>
            )}

            {/* Only a binder that sorts itself, and only once there is a card for
                a new one to move. New binders keep pockets, so most never see it. */}
            {isBinderType && !isCustom && (selectedLoc.total_cards || 0) > 0 && !binderTipDismissed && (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', background: 'rgba(255, 170, 0, 0.1)', border: '1px solid #d97706', padding: '0.6rem 0.75rem', borderRadius: 'var(--radius-sm)', fontSize: '0.72rem', color: 'var(--text-primary)', lineHeight: 1.4 }}>
                <span style={{ flex: 1 }}>
                  {t('loc.sortedBinderTip')}
                </span>
                {!selectedLoc.locked && (
                  <button type="button" className="btn btn-secondary" onClick={openContainerSettings} style={{ flexShrink: 0, fontSize: '0.72rem', padding: '0.25rem 0.6rem' }}>
                    {t('loc.changeSorting')}
                  </button>
                )}
                <button type="button" onClick={dismissBinderTip} title={t('loc.dismiss')} aria-label={t('loc.dismiss')} style={{ flexShrink: 0, background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: '0.1rem', lineHeight: 0 }}>
                  <X size={15} />
                </button>
              </div>
            )}

            {moveMode && (
              <div style={{ background: 'rgba(255,71,71,0.1)', border: '1px solid var(--accent-red)', padding: '0.5rem 0.7rem', borderRadius: 'var(--radius-sm)', fontSize: '0.72rem', color: 'var(--text-primary)' }}>
                {pickedEntryId
                  ? t(isBinderType ? 'loc.arrangeStepPocket' : 'loc.arrangeStepSlot')
                  : t('loc.arrangeStepPick')}
              </div>
            )}

            {mixed.bar && <MixedBar {...mixed.bar} />}

            {viewMode === 'layout' && isBinderType && compartments.length > 0 && (
              <BinderPageNav
                compartments={compartments}
                activePageIndex={activePageIndex}
                setActivePageIndex={setActivePageIndex}
                isMobile={isMobile}
                selectedLoc={selectedLoc}
                handleAddCompartment={handleAddCompartment}
                artworkAvailable={artworkAvailable}
                setArtworkOpen={setArtworkOpen}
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
            <div style={{ display: viewMode === 'layout' ? 'flex' : 'none', flexDirection: 'column', gap: isBinderType ? '1rem' : '0.6rem' }}>
              {isBinderType ? (
                <BinderViewPanel
                  {...panelProps}
                  cardsInActiveLocation={cardsInActiveLocation}
                  locations={locationsHere}
                  isMobile={isMobile}
                  activePageIndex={activePageIndex}
                  handleTouchStart={handleTouchStart}
                  handleTouchEnd={handleTouchEnd}
                  handleReorderCompartment={handleReorderCompartment}
                  handleMoveCompartmentToBinder={handleMoveCompartmentToBinder}
                  dndEnabled={dndEnabled}
                  binderActiveEntryId={binderActiveEntryId}
                  setBinderActiveEntryId={setBinderActiveEntryId}
                  artByPage={artByPage}
                />
              ) : (
                <BoxViewPanel
                  {...panelProps}
                  activeCompartmentId={activeCompartmentId}
                  setActiveCompartmentId={setActiveCompartmentId}
                  boxSeek={boxSeek}
                  boxCursor={boxCursor}
                  setBoxCursor={setBoxCursor}
                  seekBox={seekBox}
                />
              )}
            </div>
          </>
        )}
      </div>

      {/* Unsorted queue */}
      <div className="glass-panel location-unsorted-col" style={{ padding: '0.75rem', display: (isStacked && (filingMode || mobilePane !== 'unsorted')) ? 'none' : 'flex', flexDirection: 'column', gap: '0.5rem', overflowY: 'auto', maxHeight: (isStacked && !filingMode && mobilePane === 'unsorted') ? 'none' : undefined }}>
        {filingMode ? (
          <FilingGuidePanel
            filingQueue={filingQueue}
            filingIndex={filingIndex}
            filingReadOnly={filingReadOnly}
            setFilingMode={setFilingMode}
            setFilingReadOnly={setFilingReadOnly}
            refreshAll={refreshAll}
            locateRecommendedSpot={locateRecommendedSpot}
            advanceFiling={advanceFiling}
            handleFilingPlaced={handleFilingPlaced}
          />
        ) : (
          <UnsortedQueue
            {...unsorted}
            locations={locationsHere}
            activeLocationId={activeLocationId}
            focusEntryId={focusEntryId}
            showToast={showToast}
            onBulkEdited={() => { unsorted.exitUnsortedSelectMode(); refreshAll(); notifyChanged(); }}
            activateUnsortedCard={activateUnsortedCard}
            startFilingMode={startFilingMode}
            handleApplyAll={handleApplyAll}
            moveMode={moveMode}
            pickedEntryId={pickedEntryId}
            dndEnabled={dndEnabled}
          />
        )}
      </div>

      {/* Filing card (mobile): see FilingBar. */}
      {isStacked && filingMode && filingQueue[filingIndex] && (
        <FilingBar
          filingQueue={filingQueue}
          filingIndex={filingIndex}
          filingReadOnly={filingReadOnly}
          filingBarCollapsed={filingBarCollapsed}
          setFilingBarCollapsed={setFilingBarCollapsed}
          setFilingMode={setFilingMode}
          setFilingReadOnly={setFilingReadOnly}
          refreshAll={refreshAll}
          currentRecSpot={currentRecSpot}
          locateRecommendedSpot={locateRecommendedSpot}
          advanceFiling={advanceFiling}
          handleFilingPlaced={handleFilingPlaced}
        />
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
