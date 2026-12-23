// Emits /sw.js on a production build: the rules from src/utils/swPolicy.js and
// the worker body from src/sw/worker.js, with the build's version and file list
// in front. Hand-assembled rather than bundled so the output is one classic
// script with no imports, which every browser runs as a service worker.
//
// The version hashes the precache list and the worker's own source, so every
// deploy that changes either gets a new shell cache, and one that changes
// nothing keeps the old one.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const src = path.join(import.meta.dirname, '..', 'src');

// Larger chunks than this are fetched (and cached) only if a page asks for them.
const MAX_PRECACHE_BYTES = 1024 * 1024;

// swPolicy.js is an ES module so Node can test it; as part of a classic script
// its `export` keywords have to go. It promises to have no imports.
export function inlinePolicy(source) {
  if (/^\s*import\s/m.test(source)) throw new Error('swPolicy.js must not import anything');
  return source.replace(/^export (const|function|async function) /gm, '$1 ');
}

// The backend bundled for the phone app's device mode. A browser never imports
// it, and it was a quarter of everything a first visit downloaded.
const DEVICE_ONLY = /[\\/]src[\\/]device[\\/]generated[\\/]/;
const LOCALE = /[\\/]src[\\/]locales[\\/]([^\\/]+)\.json$/;

const localeOf = (f) => (f.type === 'chunk' && LOCALE.exec(f.facadeModuleId || '')?.[1]) || null;
const deviceOnly = (f) => f.type === 'chunk' && (f.moduleIds || []).some(id => DEVICE_ONLY.test(id));

// language code -> the files that carry it, for the worker to fetch just the one
// in use (worker.js). English is in the main bundle, so it has none.
export function localeChunks(bundle) {
  return Object.fromEntries(Object.values(bundle)
    .filter(localeOf)
    .map(f => [localeOf(f), [`/${f.fileName}`]])
    .sort(([a], [b]) => a.localeCompare(b)));
}

export function precacheList(bundle) {
  const files = Object.values(bundle);
  const skipped = new Set(files.filter(f => localeOf(f) || deviceOnly(f)).map(f => f.fileName));
  // A chunk the app needs to start must not be one of these: the offline app
  // would not load at all.
  for (const f of files) {
    if (skipped.has(f.fileName)) continue;
    const needed = (f.imports || []).find(name => skipped.has(name));
    if (needed) throw new Error(`${f.fileName} imports ${needed}, which the service worker leaves out`);
  }
  return files
    .filter(f => !skipped.has(f.fileName))
    .filter(f => f.fileName.startsWith('assets/') && /\.(js|css)$/.test(f.fileName))
    .filter(f => (f.type === 'chunk' ? f.code : f.source).length <= MAX_PRECACHE_BYTES)
    .map(f => `/${f.fileName}`)
    .sort();
}

export default function serviceWorker({ version }) {
  return {
    name: 'bindarr-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = precacheList(bundle);
      const locales = JSON.stringify(localeChunks(bundle));
      const policy = inlinePolicy(readFileSync(path.join(src, 'utils', 'swPolicy.js'), 'utf8'));
      const worker = readFileSync(path.join(src, 'sw', 'worker.js'), 'utf8');
      const hash = createHash('sha256').update([...files, locales, policy, worker].join('\n')).digest('hex').slice(0, 10);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: [
          `const SW_VERSION = ${JSON.stringify(`${version}-${hash}`)};`,
          `const PRECACHE = ${JSON.stringify(files)};`,
          `const LOCALE_CHUNKS = ${locales};`,
          policy,
          worker,
        ].join('\n'),
      });
    },
  };
}
