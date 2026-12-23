import { useState } from 'react';
import { evictedText, importContainerText } from '../../utils/storageQueries';
import { apiErrorText, failureText } from '../../utils/apiError';
import { ApiError, fetchJson, sendJson } from '../../utils/request';
import { trashUndo, undoToast } from '../../utils/undo';
import { useT } from '../../utils/i18n';

// What can be done to a whole container: create, import, delete, lock, save fields.
export default function useContainerActions({
  selectedLoc, activeLocationId, setActiveLocationId, fetchLocations, refreshAll, notifyChanged,
  showToast,
}) {
  const { t } = useT();
  const [showCreate, setShowCreate] = useState(false);

  // Receives the full payload built by the create wizard.
  const handleCreateLocation = async (payload) => {
    try {
      const { data } = await sendJson('/api/locations', 'POST', payload);
      showToast(t('loc.containerCreated'));
      setShowCreate(false);
      await fetchLocations();
      setActiveLocationId(data.id);
      notifyChanged();
    } catch (err) { showToast(failureText(t, err, 'loc.errCreate'), { error: true }); }
  };

  const handleContainerImportFile = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    const name = file.name.replace(/\.[^.]+$/, '');
    reader.onload = async () => {
      try {
        const { data } = await sendJson('/api/import-container', 'POST', { data: String(reader.result || ''), name });
        showToast(importContainerText(t, data, name));
        setActiveLocationId(data.id);
        await refreshAll();
        notifyChanged();
      } catch (error) {
        console.error(error);
        showToast(error instanceof ApiError ? apiErrorText(t, error.body, 'loc.errCreate') : error.message, { error: true });
      }
    };
    reader.onerror = () => showToast(t('settings.errReadFile'), { error: true });
    reader.readAsText(file);
    event.target.value = '';
  };

  const handleDeleteLocation = async (locId, name) => {
    if (selectedLoc && selectedLoc.id === locId && selectedLoc.locked) {
      showToast(t('loc.lockedDelete'));
      return;
    }
    try {
      const { data } = await fetchJson(`/api/locations/${locId}`, { method: 'DELETE' });
      showToast(t('loc.containerDeleted', { name }), undoToast(trashUndo(data), { showToast, t, onDone: async () => { await refreshAll(); notifyChanged(); } }));
      if (activeLocationId === locId) setActiveLocationId(null);
      await refreshAll();
      notifyChanged();
    } catch (err) {
      showToast(failureText(t, err, 'loc.errDelete'), { error: true });
    }
  };

  const handleUpdateLocationFields = async (fields) => {
    if (!selectedLoc) return;
    if (selectedLoc.locked && !('locked' in fields)) {
      showToast(t('loc.lockedSettings'));
      return;
    }
    try {
      const { data } = await sendJson(`/api/locations/${selectedLoc.id}`, 'PUT', fields);
      showToast(evictedText(t, data, 'loc.containerUpdated', 'loc.containerUpdatedEvicted'));
      await refreshAll();
      notifyChanged();
    } catch (err) { showToast(failureText(t, err, 'loc.errUpdateContainer'), { error: true }); }
  };

  // Lock/unlock a whole container: filing (and overflow) skip it entirely.
  const handleToggleContainerLock = async () => {
    if (!selectedLoc) return;
    const next = !selectedLoc.locked;
    try {
      await sendJson(`/api/locations/${selectedLoc.id}`, 'PUT', { locked: next });
      showToast(t(next ? 'loc.containerLocked' : 'loc.containerUnlocked', { name: selectedLoc.name }));
      await fetchLocations();
    } catch (err) {
      showToast(failureText(t, err, 'loc.errLock'), { error: true });
    }
  };

  return {
  showCreate, setShowCreate, handleCreateLocation, handleContainerImportFile, handleDeleteLocation,
  handleUpdateLocationFields, handleToggleContainerLock,
  };
}
