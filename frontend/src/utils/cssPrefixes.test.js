// The build keeps only the last of a property and its -webkit- form when they say the
// same, so the standard one has to come last. With backdrop-filter the other way round,
// released versions had no blur behind dialogs and panels, while a dev server did.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const folder = new URL('../', import.meta.url);

test('a standard property follows its -webkit- form, never the other way round', () => {
  for (const file of readdirSync(folder).filter(name => name.endsWith('.css'))) {
    const css = readFileSync(new URL(file, folder), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const wrong = /(?:^|[\s;{])([a-z][a-z-]*):[^;{}]*;\s*-webkit-\1:/.exec(css);
    assert.equal(wrong?.[1], undefined, `${file}: ${wrong?.[0].trim()}`);
  }
});
