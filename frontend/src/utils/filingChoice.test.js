import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
const { lastFilingChoice, rememberFilingChoice } = await import('./filingChoice.js');

test('the walkthrough is offered first, then whatever was used last', () => {
  assert.equal(lastFilingChoice(), 'guided');
  rememberFilingChoice('all');
  assert.equal(lastFilingChoice(), 'all');
  rememberFilingChoice('guided');
  assert.equal(lastFilingChoice(), 'guided');
});
