import { useState } from 'react';
import { evictedText, importContainerText } from '../../utils/storageQueries';
import { apiErrorText } from '../../utils/apiError';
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
      const res = await fetch('/api/locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) {
        showToast(t('loc.containerCreated'));
        setShowCreate(false);
        await fetchLocations();
        setActiveLocationId(data.id);
        notifyChanged();
      } else {
        showToast(apiErrorText(t, data, 'loc.errCreate'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('loc.errCreate'));
    }
  };

  const handleContainerImportFile = (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    const name = file.name.replace(/\.[^.]+$/, '');
    reader.onload = async () => {
      try {
        const response = await fetch('/api/import-container', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: String(reader.result || ''), name })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(apiErrorText(t, data, 'loc.errCreate'));
        showToast(importContainerText(t, data, name));
        setActiveLocationId(data.id);
        await refreshAll();
        notifyChanged();
      } catch (error) {
        console.error(error);
        showToast(error.message);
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
      const res = await fetch(`/api/locations/${locId}`, { method: 'DELETE' });
      if (res.ok) {
        showToast(t('loc.containerDeleted', { name }));
        if (activeLocationId === locId) setActiveLocationId(null);
        await refreshAll();
        notifyChanged();
      } else {
        showToast(t('loc.errDelete'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('loc.errDeleteGeneric'));
    }
  };

  const handleUpdateLocationFields = async (fields) => {
    if (!selectedLoc) return;
    if (selectedLoc.locked && !('locked' in fields)) {
      showToast(t('loc.lockedSettings'));
      return;
    }
    try {
      const res = await fetch(`/api/locations/${selectedLoc.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields)
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        showToast(evictedText(t, data, 'loc.containerUpdated', 'loc.containerUpdatedEvicted'));
        await refreshAll();
        notifyChanged();
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(apiErrorText(t, data, 'loc.errUpdateContainer'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('loc.errUpdateContainer'));
    }
  };

  // Lock/unlock a whole container: filing (and overflow) skip it entirely.
  const handleToggleContainerLock = async () => {
    if (!selectedLoc) return;
    const next = !selectedLoc.locked;
    try {
      const res = await fetch(`/api/locations/${selectedLoc.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked: next })
      });
      if (res.ok) { showToast(t(next ? 'loc.containerLocked' : 'loc.containerUnlocked', { name: selectedLoc.name })); await fetchLocations(); }
      else showToast(t('loc.errLock'));
    } catch (err) { console.error(err); showToast(t('loc.errLockGeneric')); }
  };

  return {
  showCreate, setShowCreate, handleCreateLocation, handleContainerImportFile, handleDeleteLocation,
  handleUpdateLocationFields, handleToggleContainerLock,
  };
}
