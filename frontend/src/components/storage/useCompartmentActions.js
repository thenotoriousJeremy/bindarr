import { useState } from 'react';
import { evictedText } from '../../utils/storageQueries';
import { failureText } from '../../utils/apiError';
import { ApiError, sendJson } from '../../utils/request';
import { trashUndo, undoToast } from '../../utils/undo';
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

      const { data: created } = await sendJson(`/api/locations/${selectedLoc.id}/compartments`, 'POST', body);
      showToast(t(isBinderType ? 'loc.pageAdded' : 'loc.rowAdded'));
      await Promise.all([fetchCompartments(selectedLoc.id), fetchLocations()]);
      if (created && created.id) {
        setActiveCompartmentId(created.id);
        if (created.idx) setActivePageIndex(created.idx - 1);
      }
    } catch (err) {
      showToast(failureText(t, err, 'loc.errAddCompartment'), { error: true });
    }
  };

  const handleMoveCompartmentToBinder = async (compartmentId, targetLocationId) => {
    if (!targetLocationId || targetLocationId === activeLocationId) return;
    const compartment = compartments.find(c => c.id === compartmentId);
    if (selectedLoc?.locked || compartment?.locked) {
      showToast(t('loc.lockedMove'));
      return;
    }
    try {
      await sendJson(`/api/compartments/${compartmentId}/reorder`, 'PATCH', { location_id: targetLocationId, idx: 1 });
      showToast(t('loc.compartmentMoved'));
      await Promise.all([fetchLocations(), fetchCompartments(activeLocationId)]);
    } catch (err) {
      if ((err.body?.error || '').toLowerCase().includes('do not match the destination binder rules')) showToast(t('loc.moveRuleMismatch'));
      else showToast(failureText(t, err, 'loc.errMove'), { error: true });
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
      await sendJson(`/api/compartments/${compartmentId}/reorder`, 'PATCH', body);
      showToast(t('loc.compartmentMoved'));
      await Promise.all([fetchCompartments(selectedLoc.id), fetchLocations()]);
    } catch (err) { showToast(failureText(t, err, 'loc.errMove'), { error: true }); }
  };

  const handleRemoveCompartment = async (compartmentId) => {
    if (!selectedLoc) return;
    if (selectedLoc.locked) {
      showToast(t('loc.lockedRemove'));
      return;
    }
    try {
      const { data } = await sendJson(`/api/compartments/${compartmentId}`, 'DELETE');
      showToast(t('loc.compartmentRemoved'), undoToast(trashUndo(data), {
        showToast, t, onDone: async () => { await Promise.all([fetchCompartments(activeLocationId), refreshAll()]); notifyChanged(); }
      }));
      await Promise.all([fetchCompartments(activeLocationId), refreshAll()]);
      notifyChanged();
    } catch (err) { showToast(failureText(t, err, 'loc.errRemoveCompartment'), { error: true }); }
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
      await sendJson(`/api/locations/${activeLocationId}/compartments/${compartmentId}`, 'PUT', { locked });
      showToast(t(locked ? 'loc.rowLocked' : 'loc.rowUnlocked'));
      await fetchCompartments(activeLocationId);
    } catch (err) {
      showToast(failureText(t, err, 'loc.errLock'), { error: true });
    }
  };

  const handleRenameCompartment = async (compartmentId, label) => {
    if (selectedLoc?.locked) {
      showToast(t('loc.lockedRename'));
      return;
    }
    try {
      // A refusal is shown and the pages are read again, so the old name comes back.
      await sendJson(`/api/compartments/${compartmentId}`, 'PATCH', { label })
        .catch((err) => { if (!(err instanceof ApiError)) throw err; showToast(failureText(t, err, 'loc.errRename'), { error: true }); });
      await fetchCompartments(activeLocationId);
    } catch (err) { showToast(failureText(t, err, 'loc.errRename'), { error: true }); }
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
      await sendJson(`/api/compartments/${compartmentId}${updateAll ? '?updateAll=true' : ''}`, 'PATCH', { capacity })
        .catch((err) => { if (!(err instanceof ApiError)) throw err; showToast(failureText(t, err, 'loc.errResize'), { error: true }); });
      await fetchCompartments(activeLocationId);
    } catch (err) { showToast(failureText(t, err, 'loc.errResize'), { error: true }); }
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
      const { data } = await sendJson(`/api/compartments/${rulesComp.id}`, 'PATCH',
        { rule_config: compRuleDraft.length > 0 ? { rules: compRuleDraft } : null });
      showToast(evictedText(t, data, 'loc.compartmentRulesUpdated', 'loc.compartmentRulesUpdatedEvicted'));
      setRulesComp(null);
      await refreshAll();
      notifyChanged();
    } catch (err) {
      showToast(failureText(t, err, 'loc.errRowRules'), { error: true });
    }
  };

  return {
  capacityUpdatePending, setCapacityUpdatePending, rulesComp, setRulesComp, compRuleDraft,
  setCompRuleDraft, handleAddCompartment, handleMoveCompartmentToBinder, handleReorderCompartment,
  handleRemoveCompartment, handleToggleCompartmentLock, handleRenameCompartment, handleSetCapacity,
  openCompartmentRules, saveCompartmentRules,
  };
}
