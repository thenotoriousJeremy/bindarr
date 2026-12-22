import { useState } from 'react';
import { evictedText } from '../../utils/storageQueries';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';

// What can be done to one row or page: add, move, rename, resize, lock, remove,
// and its filing rules.
export default function useCompartmentActions({
  selectedLoc, activeLocationId, compartments, isBinderType, setActiveCompartmentId,
  setActivePageIndex, fetchCompartments, fetchLocations, refreshAll, notifyChanged, showToast,
}) {
  const { t } = useT();
  const [capacityUpdatePending, setCapacityUpdatePending] = useState(null);

  // Per-compartment filing-rule editor.
  const [rulesComp, setRulesComp] = useState(null);
  const [compRuleDraft, setCompRuleDraft] = useState([]);

  const handleAddCompartment = async ({ before_id = null, after_id = null, idx = null } = {}) => {
    if (!selectedLoc) return;
    if (selectedLoc.locked) {
      showToast(t('loc.lockedAdd'));
      return;
    }
    try {
      const body = {};
      if (before_id !== null && before_id !== undefined) body.before_id = before_id;
      else if (after_id !== null && after_id !== undefined) body.after_id = after_id;
      else if (idx !== null && idx !== undefined) body.idx = idx;

      const res = await fetch(`/api/locations/${selectedLoc.id}/compartments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) { 
        const created = await res.json();
        showToast(t(isBinderType ? 'loc.pageAdded' : 'loc.rowAdded')); 
        await Promise.all([fetchCompartments(selectedLoc.id), fetchLocations()]);
        if (created && created.id) {
          setActiveCompartmentId(created.id);
          if (created.idx) setActivePageIndex(created.idx - 1);
        }
      }
      else showToast(t('loc.errAddCompartment'));
    } catch (err) { console.error(err); showToast(t('loc.errAddCompartmentGeneric')); }
  };

  const handleMoveCompartmentToBinder = async (compartmentId, targetLocationId) => {
    if (!targetLocationId || targetLocationId === activeLocationId) return;
    const compartment = compartments.find(c => c.id === compartmentId);
    if (selectedLoc?.locked || compartment?.locked) {
      showToast(t('loc.lockedMove'));
      return;
    }
    try {
      const res = await fetch(`/api/compartments/${compartmentId}/reorder`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: targetLocationId, idx: 1 })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(t('loc.compartmentMoved'));
        await Promise.all([fetchLocations(), fetchCompartments(activeLocationId)]);
      } else {
        const friendlyError = (data.error || '').toLowerCase().includes('do not match the destination binder rules')
          ? t('loc.moveRuleMismatch')
          : apiErrorText(t, data, 'loc.errMove');
        showToast(friendlyError);
      }
    } catch (err) {
      console.error(err);
      showToast(t('loc.errMove'));
    }
  };

  const handleReorderCompartment = async (compartmentId, { before_id = null, after_id = null } = {}) => {
    const compartment = compartments.find(c => c.id === compartmentId);
    if (!selectedLoc || selectedLoc.locked || compartment?.locked) {
      showToast(t('loc.lockedMove'));
      return;
    }
    try {
      const body = { location_id: selectedLoc.id };
      if (before_id !== null && before_id !== undefined) body.before_id = before_id;
      else if (after_id !== null && after_id !== undefined) body.after_id = after_id;
      const res = await fetch(`/api/compartments/${compartmentId}/reorder`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast(t('loc.compartmentMoved'));
        await Promise.all([fetchCompartments(selectedLoc.id), fetchLocations()]);
      } else {
        showToast(apiErrorText(t, data, 'loc.errMove'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('loc.errMove'));
    }
  };

  const handleRemoveCompartment = async (compartmentId) => {
    if (!selectedLoc) return;
    if (selectedLoc.locked) {
      showToast(t('loc.lockedRemove'));
      return;
    }
    if (!window.confirm(t('loc.confirmRemoveCompartment'))) return;
    try {
      const res = await fetch(`/api/compartments/${compartmentId}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) { showToast(t('loc.compartmentRemoved')); await Promise.all([fetchCompartments(activeLocationId), fetchLocations()]); }
      else showToast(apiErrorText(t, data, 'loc.errRemoveCompartment'));
    } catch (err) { console.error(err); showToast(t('loc.errRemoveCompartment')); }
  };

  // Lock/unlock a row/page: filing skips locked ones (existing cards stay).
  // Uses the working /locations/:id/compartments/:comp_id route.
  const handleToggleCompartmentLock = async (compartmentId, locked) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedRowLocks'));
      return;
    }
    if (!activeLocationId) return;
    try {
      const res = await fetch(`/api/locations/${activeLocationId}/compartments/${compartmentId}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locked })
      });
      if (res.ok) { showToast(t(locked ? 'loc.rowLocked' : 'loc.rowUnlocked')); await fetchCompartments(activeLocationId); }
      else showToast(t('loc.errLock'));
    } catch (err) { console.error(err); showToast(t('loc.errLockGeneric')); }
  };

  const handleRenameCompartment = async (compartmentId, label) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedRename'));
      return;
    }
    try {
      const res = await fetch(`/api/compartments/${compartmentId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) });
      if (!res.ok) showToast(apiErrorText(t, await res.json().catch(() => null), 'loc.errRename'));
      await fetchCompartments(activeLocationId);
    } catch (err) { console.error(err); showToast(t('loc.errRename')); }
  };

  const handleSetCapacity = async (compartmentId, capacity, forceUpdateAll = false) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedCapacity'));
      return;
    }
    if (compartments.length > 1 && !forceUpdateAll && !capacityUpdatePending) {
      setCapacityUpdatePending({ id: compartmentId, capacity });
      return;
    }
    const updateAll = forceUpdateAll || false;
    try {
      const res = await fetch(`/api/compartments/${compartmentId}${updateAll ? '?updateAll=true' : ''}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capacity }) });
      if (!res.ok) showToast(apiErrorText(t, await res.json().catch(() => null), 'loc.errResize'));
      await fetchCompartments(activeLocationId);
    } catch (err) { console.error(err); showToast(t('loc.errResize')); }
  };

  const openCompartmentRules = (comp) => {
    let draft = [];
    const cfg = comp.rule_config;
    if (cfg) {
      try {
        const p = typeof cfg === 'string' ? JSON.parse(cfg) : cfg;
        draft = Array.isArray(p) ? p : (p.rules || []);
      } catch { draft = []; }
    }
    setCompRuleDraft(draft);
    setRulesComp(comp);
  };

  const saveCompartmentRules = async () => {
    if (!rulesComp) return;
    try {
      const res = await fetch(`/api/compartments/${rulesComp.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rule_config: compRuleDraft.length > 0 ? { rules: compRuleDraft } : null })
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        showToast(evictedText(t, data, 'loc.compartmentRulesUpdated', 'loc.compartmentRulesUpdatedEvicted'));
        setRulesComp(null);
        await refreshAll();
        notifyChanged();
      } else {
        showToast(t('loc.errRowRules'));
      }
    } catch (err) { console.error(err); showToast(t('loc.errRowRulesGeneric')); }
  };

  return {
  capacityUpdatePending, setCapacityUpdatePending, rulesComp, setRulesComp, compRuleDraft,
  setCompRuleDraft, handleAddCompartment, handleMoveCompartmentToBinder, handleReorderCompartment,
  handleRemoveCompartment, handleToggleCompartmentLock, handleRenameCompartment, handleSetCapacity,
  openCompartmentRules, saveCompartmentRules,
  };
}
