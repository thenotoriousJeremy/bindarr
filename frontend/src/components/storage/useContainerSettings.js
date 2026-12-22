import { useState } from 'react';
import { useT } from '../../utils/i18n';

// The Container Settings dialog's drafts, and saving them.
export default function useContainerSettings({
  selectedLoc, isBinderType, compartments, showToast, fetchCompartments, fetchLocations,
  handleUpdateLocationFields, startResort,
}) {
  const { t } = useT();
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [sortDraft, setSortDraft] = useState([]);
  const [filterDraft, setFilterDraft] = useState([]);
  const [nameDraft, setNameDraft] = useState('');
  const [capacityDraft, setCapacityDraft] = useState('');
  const [countDraft, setCountDraft] = useState('');
  const [stackingDraft, setStackingDraft] = useState(false);
  // Binder page width in pockets: '' = automatic (from the page capacity).
  const [columnsDraft, setColumnsDraft] = useState('');
  // Fixed slots by collector number: null = off, else rows of { set_id, start_slot, max_number }.
  const [fixedDraft, setFixedDraft] = useState(null);

  // Seed the Container Settings drafts from the open container (kebab menu).
  const openContainerSettings = () => {
    let sDraft = [];
    if (selectedLoc.sort_order && selectedLoc.sort_order.startsWith('[')) {
      try { sDraft = JSON.parse(selectedLoc.sort_order); } catch { /* ignore */ }
    } else if (selectedLoc.sort_order && selectedLoc.sort_order !== 'custom') {
      if (selectedLoc.sort_order === 'name-asc') sDraft = [{id: '1', by:'name', dir:'asc'}];
      else if (selectedLoc.sort_order === 'price-desc') sDraft = [{id: '1', by:'price', dir:'desc'}];
      else if (selectedLoc.sort_order === 'set-number') sDraft = [{id: '1', by:'set', dir:'asc'}];
      else if (selectedLoc.sort_order === 'set-number-printing') sDraft = [{id: '1', by:'set', dir:'asc'}, {id: '2', by:'printing', dir:'asc'}];
      else if (selectedLoc.sort_order === 'type-name') sDraft = [{id: '1', by:'type', dir:'asc'}, {id: '2', by:'name', dir:'asc'}];
      else if (selectedLoc.sort_order === 'language') sDraft = [{id: '1', by:'language', dir:'asc'}];
    }
    setSortDraft(sDraft);

    let fDraft = [];
    if (selectedLoc.rule_type === 'compound') {
      try {
        const cfg = typeof selectedLoc.rule_config === 'string' ? JSON.parse(selectedLoc.rule_config) : selectedLoc.rule_config;
        fDraft = cfg?.rules || [];
      } catch { /* ignore */ }
    } else if (selectedLoc.rule_type === 'alphabetical_range') {
      let cfg = {};
      try { cfg = typeof selectedLoc.rule_config === 'string' ? JSON.parse(selectedLoc.rule_config) : selectedLoc.rule_config; } catch { /* ignore */ }
      if (cfg?.start) fDraft.push({ id: '1', action: 'include', field: 'name', operator: '>=', value: cfg.start });
      if (cfg?.end) fDraft.push({ id: '2', action: 'include', field: 'name', operator: '<=', value: cfg.end });
    }
    setFilterDraft(fDraft);

    setNameDraft(selectedLoc.name || '');
    setStackingDraft(!!selectedLoc.allow_stacking);
    setColumnsDraft(selectedLoc.page_columns ? String(selectedLoc.page_columns) : '');
    let fixed = null;
    try { fixed = selectedLoc.fixed_slots ? JSON.parse(selectedLoc.fixed_slots) : null; } catch { /* ignore */ }
    setFixedDraft(Array.isArray(fixed) && fixed.length > 0 ? fixed.map(r => ({ ...r, max_number: r.max_number ?? '' })) : null);
    setCountDraft(String(compartments.length));
    const caps = compartments.map(c => c.capacity);
    const uniform = caps.length > 0 && caps.every(c => c === caps[0]);
    setCapacityDraft(uniform ? String(caps[0]) : '');

    setShowRulesModal(true);
  };

  // Save the Container Settings modal: rename, sort/filter rules, and a
  // one-shot capacity applied to every row/page. Switching to Custom freezes
  // the current order server-side; a structured sort change offers a re-sort.
  const saveContainerSettings = async () => {
    if (!selectedLoc) return;
    const newSort = sortDraft.length > 0 ? JSON.stringify(sortDraft) : 'custom';
    const sortChanged = newSort !== selectedLoc.sort_order;

    const fixedRows = (fixedDraft || []).filter(r => r.set_id).map(r => ({
      set_id: r.set_id,
      start_slot: parseInt(r.start_slot, 10) || 1,
      max_number: r.max_number === '' || r.max_number == null ? null : parseInt(r.max_number, 10)
    }));
    const fixedSlots = fixedRows.length > 0 ? fixedRows : null;
    const fixedChanged = JSON.stringify(fixedSlots) !== (selectedLoc.fixed_slots || 'null');

    const fields = {
      sort_order: newSort,
      rule_type: filterDraft.length > 0 ? 'compound' : 'any',
      rule_config: filterDraft.length > 0 ? JSON.stringify({ rules: filterDraft }) : null,
      allow_stacking: stackingDraft,
      fixed_slots: fixedSlots,
    };
    if (isBinderType) fields.page_columns = columnsDraft === '' ? null : parseInt(columnsDraft, 10);
    const trimmedName = (nameDraft || '').trim();
    if (trimmedName && trimmedName !== selectedLoc.name) fields.name = trimmedName;

    // Fewer pages/rows sends whatever the cut ones hold to Unsorted: say how many
    // before anything is saved, so backing out leaves the container untouched.
    const shrinkTo = parseInt(countDraft, 10);
    if (shrinkTo > 0 && shrinkTo < compartments.length) {
      let message = t('loc.confirmShrinkUnknown');
      try {
        const res = await fetch(`/api/locations/${selectedLoc.id}/shrink-preview?count=${shrinkTo}`);
        if (res.ok) {
          const { wouldMove } = await res.json();
          message = wouldMove > 0 ? t('loc.confirmShrink', { count: wouldMove }) : null;
        }
      } catch (err) { console.error(err); }
      if (message && !window.confirm(message)) return;
    }

    await handleUpdateLocationFields(fields);

    const capNum = parseInt(capacityDraft, 10);
    if (capNum > 0 && compartments[0] && capNum !== compartments[0].capacity) {
      try {
        await fetch(`/api/compartments/${compartments[0].id}?updateAll=true`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capacity: capNum })
        });
      } catch (err) { console.error(err); showToast(t('loc.errResizeRows')); }
    }

    const targetCount = parseInt(countDraft, 10);
    if (!isNaN(targetCount) && targetCount > 0 && targetCount !== compartments.length) {
      try {
        if (targetCount > compartments.length) {
          const toAdd = targetCount - compartments.length;
          for (let i = 0; i < toAdd; i++) {
            await fetch(`/api/locations/${selectedLoc.id}/compartments`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({})
            });
          }
        } else if (targetCount < compartments.length) {
          const trailing = compartments.slice(targetCount);
          for (const comp of trailing) {
            await fetch(`/api/locations/${selectedLoc.id}/compartments/${comp.id}`, { method: 'DELETE' });
          }
        }
      } catch (err) {
        console.error(err);
        showToast(t('loc.errPageCount'));
      }
    }

    await Promise.all([fetchCompartments(selectedLoc.id), fetchLocations()]);

    setShowRulesModal(false);

    if ((fixedChanged || (sortChanged && newSort !== 'custom')) && (selectedLoc.total_cards || 0) > 0) {
      if (window.confirm(t('loc.confirmResortAfterChange'))) {
        startResort(true);
      }
    }
  };

  return {
  showRulesModal, setShowRulesModal, sortDraft, setSortDraft, filterDraft, setFilterDraft,
  nameDraft, setNameDraft, capacityDraft, setCapacityDraft, countDraft, setCountDraft,
  stackingDraft, setStackingDraft, columnsDraft, setColumnsDraft, fixedDraft, setFixedDraft,
  openContainerSettings, saveContainerSettings,
  };
}
