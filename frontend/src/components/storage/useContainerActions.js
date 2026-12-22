import { useState } from 'react';
import { evictedText, importContainerText } from '../../utils/storageQueries';
import { apiErrorText } from '../../utils/apiError';
import { ApiError, fetchJson, sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';

// What can be done to a whole container: create, import, delete, lock, save fields.
export default function useContainerActions({
  selectedLoc, activeLocationId, setActiveLocationId, fetchLocations, refreshAll, notifyChanged,
  showToast,
}) {
  const { t } = useT();
  // A refusal says why; a request that never got an answer is logged.
  const showFailure = (err, key) => {
    if (!(err instanceof ApiError)) console.error(err);
    showToast(err instanceof ApiError ? apiErrorText(t, err.body, key) : t(key));
  };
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
    } catch (err) { showFailure(err, 'loc.errCreate'); }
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
        showToast(error instanceof ApiError ? apiErrorText(t, error.body, 'loc.errCreate') : error.message);
      }
    };
    reader.onerror = () => showToast(t('settings.errReadFile'));
    reader.readAsText(file);
    event.target.value = '';
  };

  const handleDeleteLocation = async (locId, name) => {
    if (selectedLoc && selectedLoc.id === locId && selectedLoc.locked) {
      showToast(t('loc.lockedDelete'));
      return;
    }
    if (!window.confirm(t('loc.confirmDeleteContainer', { name }))) return;
    try {
      await fetchJson(`/api/locations/${locId}`, { method: 'DELETE' });
      showToast(t('loc.containerDeleted', { name }));
      if (activeLocationId === locId) setActiveLocationId(null);
      await refreshAll();
      notifyChanged();
    } catch (err) {
      console.error(err);
      showToast(t(err instanceof ApiError ? 'loc.errDelete' : 'loc.errDeleteGeneric'));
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
    } catch (err) { showFailure(err, 'loc.errUpdateContainer'); }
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
      console.error(err);
      showToast(t(err instanceof ApiError ? 'loc.errLock' : 'loc.errLockGeneric'));
    }
  };

  return {
  showCreate, setShowCreate, handleCreateLocation, handleContainerImportFile, handleDeleteLocation,
  handleUpdateLocationFields, handleToggleContainerLock,
  };
}
