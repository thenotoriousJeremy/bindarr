import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, Edit3, Filter, Grid3x3, Lock, MoreVertical, Plus, Trash2, Unlock } from 'lucide-react';
import MenuButton from '../MenuButton';
import Modal from '../Modal';
import { useT } from '../../utils/i18n';
import { pageActions, moveChoice } from '../../utils/pageActions';
import './PageMenu.css';

const ICONS = {
  insertBefore: Plus, insertAfter: Plus, rename: Edit3, rules: Filter, capacity: Grid3x3,
  lock: Lock, unlock: Unlock, move: ArrowLeftRight, remove: Trash2,
};

// One button holding everything that can be done to a binder page or box row.
// An action is offered when its handler is given.
export default function PageMenu(props) {
  const {
    kind = 'page', compartment, containerLocked, onSetCapacity,
    reorderTargets = [], moveTargetLocations = [], onReorderBefore, onReorderAfter, onMoveToLocation,
  } = props;
  const { t } = useT();
  const [dialog, setDialog] = useState(null); // 'move' | 'capacity'
  const [destination, setDestination] = useState('');
  const [capacity, setCapacity] = useState('');
  const open = (which) => {
    setDestination('');
    setCapacity(String(compartment.capacity));
    setDialog(which);
  };
  const groups = pageActions(props).map(group => ({
    items: group.items.map(item => ({
      ...item,
      label: t(item.label, item.vars),
      hint: item.hint && t(item.hint, item.vars),
      Icon: ICONS[item.key],
      onSelect: item.onSelect || (() => open(item.key)),
    })),
  }));
  const name = compartment.display_label;
  const label = t('deck.cardMenu', { name });
  const lockedNote = containerLocked ? t('page.containerLockedNote')
    : compartment.locked ? t(kind === 'row' ? 'page.rowLockedNote' : 'page.pageLockedNote') : null;

  const submit = (e) => {
    e.preventDefault();
    if (dialog === 'move') {
      moveChoice(destination, { onReorderBefore, onReorderAfter, onMoveToLocation });
    } else {
      const value = parseInt(capacity, 10);
      if (value > 0 && value !== compartment.capacity) onSetCapacity(value);
    }
    setDialog(null);
  };
  const pageOption = (where, page) => (
    <option key={`${where}-${page.id}`} value={`${where}:${page.id}`}>
      {t(where === 'before' ? 'page.moveBefore' : 'page.moveAfter', { name: page.display_label })}
    </option>
  );

  return (
    <>
      <MenuButton label={label} groups={groups} note={lockedNote} buttonClassName="kebab-menu-button page-menu-button">
        <MoreVertical size={16} aria-hidden="true" />
      </MenuButton>
      {dialog && createPortal(
        <Modal onClose={() => setDialog(null)} labelledBy="page-dialog-title" dirty={dialog === 'capacity' && capacity !== String(compartment.capacity)} className="glass-panel page-dialog">
          <form onSubmit={submit} className="page-dialog-form">
            <h3 id="page-dialog-title">{t(dialog === 'move' ? 'page.moveTitle' : 'page.capacityTitle', { name })}</h3>
            {dialog === 'move' ? (
              <label>
                {t('page.moveWhere')}
                <select className="select-control" value={destination} onChange={(e) => setDestination(e.target.value)} data-autofocus>
                  <option value="">{t('page.moveChoose')}</option>
                  {reorderTargets.length > 0 && onReorderBefore && (
                    <optgroup label={t('page.moveWithin')}>
                      {reorderTargets.map(page => pageOption('before', page))}
                      {reorderTargets.map(page => pageOption('after', page))}
                    </optgroup>
                  )}
                  {moveTargetLocations.length > 0 && onMoveToLocation && (
                    <optgroup label={t('page.moveOtherBinder')}>
                      {moveTargetLocations.map(loc => <option key={loc.id} value={`binder:${loc.id}`}>{loc.name}</option>)}
                    </optgroup>
                  )}
                </select>
              </label>
            ) : (
              <label>
                {t(kind === 'row' ? 'page.capacityRow' : 'page.capacityPage')}
                <input type="number" min="1" className="input-control" value={capacity} onChange={(e) => setCapacity(e.target.value)} data-autofocus />
              </label>
            )}
            <div className="page-dialog-buttons">
              <button type="button" className="btn btn-secondary" onClick={() => setDialog(null)}>{t('common.cancel')}</button>
              <button type="submit" className="btn btn-primary" disabled={dialog === 'move' && !destination}>
                {t(dialog === 'move' ? 'page.moveConfirm' : 'common.save')}
              </button>
            </div>
          </form>
        </Modal>,
        document.body,
      )}
    </>
  );
}
