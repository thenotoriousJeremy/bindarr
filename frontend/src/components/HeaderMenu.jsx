import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Modal from './Modal';
import { menuKeyTarget } from '../utils/menuKeys';
import { usePhone } from '../utils/useMediaQuery';
import { useT } from '../utils/i18n';

const ENTRIES = '[role^="menuitem"]';
const GAP = 6;

// A button in the header with a menu under it; on a phone, a sheet from the bottom edge.
//
//   title     what the menu is called, and the sheet's heading, with `sub` under it
//   side      which edge of the button the menu lines up with, 'left' or 'right'
//   dim       the page behind it is dimmed
//   button    the button's own props; `face(open)` draws what is on it
//   children  (entry, close) => what is in it. Whatever can be pressed takes the props
//             entry(role) gives, and close(true) puts the focus back on the button
//
// `ref` gives open(), for a key that does the same.
export default function HeaderMenu({ ref, title, sub, side = 'left', dim = false, className, button, face, children }) {
  const { t } = useT();
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const opener = useRef(null);
  const menu = useRef(null);
  const id = useId();

  const show = () => {
    const r = opener.current.getBoundingClientRect();
    const edge = side === 'left' ? r.left : document.documentElement.clientWidth - r.right;
    setPos({ top: r.bottom + GAP, [side]: Math.max(8, edge) });
    setOpen(true);
  };
  useImperativeHandle(ref, () => ({ open: show }));
  const close = (refocus) => {
    setOpen(false);
    if (refocus) opener.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (!open || phone) return;
    (menu.current?.querySelector(`${ENTRIES}[aria-checked="true"]`) || menu.current?.querySelector(ENTRIES))?.focus({ preventScroll: true });
  }, [open, phone]);

  useEffect(() => {
    if (!open || phone) return undefined;
    const onDown = (e) => { if (!menu.current?.contains(e.target) && !opener.current?.contains(e.target)) setOpen(false); };
    const onMoved = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', onMoved);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onMoved);
    };
  }, [open, phone]);

  const onKeyDown = (e) => {
    const entries = [...menu.current.querySelectorAll(ENTRIES)];
    const target = menuKeyTarget(e.key, entries.indexOf(document.activeElement), entries.length);
    if (target === null) return;
    e.preventDefault();
    if (target === 'close') close(true); else entries[target].focus({ preventScroll: true });
  };

  const entry = (role = 'menuitem') => (phone ? {} : { role, tabIndex: -1 });

  return (
    <>
      <button
        ref={opener}
        type="button"
        {...button}
        aria-haspopup={phone ? 'dialog' : 'menu'}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); show(); } }}
      >
        {face(open)}
      </button>
      {open && phone && createPortal(
        <Modal onClose={() => close(false)} labelledBy={`${id}-title`} overlayClassName="modal-overlay modal-overlay--sheet" className="add-sheet">
          <div className="add-sheet-head">
            <div>
              <h2 id={`${id}-title`}>{title}</h2>
              {sub && <p>{sub}</p>}
            </div>
            <button type="button" className="finder-tool" onClick={() => close(false)} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
          </div>
          {children(entry, close)}
        </Modal>,
        document.body
      )}
      {open && !phone && createPortal(
        <>
          {dim && <div className="finder-dim" />}
          {/* Keys are handled on the menu, whose entries hold the focus while it is open. */}
          {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
          <div ref={menu} id={id} role="menu" aria-label={title} className={`header-menu ${className}`} style={pos} onKeyDown={onKeyDown}>
            {children(entry, close)}
          </div>
        </>,
        document.body
      )}
    </>
  );
}
