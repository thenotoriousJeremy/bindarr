// The card-name tables: fetched together, once, and in a way the dev server serves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadNameDictionaries, nameDictionaries, onNameDictionaries } from './nameDictionaries.js';

test('both tables arrive together and are announced', async () => {
  assert.equal(nameDictionaries(), null, 'nothing is loaded until something asks');
  const heard = [];
  onNameDictionaries(d => heard.push(d));
  const [first, second] = await Promise.all([loadNameDictionaries(), loadNameDictionaries()]);
  assert.equal(first, second);
  assert.equal(nameDictionaries(), first);
  assert.deepEqual(heard, [first]);
  assert.ok(Object.keys(first.pokemon).length > 500);
  assert.ok(Object.keys(first.lorcana).length > 0);
});

// The dev server takes `with { type: 'json' }` off a plain import but not off an
// import(), which the browser then refuses. A build and Node are fine with both,
// so nothing else would notice.
test('no JSON file is loaded with import() and an attribute', () => {
  const src = fileURLToPath(new URL('..', import.meta.url));
  const found = readdirSync(src, { recursive: true })
    .filter(f => /\.(js|jsx)$/.test(f) && !/[\\/]generated[\\/]|\.test\.js$/.test(f))
    .filter(f => /import\([^)]*\.json['"]\s*,/.test(readFileSync(`${src}/${f}`, 'utf8')));
  assert.deepEqual(found, []);
});
