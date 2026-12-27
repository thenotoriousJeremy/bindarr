import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrastRatio, parseHex, composite, themeTokens } from './contrast.js';

import { GAMES } from './games.js';
import LOOKS from '../../../shared/looks.json' with { type: 'json' };

const css = readFileSync(new URL('../looks.css', import.meta.url), 'utf8');
const gamesCss = readFileSync(new URL('../games.css', import.meta.url), 'utf8');
const themes = themeTokens(css);
// WCAG AA for normal-size text.
const AA = 4.5;

test('contrastRatio matches the WCAG reference values', () => {
  assert.equal(contrastRatio('#000', '#fff').toFixed(2), '21.00');
  assert.equal(contrastRatio('#fff', '#fff').toFixed(2), '1.00');
  assert.equal(contrastRatio('#777777', '#ffffff').toFixed(2), '4.48');
  assert.equal(contrastRatio('#ffffff', '#777777'), contrastRatio('#777777', '#ffffff'));
});

test('composite paints rgba over its backdrop', () => {
  assert.deepEqual(composite('rgba(255, 255, 255, 0.5)', [0, 0, 0]), [127.5, 127.5, 127.5]);
  assert.deepEqual(composite('#102030', [0, 0, 0]), [16, 32, 48]);
});

test('every look has its block, and every game a look', () => {
  assert.deepEqual(Object.keys(themes).sort(), [...LOOKS].sort());
  // Custom cards are of no one game, and nobody has drawn Marvel Champions one: both stay
  // plain, with a tint.
  for (const { value } of GAMES) assert.equal(LOOKS.includes(value), !['champions', 'custom'].includes(value), value);
});

test('every look gives the same values, so none is left with another one\'s', () => {
  const want = Object.keys(themes.light).filter(key => !key.startsWith('ground-') && key !== 'strip-rare').sort();
  for (const [name, vars] of Object.entries(themes)) {
    assert.deepEqual(Object.keys(vars).filter(key => !key.startsWith('ground-') && key !== 'strip-rare').sort(), want, name);
  }
});

// A game's name on its own colors (games.css), which no theme changes.
test('every game has colors, and its name is readable on them', () => {
  for (const { value } of GAMES) {
    const [, rule = ''] = new RegExp(`\\[data-game="${value}"\\] \\{([^}]*)\\}`).exec(gamesCss) || [];
    const color = (name) => parseHex(new RegExp(`--game-${name}: (#[0-9a-f]{6});`).exec(rule)?.[1] ?? '');
    assert.ok(color('bg') && color('ink'), `no colors for ${value}`);
    const ratio = contrastRatio(color('ink'), color('bg'));
    assert.ok(ratio >= AA, `${value}: ${ratio.toFixed(2)}:1`);
  }
});

// What is written, and on what. A fill is a color, or a gradient that starts and ends in
// one (a cut corner); the plain looks' own accent is a game's, checked below.
const PAIRS = [
  ...['text-primary', 'text-secondary', 'text-muted', 'accent-red', 'accent-blue', 'accent-yellow', 'accent-green'].map(ink => [ink, 'bg-primary']),
  ...['panel-ink', 'panel-ink-2', 'panel-accent-red', 'panel-accent-blue', 'panel-accent-yellow', 'panel-accent-green'].map(ink => [ink, 'bg-secondary']),
  ['head-ink', 'head-bg'], ['nav-ink', 'nav-bg'], ['tab-on-ink', 'tab-on-bg'], ['side-on-ink', 'side-on-bg'], ['badge-ink', 'badge-bg'],
  ['btn-ink', 'btn-fill'], ['btn2-ink', 'btn2-fill'], ['chip-ink', 'chip-fill'], ['chip-on-ink', 'chip-on-fill'], ['field-ink', 'field-fill'], ['field-hint', 'field-fill'],
  ['text-on-accent', 'accent-red'], ['on-blue', 'accent-blue'], ['on-green', 'accent-green'],
  ['panel-text-on-accent', 'panel-accent-red'], ['panel-on-blue', 'panel-accent-blue'], ['panel-on-green', 'panel-accent-green'],
];
const plain = (value) => (/^var\(--tint/.test(value) ? null : /#[0-9a-f]{6}/i.exec(value)?.[0]);
for (const [name, vars] of Object.entries(themes)) {
  test(`${name}: everything written is at least ${AA}:1`, () => {
    for (const [ink, ground] of PAIRS) {
      assert.ok(vars[ink] && vars[ground], `${name}: no --${ink} or --${ground}`);
      // A see-through one lets the page show.
      const on = vars[ground] === 'transparent' || vars[ground] === 'none' ? vars['bg-primary'] : vars[ground];
      const [a, b] = [plain(vars[ink]), plain(on)];
      if (/^var\(--tint/.test(vars[ink]) || /^var\(--tint/.test(on)) continue;
      assert.ok(a && b, `${name}: unreadable --${ink} ${vars[ink]} or --${ground} ${on}`);
      const ratio = contrastRatio(a, b);
      assert.ok(ratio >= AA, `${name}: --${ink} ${a} on --${ground} ${b} is ${ratio.toFixed(2)}:1`);
    }
  });
}

test('a plain look\'s touch of each game is readable, and so is what is on it', () => {
  for (const look of ['light', 'dark']) {
    for (const game of ['', ...GAMES.map(g => g.value)]) {
      const rule = css.split('\n').find(line => line.startsWith(`:root[data-theme="${look}"]${game && `[data-tint="${game}"]`}`) && line.includes('--tint: '));
      const [tint, ink] = [/--tint: (#[0-9a-f]{6})/.exec(rule)?.[1], /--tint-ink: (#[0-9a-f]{6})/.exec(rule)?.[1]];
      assert.ok(tint && ink, `${look} ${game}`);
      for (const [a, b] of [[tint, themes[look]['bg-primary']], [tint, themes[look]['bg-secondary']], [ink, tint]]) {
        assert.ok(contrastRatio(a, b) >= AA, `${look} ${game}: ${a} on ${b}`);
      }
    }
  }
});
