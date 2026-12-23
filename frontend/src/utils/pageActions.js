// What a binder page's or box row's menu offers. Keys are translation keys;
// PageMenu words and draws them.

export function ruleCount(compartment) {
  const config = compartment?.rule_config;
  if (!config) return 0;
  try {
    const parsed = typeof config === 'string' ? JSON.parse(config) : config;
    return (Array.isArray(parsed) ? parsed : parsed.rules || []).length;
  } catch { return 0; }
}

// An action is offered when its handler is given. A locked page (or container)
// cannot be rearranged; its rules can still be read and its own lock undone.
export function pageActions({
  kind = 'page', compartment, containerLocked = false, canRemove = false,
  reorderTargets = [], moveTargetLocations = [],
  onInsertBefore, onInsertAfter, onRename, onEditRules, onSetCapacity, onToggleLock,
  onReorderBefore, onReorderAfter, onMoveToLocation, onRemove,
}) {
  const row = kind === 'row';
  const fixed = containerLocked || !!compartment.locked;
  const canMove = (reorderTargets.length > 0 && onReorderBefore && onReorderAfter)
    || (moveTargetLocations.length > 0 && onMoveToLocation);
  const rules = ruleCount(compartment);
  const item = (show, key, label, rest) => (show ? [{ key, label, ...rest }] : []);
  return [
    { label: 'page.groupAdd', items: [
      ...item(onInsertBefore, 'insertBefore', 'page.insertBefore', { onSelect: onInsertBefore, disabled: fixed }),
      ...item(onInsertAfter, 'insertAfter', 'page.insertAfter', { onSelect: onInsertAfter, disabled: fixed }),
    ] },
    { label: row ? 'page.groupRow' : 'page.groupPage', items: [
      ...item(onRename, 'rename', row ? 'page.renameRow' : 'page.renamePage', { onSelect: onRename, disabled: containerLocked }),
      ...item(onEditRules, 'rules', rules > 0 ? (row ? 'page.rulesRowCount' : 'page.rulesPageCount') : (row ? 'page.rulesRow' : 'page.rulesPage'),
        { onSelect: () => onEditRules(compartment), vars: { count: rules } }),
      ...item(onSetCapacity, 'capacity', row ? 'page.changeCapacityRow' : 'page.changeCapacityPage', { disabled: containerLocked }),
      ...item(onToggleLock, compartment.locked ? 'unlock' : 'lock',
        compartment.locked ? (row ? 'page.unlockRow' : 'page.unlockPage') : (row ? 'page.lockRow' : 'page.lockPage'),
        { onSelect: onToggleLock, disabled: containerLocked }),
    ] },
    { label: 'page.groupMove', items: [
      ...item(canMove, 'move', 'page.move', { disabled: fixed }),
      ...item(canRemove && onRemove, 'remove', row ? 'page.removeRow' : 'page.removePage', { onSelect: onRemove, disabled: fixed, danger: true, ...(compartment.count > 0 ? { hint: 'places.menu.cardsGo', vars: { count: compartment.count } } : {}) }),
    ] },
  ].filter(group => group.items.length > 0);
}

// The move dialog's choice ('before:12', 'after:12', 'binder:3') as the call it asks for.
export function moveChoice(value, { onReorderBefore, onReorderAfter, onMoveToLocation }) {
  const [where, id] = String(value).split(':');
  const run = { before: onReorderBefore, after: onReorderAfter, binder: onMoveToLocation }[where];
  if (run && Number(id)) run(Number(id));
}
