import React from 'react'
import ReactDOM from 'react-dom/client'
import './apiBase.js' // installs native fetch shim before any request
import { startLook } from './utils/look.js'
import './nativeInit.js' // Capacitor status-bar setup (no-op on web)
import { isNative, canRunOnDevice } from './apiBase.js'
import { registerServiceWorker } from './utils/registerSw.js'
import App from './App.jsx'
import { I18nProvider } from './utils/i18n.jsx'
import { reloadForStaleBuild } from './utils/chunkReload.js'
import './fonts.css' // self-hosted; see public/fonts/README.md
import './looks.css' // each look's colors, type and shapes
import './index.css'
import './finder.css' // the search box and its results page
import './games.css' // the game menu, and each game's colors
import './menu.css' // the tabs, the account menu and Help
import './add.css' // the ways to add cards: a run of numbers, a list...
import './scan.css' // the scanner
import './import.css' // bringing in a list
import './precon.css' // a ready-made deck
import './cards.css' // your cards, lists, tags and trash
import './home.css' // Home, and its page of numbers
import './decks.css' // your decks, one of them open, and their dialogs
import './sets.css' // a game's sets, and one of them open
import './sealed.css' // sealed products, and one of them open
import './trades.css' // trades: the open ones, an offer, a new one, sales
import './card.css' // one card, opened
import './storage.css' // binders and boxes, and putting cards away
import './pick.css' // several cards, picked
import './shapes.css' // drawn the way the look says; last, over the pages' own

// Vite raises this for every dynamic import that fails — a view, a locale, the
// name dictionaries. In a tab left open across an upgrade that is a chunk the
// new build removed, and one reload fixes it (guarded in chunkReload.js). Not
// preventDefault()ed: the import still rejects, so its own error handling runs
// whenever the guard decides against reloading.
window.addEventListener('vite:preloadError', () => { reloadForStaleBuild() })

// Demo build (GitHub Pages): install the fixture-backed fetch shim and seed a
// fake session BEFORE first render. Guard is a static env check, so a normal
// build tree-shakes the whole ./demo chunk out.
if (import.meta.env.VITE_DEMO) {
  await import('./demo/install.js')
}

// Offline shell + read-only cache on a production web build (utils/registerSw.js).
registerServiceWorker({ native: isNative, device: canRunOnDevice, env: import.meta.env })

startLook()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </React.StrictMode>,
)
