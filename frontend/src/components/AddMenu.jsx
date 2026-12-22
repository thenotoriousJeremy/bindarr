import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Award, Camera, FileUp, Keyboard, Package, PackageOpen, Plus, Search, X } from 'lucide-react';
import Modal from './Modal';
import { useCurrentGame } from '../utils/currentGame';
import { hasFeature } from '../utils/games';
import { menuKeyTarget } from '../utils/menuKeys';
import { usePhone } from '../utils/useMediaQuery';
import { useT } from '../utils/i18n';

// Every way to add cards, in the order offered. On a phone the camera is first.
const WAYS = [
  ['find', Search], ['scan', Camera], ['rapid', Keyboard], ['slab', Award], ['import', FileUp], ['precon', PackageOpen], ['sealed', Package],
];

// "+ Add", in the header of every page: a menu of the ways to add cards, a sheet from
// the bottom edge on a phone. `onPick(way)` gets the first of a pair above.
export default function AddMenu({ onPick }) {
  const { t } = useT();
  const phone = usePhone();
  const game = useCurrentGame();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const button = useRef(null);
  const menu = useRef(null);
  const id = useId();

  const shown = WAYS.filter(([way]) => way !== 'precon' || hasFeature(game, 'precons'));
  const ways = phone ? [shown.find(([way]) => way === 'scan'), ...shown.filter(([way]) => way !== 'scan')] : shown;
  const show = () => {
    const r = button.current.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: Math.max(8, document.documentElement.clientWidth - r.right) });
    setOpen(true);
  };
  const close = (refocus) => {
    setOpen(false);
    if (refocus) button.current?.focus({ preventScroll: true });
  };
  const pick = (way) => { close(way !== 'find'); onPick(way); };

  useLayoutEffect(() => {
    if (open && !phone) menu.current?.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open, phone]);

  useEffect(() => {
    if (!open || phone) return undefined;
    const onDown = (e) => { if (!menu.current?.contains(e.target) && !button.current?.contains(e.target)) setOpen(false); };
    const onMoved = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', onMoved);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onMoved);
    };
  }, [open, phone]);

  const onKeyDown = (e) => {
    const items = [...menu.current.querySelectorAll('[role="menuitem"]')];
    const target = menuKeyTarget(e.key, items.indexOf(document.activeElement), items.length);
    if (target === null) return;
    e.preventDefault();
    if (target === 'close') close(true); else items[target].focus({ preventScroll: true });
  };

  const items = (menuItem) => ways.map(([way, Icon]) => (
    <button key={way} type="button" className="add-way" onClick={() => pick(way)} {...(menuItem ? { role: 'menuitem', tabIndex: -1 } : {})}>
      <span className="add-way-icon"><Icon size={18} aria-hidden="true" /></span>
      <span><b>{t(`addMenu.${way}`)}</b><small>{t(way === 'find' && phone ? 'addMenu.findHintPhone' : `addMenu.${way}Hint`)}</small></span>
    </button>
  ));

  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn btn-primary add-menu-button"
        aria-haspopup={phone ? 'dialog' : 'menu'}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={t('addMenu.title')}
        title={t('addMenu.title')}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); show(); } }}
      >
        <Plus size={18} aria-hidden="true" /> <span>{t('common.add')}</span>
      </button>
      {open && phone && createPortal(
        <Modal onClose={() => close(false)} labelledBy={`${id}-title`} overlayClassName="modal-overlay modal-overlay--sheet" className="add-sheet">
          <div className="add-sheet-head">
            <h2 id={`${id}-title`}>{t('addMenu.title')}</h2>
            <button type="button" className="finder-tool" onClick={() => close(false)} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          {items(false)}
        </Modal>,
        document.body
      )}
      {open && !phone && createPortal(
        // Keys are handled on the menu, whose items hold the focus while it is open.
        // eslint-disable-next-line jsx-a11y/interactive-supports-focus
        <div ref={menu} id={id} role="menu" aria-label={t('addMenu.title')} className="nav-more-menu add-menu" style={pos} onKeyDown={onKeyDown}>
          {items(true)}
        </div>,
        document.body
      )}
    </>
  );
}
