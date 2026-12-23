import test from 'node:test';
import assert from 'node:assert/strict';
import { pageActions, moveChoice, ruleCount } from './pageActions.js';

const noop = () => {};
const full = {
  compartment: { id: 1, capacity: 9 }, canRemove: true, reorderTargets: [{ id: 2 }], moveTargetLocations: [],
  onInsertBefore: noop, onInsertAfter: noop, onRename: noop, onEditRules: noop, onSetCapacity: noop, onToggleLock: noop,
  onReorderBefore: noop, onReorderAfter: noop, onMoveToLocation: noop, onRemove: noop,
};
const items = (props) => pageActions(props).flatMap(g => g.items);
const keys = (props) => items(props).map(i => i.key);
const enabled = (props) => items(props).filter(i => !i.disabled).map(i => i.key);

test('a page menu holds every page action', () => {
  assert.deepEqual(keys(full), ['insertBefore', 'insertAfter', 'rename', 'rules', 'capacity', 'lock', 'move', 'remove']);
});

test('only what can be done is offered', () => {
  assert.ok(!keys({ ...full, canRemove: false }).includes('remove'));
  assert.ok(!keys({ ...full, reorderTargets: [] }).includes('move'), 'one page, nowhere to move');
  const row = { kind: 'row', compartment: { id: 1 }, onRename: noop, onEditRules: noop, onToggleLock: noop };
  assert.deepEqual(keys(row), ['rename', 'rules', 'lock']);
});

test('a locked page keeps its place but can be unlocked; a locked container freezes both', () => {
  const locked = { ...full, compartment: { id: 1, locked: true } };
  assert.deepEqual(enabled(locked), ['rename', 'rules', 'capacity', 'unlock', 'remove']);
  assert.deepEqual(enabled({ ...full, containerLocked: true }), ['rules']);
});

test('rules are counted from either stored shape', () => {
  assert.equal(ruleCount({ rule_config: '{"rules":[{},{}]}' }), 2);
  assert.equal(ruleCount({ rule_config: [{}] }), 1);
  assert.equal(ruleCount({ rule_config: 'nonsense' }), 0);
});

test('a move choice calls the handler it names', () => {
  const calls = [];
  const to = (name) => (id) => calls.push([name, id]);
  const handlers = { onReorderBefore: to('before'), onReorderAfter: to('after'), onMoveToLocation: to('binder') };
  for (const value of ['before:2', 'after:3', 'binder:4', '', 'after:']) moveChoice(value, handlers);
  assert.deepEqual(calls, [['before', 2], ['after', 3], ['binder', 4]]);
});
