// Settings' sections (components/settings/sections.js): their order, the links
// to them, and which one counts as being read.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { sectionIds, SECTION_TITLES, sectionFromHash, currentSection } from '../components/settings/sections.js';
import { installBrowserGlobals, startRenderer } from './renderHarness.js';
import en from '../locales/en.json' with { type: 'json' };

installBrowserGlobals();
let renderer;
before(async () => { renderer = await startRenderer(); });
after(async () => { await renderer?.close(); });

test('the look comes first, with and without a server', () => {
  for (const deviceMode of [false, true]) {
    const ids = sectionIds(deviceMode);
    assert.equal(ids[0], 'look');
    for (const id of ids) assert.ok(en[SECTION_TITLES[id]], `a title for ${id}`);
  }
  const device = sectionIds(true);
  for (const id of ['sharing', 'password', 'notifications']) assert.ok(!device.includes(id), `no ${id} on a phone alone`);
});

test('a hash names a section only if the page has it', () => {
  assert.equal(sectionFromHash('#backup', sectionIds(false)), 'backup');
  assert.equal(sectionFromHash('#password', sectionIds(true)), null);
  assert.equal(sectionFromHash('', sectionIds(false)), null);
  // Addresses from before 2.0.
  assert.equal(sectionFromHash('#preferences', sectionIds(false)), 'look');
  assert.equal(sectionFromHash('#valuation', sectionIds(true)), 'prices');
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
  const draw = (user) => renderer.render(Settings, { user: { id: 1, username: 'robin', role: 'user', ...user }, onUpdateUser: noop, showToast: noop, onLeaveDevice: noop, onDataChanged: noop, onAccountDeleted: noop });
  const html = draw({ sso_only: false });
  const ids = sectionIds(false);
  assert.deepEqual([...html.matchAll(/<a href="#([a-z]+)"/g)].map(m => m[1]), ids);
  assert.deepEqual([...html.matchAll(/data-section="([a-z]+)"/g)].map(m => m[1]), ids);
  assert.match(html, /<a href="#look" aria-current="location"/);
  assert.match(html, /<nav[^>]*aria-label="Sections"/);
  assert.doesNotMatch(draw({}), /#account/, 'not on a server that cannot delete an account');
});

test('no text in Settings is set smaller than 12px', () => {
  const dir = new URL('../components/', import.meta.url);
  const files = [
    'Settings.jsx', 'NavTabsSettings.jsx', 'NotificationSettings.jsx', 'ValuationSettings.jsx', 'DeviceScanSetup.jsx',
    ...readdirSync(new URL('settings/', dir)).map(name => `settings/${name}`),
  ];
  for (const file of files) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    for (const [found, rem] of source.matchAll(/(?:fontSize: '|font-size: )([\d.]+)rem/g)) {
      assert.ok(Number(rem) >= 0.75, `${file}: ${found}`);
    }
  }
});

test('a share link gives way to its Copy button on a narrow screen', async () => {
  const { default: Sharing } = await renderer.load('/src/components/settings/SharingSection.jsx');
  const html = renderer.render(Sharing, { user: { id: 1, share_enabled: 1, share_token: 'abc' }, onUpdateUser() {}, showToast() {}, origin: 'https://cards.example' });
  const links = html.match(/<input type="text"[^>]*>/g);
  assert.equal(links.length, 3);
  for (const input of links) assert.match(input, /min-width:0/, 'or the page is wider than a phone');
});
