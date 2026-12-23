// The deck screens are used on phones: no text under 12 px (0.75rem) and no
// button under 24 px. Both were set inline, so they are read from the source.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const components = new URL('../components/', import.meta.url);
const files = [
  ...readdirSync(new URL('deck/', components)).filter((f) => f.endsWith('.jsx')).map((f) => `deck/${f}`),
  'CheckoutWizardModal.jsx', 'PreconMatches.jsx', 'add/PreconPage.jsx', 'add/PreconDeck.jsx',
];

test('no text on the deck screens is smaller than 12 px', () => {
  for (const file of files) {
    const source = readFileSync(new URL(file, components), 'utf8');
    const small = [...source.matchAll(/fontSize: '(0?\.\d+)rem'/g)].filter((m) => Number(m[1]) < 0.75).map((m) => m[0]);
    assert.deepEqual(small, [], file);
  }
});

test('no button on the deck screens is sized under 24 px', () => {
  for (const file of files) {
    const source = readFileSync(new URL(file, components), 'utf8');
    for (const [tag] of source.matchAll(/<button[^<]*?style=\{\{[^}]*\}\}/g)) {
      const size = /(?<![\w-])(?:width|height): '(\d+)px'/.exec(tag);
      assert.ok(!size || Number(size[1]) >= 24, `${file}: ${size?.[0]}`);
    }
  }
});
