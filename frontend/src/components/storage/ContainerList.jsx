import { useRef, useState } from 'react';
import { Plus, Minus, Trash2, MoreVertical, Settings, RefreshCw, Lock, LayoutGrid, Upload, BookOpen, GalleryHorizontal, Users } from 'lucide-react';
import { useT } from '../../utils/i18n';
import MenuButton from '../MenuButton';
import { containerTypeKey } from '../../utils/cardOptions';
import { useCurrentGame } from '../../utils/currentGame';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import ShareDialog from '../friends/ShareDialog';
import { gameLabel, takesGame } from '../../utils/games';
import StorageBulkEdit from './StorageBulkEdit';

// The Storage header: which container is open (and creating/importing one),
// the view switches, Select / Arrange, and the container's kebab menu. Below it,
// the bulk bar for cards selected inside the open container. All state that
// outlives the header stays in LocationManager and comes in as props. `shownCards` are
// those of the container's cards that are in sight, the ones Select all takes.
export default function ContainerList({
  locations, activeLocationId, setActiveLocationId, selectedLoc, compartments, cardsByCompartment, cardsInActiveLocation, shownCards,
  isBinderType, isCustom, filingMode, moveMode, setMoveMode, setPickedEntryId,
  containerViewMode, setContainerViewMode, viewMode, containerCardScale, setContainerCardScale, storage,
  setShowCreate, handleContainerImportFile, handleToggleContainerLock, handleAddCompartment, handleRemoveCompartment,
  startResort, openContainerSettings, handleDeleteLocation, onBulkEdited, showToast,
}) {
  const { t } = useT();
  const containerImportInput = useRef(null);
  const friends = useFriendsStatus();
  const [sharing, setSharing] = useState(false);
  // The stored type is English; a type with no key (an older install's) shows as stored.
  const typeName = (type) => {
    const key = containerTypeKey(type);
    return key ? t(`container.type.${key}`) : type;
  };
  // Containers only for another game come last, and picking one goes to that game.
  const game = useCurrentGame();
  const elsewhere = locations.filter(l => !takesGame(l, game));
  const option = (loc, about) => <option key={loc.id} value={loc.id}>{loc.locked ? '🔒 ' : ''}{loc.name} ({about})</option>;

  return (
    <>
      {/* Wraps: on a phone the second half, Arrange and the menu included, was off the right edge. */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0 }}>
          <select
            className="select-control"
            value={activeLocationId || ''}
            onChange={(e) => setActiveLocationId(parseInt(e.target.value, 10))}
            style={{ fontSize: '1rem', fontWeight: 'bold', padding: '0.3rem', width: 'auto', minWidth: '150px' }}
          >
            <option value="" disabled>{t('loc.selectContainer')}</option>
            {locations.filter(l => takesGame(l, game)).map(loc => option(loc, typeName(loc.type)))}
            {elsewhere.length > 0 && (
              <optgroup label={t('loc.otherGames')}>{elsewhere.map(loc => option(loc, gameLabel(loc.game, true)))}</optgroup>
            )}
          </select>
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={() => setShowCreate(s => !s)} style={{ width: '28px', height: '28px', padding: 0 }} title={t('loc.createContainer')} aria-label={t('loc.createContainer')}>
            <Plus size={14} />
          </button>
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={() => containerImportInput.current?.click()} style={{ width: '28px', height: '28px', padding: 0 }} title={t('loc.importContainer')} aria-label={t('loc.importContainer')}>
            <Upload size={14} />
          </button>
          <input ref={containerImportInput} type="file" accept=".txt,text/plain" onChange={handleContainerImportFile} style={{ display: 'none' }} />
          {selectedLoc && !!selectedLoc.locked && (
            <button type="button" onClick={handleToggleContainerLock} title={t('loc.lockedBadgeNote')} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.62rem', fontWeight: 800, padding: '0.15rem 0.45rem', borderRadius: '999px', cursor: 'pointer', background: 'rgba(255,193,7,0.15)', border: '1px solid var(--accent-yellow)', color: 'var(--accent-yellow)' }}>
              <Lock size={11} /> {t('compartment.locked')}
            </button>
          )}
        </div>

        {selectedLoc && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: '0.4rem', marginLeft: 'auto' }}>
          {!filingMode && !moveMode && (
            <div style={{ display: 'flex', background: 'var(--surface-2)', padding: '2px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
              <button
                type="button"
                className={`btn btn-icon-only ${containerViewMode === 'layout' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setContainerViewMode('layout')}
                aria-pressed={containerViewMode === 'layout'}
                style={{ borderRadius: 'var(--radius-sm)', padding: '0.25rem 0.35rem', width: '28px', height: '24px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                title={t(isBinderType ? 'loc.viewPages' : 'loc.viewRows')}
                aria-label={t(isBinderType ? 'loc.viewPages' : 'loc.viewRows')}
              >
                {isBinderType ? <BookOpen size={13} /> : <GalleryHorizontal size={13} />}
              </button>
              <button
                type="button"
                className={`btn btn-icon-only ${containerViewMode === 'overview' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setContainerViewMode('overview')}
                aria-pressed={containerViewMode === 'overview'}
                style={{ borderRadius: 'var(--radius-sm)', padding: '0.25rem 0.35rem', width: '28px', height: '24px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                title={t('loc.viewAllCards')}
                aria-label={t('loc.viewAllCards')}
              >
                <LayoutGrid size={13} />
              </button>
            </div>
          )}
          {viewMode === 'overview' && (
            <div style={{ display: 'flex', background: 'var(--surface-2)', padding: '2px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
              <button
                type="button"
                className="btn btn-icon-only btn-secondary"
                disabled={containerCardScale <= 0.6}
                onClick={() => setContainerCardScale(scale => Math.max(0.6, +(scale - 0.2).toFixed(1)))}
                aria-label={t('loc.decreaseCardScale')}
                title={t('loc.decreaseCardScale')}
                style={{ borderRadius: 'var(--radius-sm)', padding: '0.25rem 0.35rem', width: '28px', height: '24px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                className="btn btn-icon-only btn-secondary"
                disabled={containerCardScale >= 2.5}
                onClick={() => setContainerCardScale(scale => Math.min(2.5, +(scale + 0.2).toFixed(1)))}
                aria-label={t('loc.increaseCardScale')}
                title={t('loc.increaseCardScale')}
                style={{ borderRadius: 'var(--radius-sm)', padding: '0.25rem 0.35rem', width: '28px', height: '24px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <Plus size={13} />
              </button>
            </div>
          )}
          {!filingMode && !moveMode && (selectedLoc.total_cards || 0) > 0 && (
            <button
              type="button"
              className={`btn ${storage.selectMode ? 'btn-primary' : 'btn-secondary'}`}
              disabled={!!selectedLoc.locked}
              onClick={() => (storage.selectMode ? storage.exitSelectMode() : storage.setSelectMode(true))}
              style={{ fontSize: '0.7rem', padding: '0.3rem 0.6rem' }}
              title={t(selectedLoc.locked ? 'loc.lockedSelectHint' : 'loc.selectHint')}
            >
              {t(storage.selectMode ? 'bulk.done' : 'collection.select')}
            </button>
          )}
          {!filingMode && !storage.selectMode && isCustom && (
            <button
              type="button"
              className={`btn ${moveMode ? 'btn-primary' : 'btn-secondary'}`}
              disabled={!!selectedLoc.locked}
              onClick={() => { setMoveMode(m => !m); setPickedEntryId(null); }}
              style={{ fontSize: '0.7rem', padding: '0.3rem 0.6rem' }}
              title={t(selectedLoc.locked ? 'loc.lockedArrangeHint' : 'loc.arrangeHint')}
            >
              {t(moveMode ? 'loc.doneArranging' : 'loc.arrange')}
            </button>
          )}
          <MenuButton
            label={t('loc.containerActions')}
            buttonClassName="kebab-menu-button"
            groups={[{ items: [
              { key: 'add', Icon: Plus, label: t(isBinderType ? 'loc.addPage' : 'loc.addCompartment'), disabled: !!selectedLoc.locked, onSelect: () => handleAddCompartment() },
              {
                key: 'removeLast', Icon: Trash2, label: t(isBinderType ? 'loc.removeLastPage' : 'loc.removeLastCompartment'),
                disabled: !!selectedLoc.locked || compartments.length <= 1 || (cardsByCompartment.get(compartments[compartments.length - 1]?.id) || []).length > 0,
                title: t(selectedLoc.locked ? 'loc.containerLockedShort' : 'loc.removeLastHint'),
                onSelect: () => handleRemoveCompartment(compartments[compartments.length - 1].id),
              },
              { key: 'resort', Icon: RefreshCw, label: t('loc.resortContainer'), disabled: !!selectedLoc.locked || (selectedLoc.total_cards || 0) === 0, onSelect: () => startResort() },
              { key: 'lock', Icon: Lock, label: t(selectedLoc.locked ? 'loc.unlockContainer' : 'loc.lockContainer'), title: t('loc.lockMenuHint'), onSelect: handleToggleContainerLock },
              ...(friends.on ? [{ key: 'share', Icon: Users, label: t('friends.share.fromStorage'), disabled: (selectedLoc.total_cards || 0) === 0, onSelect: () => setSharing(true) }] : []),
              { key: 'settings', Icon: Settings, label: t('loc.containerSettings'), disabled: !!selectedLoc.locked, onSelect: openContainerSettings },
              { key: 'delete', Icon: Trash2, label: t('loc.deleteContainer'), disabled: !!selectedLoc.locked, danger: true, onSelect: () => handleDeleteLocation(selectedLoc.id, selectedLoc.name) },
            ] }]}
          >
            <MoreVertical size={16} color="var(--text-secondary)" aria-hidden="true" />
          </MenuButton>
          </div>
        )}
      </div>

      {sharing && selectedLoc && <ShareDialog location={selectedLoc} onClose={() => setSharing(false)} showToast={showToast} />}

      {storage.selectMode && (
        <div className="glass-panel" style={{ padding: '0.6rem 0.8rem', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', background: 'rgba(255,71,71,0.08)' }}>
          <span style={{ fontWeight: 800, color: 'var(--text-strong)', fontSize: '0.8rem' }}>{t('bulk.selected', { count: storage.selectedIds.size })}</span>
          <button className="btn btn-secondary" style={{ fontSize: '0.68rem', padding: '0.25rem 0.5rem' }} onClick={() => storage.setSelectedIds(new Set(shownCards.map(c => c.entry_id)))}>{t('bulk.selectAll', { count: shownCards.length })}</button>
          <button className="btn btn-secondary" style={{ fontSize: '0.68rem', padding: '0.25rem 0.5rem' }} onClick={() => storage.setSelectedIds(new Set())}>{t('bulk.clear')}</button>
          <div style={{ width: '1px', height: '20px', background: 'var(--border-glass)' }} />
          <button
            className="btn btn-primary"
            style={{ fontSize: '0.68rem', padding: '0.25rem 0.6rem' }}
            disabled={!storage.selectedIds.size}
            onClick={() => storage.runBulk('move', null, t('loc.confirmRemoveFromStorage', { count: storage.selectedIds.size }))}
          >
            {t('loc.removeFromStorage')}
          </button>
          {onBulkEdited && (
            <StorageBulkEdit rows={cardsInActiveLocation.filter(c => storage.selectedIds.has(c.entry_id))} locations={locations}
              onDone={onBulkEdited} showToast={showToast} style={{ fontSize: '0.68rem', padding: '0.25rem 0.6rem' }} />
          )}
          <button
            className="btn btn-danger"
            style={{ fontSize: '0.68rem', padding: '0.25rem 0.6rem' }}
            disabled={!storage.selectedIds.size}
            onClick={() => storage.runBulk('delete', null, t('loc.confirmDeleteFromCollection', { count: storage.selectedIds.size }))}
          >
            {t('common.delete')}
          </button>
          <button className="btn btn-secondary" style={{ fontSize: '0.68rem', padding: '0.25rem 0.5rem', marginLeft: 'auto' }} onClick={storage.exitSelectMode}>{t('bulk.done')}</button>
        </div>
      )}
    </>
  );
}
