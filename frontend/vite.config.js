import { readFileSync, existsSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import serviceWorker from './scripts/swPlugin.mjs'

// Bake the version into the bundle. Settings used to learn its own version from
// /api/settings/version, so any hiccup on that call left it showing "Version …"
// — the app couldn't state what build it was, which is exactly what you need
// when filing a bug. The release workflow bumps this file, so it's the truth.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

// The device-mode browser harness (VITE_DEVICE_WEB=1 npm run dev, MOBILE.md) runs
// with no backend: /api is answered in the page, and /ort has to come from
// public/ort the way a built app serves it. Vite refuses import() of a public file
// in dev, which is why the normal config proxies /ort to the backend instead.
const deviceWeb = !!process.env.VITE_DEVICE_WEB
const servePublicOrt = {
  name: 'device-web-ort',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const path = (req.url || '').split('?')[0]
      const file = new URL(`./public${path}`, import.meta.url)
      if (!path.startsWith('/ort/') || !existsSync(file)) return next()
      res.setHeader('Content-Type', path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
      res.end(readFileSync(file))
    })
  },
}

// https://vitejs.dev/config/
export default defineConfig({
  // Demo build is served from https://bindarr.dev/demo/ (website.yml), so assets need
  // that sub-path prefix. Every other build (web/mobile) stays root-relative.
  base: process.env.VITE_DEMO ? '/demo/' : '/',
  // serviceWorker emits /sw.js (offline shell + last-read data) on a web build
  // only; the device-mode harness answers /api in the page and gets none.
  plugins: [react(), basicSsl(), ...(deviceWeb ? [servePublicOrt] : [serviceWorker({ version: pkg.version })])],
  // Matches how the app already reads build-time config (VITE_DEMO), so this
  // needs no new global and no eslint exception.
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
  },
  // onnxruntime-web ships each entry point twice: a "bundle" build that hands its
  // wasm to the bundler as an asset, and an extern build that fetches the wasm at
  // runtime. The default is the bundle one, which emitted a second copy of the
  // 13.5 MB binary into dist/assets — never fetched, because detectWorker points
  // ort.env.wasm.wasmPaths at /ort/, where scripts/copy-ort.mjs stages the file the
  // server actually serves. This condition selects the extern build so there is one
  // copy of the wasm in a build instead of two.
  resolve: {
    conditions: ['onnxruntime-web-use-extern-wasm', 'module', 'browser', 'development|production'],
  },
  // The JSON tables are only ever imported whole. A named export per top-level key
  // (one variable for every Pokémon) made the name dictionaries' chunk 12% bigger.
  json: {
    namedExports: false,
    stringify: false,
  },
  // No source maps in what ships: they were a third of dist/, carried into the apps, the
  // Docker image and the server binaries. To map a minified error back to file:line (a
  // crash in the Android WebView, via chrome://inspect), build with VITE_SOURCEMAP=1.
  build: {
    sourcemap: !!process.env.VITE_SOURCEMAP,
  },
  server: {
    port: 5173,
    host: true,
    // The same pair the backend sends in production. Without them the dev
    // document is not cross-origin isolated, the detect worker falls back to one
    // wasm thread, and detection is ~3x slower in dev than in a build — the kind
    // of gap that gets chased as a bug in the wrong place.
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
    proxy: deviceWeb ? {} : {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      // The in-browser detector fetches cornelius from /models and its wasm from
      // /ort. Unproxied, vite's SPA catch-all answers both with index.html, the
      // worker's content-type guard throws, and detection silently falls back to
      // the pure-JS contour detector — which is ~1 frame per second, so the green
      // outline crawls in dev and nowhere else.
      '/models': { target: 'http://localhost:3001', changeOrigin: true },
      '/ort': { target: 'http://localhost:3001', changeOrigin: true },
    }
  }
})
