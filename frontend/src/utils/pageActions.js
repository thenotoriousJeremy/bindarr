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
  compartment, containerLocked = false, canRemove = false,
  reorderTargets = [], moveTargetLocations = [],
  onInsertBefore, onInsertAfter, onRename, onEditRules, onSetCapacity, onToggleLock,
  onReorderBefore, onReorderAfter, onMoveToLocation, onRemove,
}) {
  const fixed = containerLocked || !!compartment.locked;
  const canMove = (reorderTargets.length > 0 && onReorderBefore && onReorderAfter)
    || (moveTargetLocations.length > 0 && onMoveToLocation);
  const rules = ruleCount(compartment);
  const item = (show, key, label, rest) => (show ? [{ key, label, ...rest }] : []);
  return [
    { items: [
      ...item(onInsertBefore, 'insertBefore', 'page.insertBefore', { onSelect: onInsertBefore, disabled: fixed }),
      ...item(onInsertAfter, 'insertAfter', 'page.insertAfter', { onSelect: onInsertAfter, disabled: fixed }),
    ] },
    { items: [
      ...item(onRename, 'rename', 'common.rename', { onSelect: onRename, disabled: containerLocked }),
      ...item(onEditRules, 'rules', rules > 0 ? 'page.rulesPageCount' : 'places.whatGoesIn',
        { onSelect: () => onEditRules(compartment), vars: { count: rules } }),
      ...item(onSetCapacity, 'capacity', 'loc.syncCapacity', { disabled: containerLocked }),
      ...item(onToggleLock, compartment.locked ? 'unlock' : 'lock',
        compartment.locked ? 'places.menu.unlock' : 'places.menu.lock',
        { onSelect: onToggleLock, disabled: containerLocked }),
    ] },
    { items: [
      ...item(canMove, 'move', 'page.move', { disabled: fixed }),
      ...item(canRemove && onRemove, 'remove', 'common.remove', { onSelect: onRemove, disabled: fixed, danger: true, ...(compartment.count > 0 ? { hint: 'places.menu.cardsGo', vars: { count: compartment.count } } : {}) }),
    ] },
  ].filter(group => group.items.length > 0);
}

// The move dialog's choice ('before:12', 'after:12', 'binder:3') as the call it asks for.
export function moveChoice(value, { onReorderBefore, onReorderAfter, onMoveToLocation }) {
  const [where, id] = String(value).split(':');
  const run = { before: onReorderBefore, after: onReorderAfter, binder: onMoveToLocation }[where];
  if (run && Number(id)) run(Number(id));
}
