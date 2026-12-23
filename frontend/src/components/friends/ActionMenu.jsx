import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis } from 'lucide-react';
import { menuKeyTarget } from '../../utils/menuKeys';

// A "⋯" button and its menu. `items` is [{ key, label, Icon, danger, run }], and falsy ones
// are left out. With `children` and `className` it is another button, and with `row` its
// items are pictures side by side ({ emoji, chosen } instead of an Icon).
//
// The menu is drawn in <body>, next to the button: a post is painted on its own
// (content-visibility, friends.css), which would cut off a menu drawn inside it. Keys and
// closing work as in the tab bar's More menu (NavMoreMenu.jsx).
const ROOM = 44;   // for each item, to decide whether the menu fits below

const SIDEWAYS = { ArrowRight: 'ArrowDown', ArrowLeft: 'ArrowUp' };

export default function ActionMenu({ label, items, row = false, className = 'friend-menu-button', children }) {
  const [place, setPlace] = useState(null);   // where it is open, or null
  const button = useRef(null);
  const menu = useRef(null);
  const id = useId();
  const shown = items.filter(Boolean);

  const open = () => {
    const box = button.current.getBoundingClientRect();
    const side = row ? { left: Math.max(8, box.left) } : { right: Math.max(8, window.innerWidth - box.right) };
    const fits = box.bottom + (row ? 1 : shown.length) * ROOM < window.innerHeight;
    setPlace(fits ? { ...side, top: box.bottom + 4 } : { ...side, bottom: window.innerHeight - box.top + 4 });
  };
  const close = () => {
    setPlace(null);
    button.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (place) menu.current.querySelector('[role^="menuitem"]')?.focus({ preventScroll: true });
  }, [place]);

  useEffect(() => {
    if (!place) return undefined;
    const drop = () => setPlace(null);
    const outside = (e) => { if (!menu.current?.contains(e.target) && !button.current?.contains(e.target)) drop(); };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', drop);
    window.addEventListener('scroll', drop, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', drop);
      window.removeEventListener('scroll', drop);
    };
  }, [place]);

  const onKeyDown = (e) => {
    const entries = [...menu.current.querySelectorAll('[role^="menuitem"]')];
    const target = menuKeyTarget((row && SIDEWAYS[e.key]) || e.key, entries.indexOf(document.activeElement), entries.length);
    if (target === null) return;
    e.preventDefault();
    if (target === 'close') close();
    else entries[target].focus({ preventScroll: true });
  };

  return (
    <>
      <button
        ref={button} type="button" className={className} onClick={() => (place ? close() : open())}
        aria-haspopup="menu" aria-expanded={!!place} aria-controls={place ? id : undefined} aria-label={label} title={label}
      >
        {children || <Ellipsis size={18} aria-hidden="true" />}
      </button>
      {place && createPortal(
        // Keys are handled on the menu, which holds the focus while it is open.
        // eslint-disable-next-line jsx-a11y/interactive-supports-focus
        <div ref={menu} id={id} role="menu" aria-label={label} className={`friend-menu${row ? ' friend-react-menu' : ''}`} style={place} onKeyDown={onKeyDown}>
          {shown.map(({ key, label: text, Icon, danger, emoji, chosen, run }) => (emoji ? (
            <button key={key} type="button" role="menuitemradio" aria-checked={!!chosen} tabIndex={-1} aria-label={text} title={text} onClick={() => { close(); run(); }}>{emoji}</button>
          ) : (
            <button key={key} type="button" role="menuitem" tabIndex={-1} className={`friend-menu-item${danger ? ' friend-danger' : ''}`} onClick={() => { close(); run(); }}>
              <Icon size={16} aria-hidden="true" />
              <span>{text}</span>
            </button>
          )))}
        </div>,
        document.body,
      )}
    </>
  );
}
