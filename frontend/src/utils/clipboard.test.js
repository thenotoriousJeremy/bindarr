import test from 'node:test';
import assert from 'node:assert/strict';
import { copyText } from './clipboard.js';

// A page over plain http: no navigator.clipboard, only execCommand.
function page({ clipboard, command }) {
  const done = { copied: null, left: 0 };
  let area;
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true });
  globalThis.document = {
    activeElement: null,
    createElement: () => (area = { style: {}, setAttribute() {}, select() {}, remove() { done.left--; } }),
    body: { appendChild: () => { done.left++; } },
    execCommand: () => { const ok = command(); if (ok) done.copied = area.value; return ok; },
  };
  return done;
}

test('copyText copies without the clipboard API, inside the tap that asked', async () => {
  const done = page({ command: () => true });
  const copying = copyText('BINDARR-CODE');
  assert.equal(done.copied, 'BINDARR-CODE', 'before anything is awaited');
  assert.equal(await copying, true);
  assert.equal(done.left, 0);
});

test('copyText says when it could not', async () => {
  page({ command: () => false });
  assert.equal(await copyText('x'), false);
  page({ command: () => { throw new Error('not here'); } });
  assert.equal(await copyText('x'), false);
  const done = page({ clipboard: { writeText: async () => {} }, command: () => assert.fail('not needed') });
  assert.equal(await copyText('x'), true);
  assert.equal(done.left, 0);
});
