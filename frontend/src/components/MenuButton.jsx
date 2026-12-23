import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { menuKeyTarget } from '../utils/menuKeys';
import './MenuButton.css';

// A button that opens a list of actions: the nav bar's "More", a container's
// three dots, a page's menu.
//
// A menu button (WAI-ARIA): Enter, Space or ArrowDown opens it on the first
// item, ArrowUp on the last; arrows, Home and End move; Esc or Tab closes it and
// puts focus back on the button; so does picking an item. A click anywhere else
// closes it, as does scrolling or resizing, which would leave it adrift.
//
// The menu is drawn in <body>: a binder page, a sideways-scrolling bar or a
// panel with a backdrop-filter would clip a popup drawn inside it. It opens
// downward unless there is more room above.
//
// `groups` is [{ label?, items: [{ key, label, hint, Icon, onSelect, disabled, title, danger, checked }] }].
// `hint` is a second line that says what the action does; `checked` makes it one of
// several choices, the one in use marked.
export default function MenuButton({
  label, title = label, groups, note, buttonClassName, disabled, children,
  menuClassName = 'kebab-dropdown', itemClassName = 'kebab-item', iconSize = 14,
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const fromEnd = useRef(false);
  const menuId = `${useId()}-menu`;

  const entries = () => [...(menuRef.current?.querySelectorAll('[role^="menuitem"]:not(:disabled)') || [])];

  const openMenu = (last = false) => {
    fromEnd.current = last;
    setOpen(true);
  };

  const close = (refocus) => {
    setOpen(false);
    if (refocus && buttonRef.current) buttonRef.current.focus({ preventScroll: true });
  };

  // Placed by the button, then focused, as soon as it is in the page.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu) return;
    const r = buttonRef.current.getBoundingClientRect();
    const width = menu.offsetWidth;
    const below = window.innerHeight - r.bottom - 14;
    const above = r.top - 14;
    const down = menu.scrollHeight <= below || below >= above;
    menu.style.left = `${Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))}px`;
    menu.style.top = down ? `${r.bottom + 6}px` : 'auto';
    menu.style.bottom = down ? 'auto' : `${window.innerHeight - r.top + 6}px`;
    menu.style.maxHeight = `${down ? below : above}px`;
    menu.style.visibility = 'visible';
    const list = entries();
    list[fromEnd.current ? list.length - 1 : 0]?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (menuRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onViewport = () => setOpen(false);
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onViewport);
    window.addEventListener('scroll', onViewport, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onViewport);
      window.removeEventListener('scroll', onViewport);
    };
  }, [open]);

  const onMenuKeyDown = (e) => {
    const list = entries();
    const target = menuKeyTarget(e.key, list.indexOf(document.activeElement), list.length);
    if (target === null) return;
    // Handled here only: Escape must not also leave Arrange or close a dialog.
    e.preventDefault();
    e.stopPropagation();
    if (target === 'close') close(true);
    else list[target].focus();
  };

  const onButtonKeyDown = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    openMenu(e.key === 'ArrowUp');
  };

  // A portal's events still bubble to the React parents, where a touch turns the
  // binder's page.
  const keep = (e) => e.stopPropagation();

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={buttonClassName}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        title={title}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onButtonKeyDown}
      >
        {children}
      </button>
      {open && createPortal(
        // Keys are handled on the menu, which holds focus while it is open.
        // eslint-disable-next-line jsx-a11y/interactive-supports-focus
        <div ref={menuRef} id={menuId} role="menu" aria-label={label} className={`menu-popup ${menuClassName}`} style={{ visibility: 'hidden' }}
          onKeyDown={onMenuKeyDown} onClick={keep} onTouchStart={keep} onTouchEnd={keep}>
          {note && <p className="menu-note">{note}</p>}
          {groups.map((group, g) => (
            <div key={group.label || g} role="group" aria-label={group.label} className="menu-group">
              {group.label && <div className="menu-group-title" aria-hidden="true">{group.label}</div>}
              {group.items.map(({ key, label: itemLabel, hint, checked, Icon, onSelect, disabled, title: itemTitle, danger }) => (
                <button
                  key={key}
                  type="button"
                  role={checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={checked}
                  tabIndex={-1}
                  className={`${itemClassName}${danger ? ' menu-item-danger' : ''}`}
                  disabled={disabled}
                  title={itemTitle}
                  onClick={() => { close(true); onSelect(); }}
                >
                  {Icon && <Icon size={iconSize} aria-hidden="true" />}
                  <span>{itemLabel}{hint && <small>{hint}</small>}</span>
                  {checked && <Check size={iconSize} aria-hidden="true" />}
                </button>
              ))}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
