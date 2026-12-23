import CompartmentView from '../CompartmentView';
import BoxMap from '../BoxMap';
import PageMenu from './PageMenu';
import PageState from './PageState';
import { displayName } from '../../utils/languages';
import { askText } from '../../utils/ask';
import { useT } from '../../utils/i18n';

// A box's row layout: the row picker and the row's menu,
// the open row's coverflow, and the box map kept in step with it.
export default function BoxViewPanel({
  compartments, cardsByCompartment, selectedLoc, setsList, fade,
  activeCompartmentId, setActiveCompartmentId, boxSeek, boxCursor, setBoxCursor, seekBox,
  handleAddCompartment, handleRenameCompartment,
  handleToggleCompartmentLock, openCompartmentRules,
  openCard, handleDeleteCard, handleMoveCard,
  currentRecSpot, recCard, focusEntryId, storage,
  moveMode, pickedEntryId, handlePickCard, handlePlaceSlot,
}) {
  const { t } = useT();
  if (compartments.length === 0) return <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('loc.noCompartments')}</p>;

  const activeComp = compartments.find(c => c.id === activeCompartmentId) || compartments[0];
  if (!activeComp) return null;
  const activeCompIdx = compartments.findIndex(c => c.id === activeComp.id);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <div key={activeComp.id} className="row-flash" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', background: 'var(--surface-2)', padding: '0.4rem 0.6rem', borderRadius: 'var(--radius-sm)', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button type="button" className="btn btn-secondary btn-icon-only" disabled={activeCompIdx <= 0} onClick={() => setActiveCompartmentId(compartments[activeCompIdx - 1]?.id)} aria-label={t('loc.prevRow')} title={t('loc.prevRow')} style={{ width: '24px', height: '24px', padding: 0 }}>
            &larr;
          </button>
          <select
            className="select-control"
            value={activeComp.id}
            onChange={(e) => {
              if (e.target.value === '__add_new__') {
                handleAddCompartment();
              } else {
                setActiveCompartmentId(parseInt(e.target.value, 10));
              }
            }}
            style={{ fontSize: '0.8rem', padding: '0.2rem 0.4rem' }}
          >
            {compartments.map(c => <option key={c.id} value={c.id}>{c.display_label}</option>)}
            <option value="__add_new__" disabled={!!selectedLoc.locked}>+ {t('loc.addRow')}</option>
          </select>
          <button type="button" className="btn btn-secondary btn-icon-only" disabled={activeCompIdx >= compartments.length - 1} onClick={() => setActiveCompartmentId(compartments[activeCompIdx + 1]?.id)} aria-label={t('loc.nextRow')} title={t('loc.nextRow')} style={{ width: '24px', height: '24px', padding: 0 }}>
            &rarr;
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginLeft: 'auto' }}>
          <PageState kind="row" compartment={{ ...activeComp, count: (cardsByCompartment.get(activeComp.id) || []).length }} containerLocked={!!selectedLoc.locked} />
          <PageMenu
            kind="row"
            compartment={activeComp}
            containerLocked={!!selectedLoc.locked}
            onRename={async () => {
              const newLabel = await askText({ title: t('loc.promptRename', { name: activeComp.display_label }), label: t('loc.renameLabel'), value: activeComp.label || '', optional: true, yes: t('common.save') });
              if (newLabel !== null) handleRenameCompartment(activeComp.id, newLabel);
            }}
            onEditRules={openCompartmentRules}
            onToggleLock={() => handleToggleCompartmentLock(activeComp.id, !activeComp.locked)}
          />
        </div>
      </div>
      
      <CompartmentView 
        compartment={activeComp}
        cards={cardsByCompartment.get(activeComp.id) || []}
        fade={fade}
        locationType={selectedLoc.type}
        sortOrder={selectedLoc.sort_order}
        setsList={setsList}
        moveTargets={compartments}
        onCardClick={openCard}
        onDeleteCard={handleDeleteCard}
        onMoveCard={handleMoveCard}
        recommendedSpot={currentRecSpot && currentRecSpot.compartment_id === activeComp.id ? {
          index: Math.floor(currentRecSpot.position / 1000) - 1,
          image_url: recCard?.image_url,
          name: recCard ? displayName(recCard) : undefined,
          set_name: recCard?.set_name,
          card: recCard
        } : null}
        focusEntryId={focusEntryId}
        targetActiveIndex={currentRecSpot && currentRecSpot.compartment_id === activeComp.id ? Math.floor(currentRecSpot.position / 1000) - 1 : null}
        selectMode={storage.selectMode}
        selectedIds={storage.selectedIds}
        onCardLongPress={storage.arm}
        onCardToggle={storage.toggleSelect}
        placementMode={moveMode}
        pickedEntryId={pickedEntryId}
        onPickCard={handlePickCard}
        onPlaceSlot={handlePlaceSlot}
        seekTo={boxSeek}
        onActiveSlotChange={(compartmentId, slot) => setBoxCursor({ compartmentId, slot })}
      />

      <BoxMap
        compartments={compartments}
        cardsByCompartment={cardsByCompartment}
        sortOrder={selectedLoc.sort_order}
        setsList={setsList}
        activeCompartmentId={activeComp.id}
        activeSlot={boxCursor && boxCursor.compartmentId === activeComp.id ? boxCursor.slot : null}
        recommended={currentRecSpot ? { compartmentId: currentRecSpot.compartment_id, index: Math.floor(currentRecSpot.position / 1000) - 1 } : null}
        onSeek={seekBox}
      />
    </div>
  );
}
