import { useEffect } from 'react';
import { openModals } from './modalBehavior.js';
import { useStableCallback } from './useStableCallback.js';

// Where a letter is typed, and is no shortcut.
export const IN_A_FIELD = 'input, textarea, select, [contenteditable="true"]';

// The keys that work on every page while nothing is open over it and nothing is being
// typed. The search box sees to its own (components/finder/Finder.jsx).
//
//   a         the ways to add cards
//   1, 2 ...  the tabs, in the order they are in
//   ?         the list of all keys (components/help/Shortcuts.jsx)
export function shortcutOf(e) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.repeat) return null;
  if (e.target?.closest?.(`${IN_A_FIELD}, [role="menu"]`)) return null;
  if (e.key === '?') return { what: 'list' };
  if (/^[1-9]$/.test(e.key)) return { what: 'tab', n: Number(e.key) - 1 };
  return e.key?.toLowerCase() === 'a' ? { what: 'add' } : null;
}

export function useShortcuts({ on, onAdd, onTab, onList }) {
  const press = useStableCallback((e) => {
    const key = openModals.length ? null : shortcutOf(e);
    if (!key) return;
    e.preventDefault();
    if (key.what === 'add') onAdd();
    else if (key.what === 'tab') onTab(key.n);
    else onList();
  });
  useEffect(() => {
    if (!on) return undefined;
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [on, press]);
}
