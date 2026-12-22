// Settings' sections (components/settings/sections.js): their order, the links
// to them, and which one counts as being read.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { sectionIds, SECTION_TITLES, sectionFromHash, currentSection } from '../components/settings/sections.js';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';
import en from '../locales/en.json' with { type: 'json' };

installBrowserGlobals();
let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

test('preferences come first and about last, with and without a server', () => {
  for (const deviceMode of [false, true]) {
    const ids = sectionIds(deviceMode);
    assert.equal(ids[0], 'preferences');
    assert.equal(ids.at(-1), 'about');
    for (const id of ids) assert.ok(en[SECTION_TITLES[id]], `a title for ${id}`);
  }
  const device = sectionIds(true);
  for (const id of ['sharing', 'password', 'notifications']) assert.ok(!device.includes(id), `no ${id} on a phone alone`);
});

test('a hash names a section only if the page has it', () => {
  assert.equal(sectionFromHash('#backup', sectionIds(false)), 'backup');
  assert.equal(sectionFromHash('#password', sectionIds(true)), null);
  assert.equal(sectionFromHash('', sectionIds(false)), null);
});

test('the current section is the last to pass the line, or the last at the end', () => {
  const tops = [['a', -500], ['b', 40], ['c', 400]];
  assert.equal(currentSection(tops, 60, false), 'b');
  assert.equal(currentSection(tops, 30, false), 'a');
  assert.equal(currentSection(tops, 60, true), 'c');
  assert.equal(currentSection([['a', 900]], 60, false), 'a');
});

test('Settings links to each section, in the order it draws them', async () => {
  const { default: Settings } = await renderer.load('/src/components/Settings.jsx');
  const noop = () => {};
  const html = renderer.render(Settings, { user: { id: 1, username: 'robin', role: 'user' }, onUpdateUser: noop, showToast: noop, onLeaveDevice: noop, onDataChanged: noop });
  const ids = sectionIds(false);
  assert.deepEqual([...html.matchAll(/<a href="#([a-z]+)"/g)].map(m => m[1]), ids);
  assert.deepEqual([...html.matchAll(/data-section="([a-z]+)"/g)].map(m => m[1]), ids);
  assert.match(html, /<a href="#preferences" aria-current="location"/);
  assert.match(html, /<nav[^>]*aria-label="Sections"/);
});
