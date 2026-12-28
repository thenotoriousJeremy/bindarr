# Repository Guidelines

## Project Overview

Bindarr is a self-hosted, multi-user collection manager for Pokémon, Magic: The Gathering, and Disney Lorcana cards. It provides search, collection/storage/deck management, pricing, imports/exports, sharing, and optional camera scanning. The product is a React/Vite SPA backed by Express and one SQLite database; Docker packages both.

## Architecture & Data Flow

- `frontend/src/main.jsx` boots native setup, i18n, then `App.jsx`. `App.jsx` owns session/tab state, installs auth-aware fetch behavior, lazy-loads views, and handles public share routes. Toasts go through one store (`utils/toast.js`, which normalizes whatever reaches `showToast`) and one `<Toast>`, on the login screen and in the app alike. A failure is said with `{ error: true }`, which stays until it is closed.
- UI components call relative `/api` endpoints. In Capacitor, `frontend/src/apiBase.js` rewrites those calls to the configured server; Vite proxies `/api`, `/models`, and `/ort` to port 3001 in development.
- `backend/src/server.js` is the composition root: middleware, route mounting, startup initialization/jobs, API/static serving, and optional TLS listener. Route order is security-sensitive: public auth/shared/card-art paths precede the authenticated `/api` gate.
- `backend/src/routes/*.js` own HTTP/domain operations. Routes use `req.user.id` to scope records. Central decisions belong in existing utilities, especially `utils/pokemonProvider.js` for Pokémon source selection and `utils/cardApi.js` for card-ID provider dispatch.
- `backend/src/db.js` is the database facade every module requires: `db/connection.js` holds the shared SQLite connection, its lock and the Promise SQL helpers (`run`, `get`, `all`, `withTransaction`); `db/schema.js` the CREATE TABLE/INDEX statements; `db/migrations.js` `initDb`, whose statements run in a fixed order (`addColumns` adds a table's missing columns). SQLite uses WAL; preserve its startup migration and transaction model.
- Provider clients normalize external cards into the cached card shape before collection operations. Scan requests flow through `routes/collection.js` to `cvScan.js`, which matches images against catalog assets built by `catalog.js`.
- Production builds `frontend/dist`; Express serves it after API routes. `/app/database` persists SQLite, backups, TLS material, models, and scan catalogs.

## Key Directories

- `backend/src/` — Express service, database, provider clients, scan/catalog/backup logic.
- `backend/src/routes/` — feature routers; mount/access order is defined in `backend/src/server.js`.
- `backend/src/embedded/` — device mode: the composition root the mobile app runs instead of `server.js` (no server; on-device SQLite), and the stand-ins for Node modules a phone lacks (`aliases.js`). See MOBILE.md.
- `backend/src/friends/` — the friends feed: posts, and the exchange with friends' Bindarrs on other servers and phones. Runs on the phone too. See docs/friends.md.
- `backend/src/members/` — a user managing another user's collection: the session that is in it, what it may reach (`access.js`), and whose name goes in the history.
- `backend/src/middleware/` — authentication, authorization, and rate limits.
- `backend/src/utils/` — shared policy/domain helpers. Reuse these instead of duplicating provider, language, price, placement, or TLS logic.
- `backend/test/` — standalone unit assertions; `backend/test/e2e/` boots real server processes with temporary SQLite state.
- `frontend/src/` — React app, components, utilities, global CSS, and locales.
- `frontend/src/locales/` — BCP-47 JSON dictionaries; loaded dynamically by `utils/i18n.jsx`.
- `frontend/scripts/` — frontend build/locale helpers. `frontend/android/` and `frontend/ios/` are Capacitor native shells.
- `frontend/native-detector/` — the app's own Capacitor plugin (Java + Swift): the live scanner's corner model on native ONNX Runtime. A local `file:` dependency; `npx cap sync` wires it in. See MOBILE.md.
- `shared/` — code and data both halves use: JSON tables (sort schemes, languages, translations, games; one file each, which the backend `require`s and the frontend imports `with { type: 'json' }`), plain ES modules (`*.mjs`: the Scryfall query parser, deck rules, card sorting, the scan models' sizes, gate and preprocessing (`scanModel.mjs`, which the server, the browser and the phone must share exactly), image processing, card detection) and bundled card art. The backend reads it at runtime and the frontend bundles it. Not an npm workspace package.
- `website/` — bindarr.dev: the home page, and `docs/*.md` and `PRIVACY.md` as pages. `npm run build` there stops on a link that leads nowhere. `.github/workflows/website.yml` publishes it from main, with the demo under `/demo/`. Its text follows `docs/WRITING.md`.
- `backend/scripts/` — operator maintenance tasks, not normal development hooks.

## Development Commands

```sh
npm run install:all                 # install root, backend, and frontend packages
npm run dev                         # backend nodemon + HTTPS Vite dev server
npm run dev:backend                 # backend only
npm run dev:frontend                # frontend only
npm run build:frontend              # build frontend/dist
npm test                            # every suite (backend unit/e2e, frontend utils/locales, mirror), one summary
npm start                           # production backend start

cd backend && npm run test:e2e      # E2E only
cd frontend && npm run lint         # required ESLint gate; warnings fail
cd frontend && npm run check:locales
cd frontend && npm run preview

docker compose up -d                # source-built container deployment
```

Use `npm ci` in each package scope for reproducible CI/container installs. Backend changes need a process restart when running `node src/server.js`; only the backend `dev` script reloads automatically.

## Code Conventions & Common Patterns

- **Modules:** backend is CommonJS (`require`, `module.exports`); frontend is ESM/JSX (`import`, `export`). Keep the boundary intact.
- **Names:** camelCase for values/functions, PascalCase for React components, snake_case for SQLite/API fields. Use lower-case game values: `pokemon`, `mtg`, `lorcana`.
- **Backend routes:** create `express.Router()`, validate early, use parameterized SQL (`?` with values), and wrap every handler in `route('Failed to ...', async (req, res) => {...})` (`utils/route.js`): it logs an unexpected error and answers it with a client-safe `{ error }` and a 500, so a handler needs no `try/catch` unless it does something else with the error. Where the code can no longer answer for itself (inside a transaction, in a helper), throw a `Refusal(status, message, code, params)` from the same file. Use `db.run/get/all`; do not use raw callback sqlite calls.
- **Device mode:** the phone app bundles the route modules (`frontend/scripts/build-device-backend.mjs`), so route code must not depend on Node APIs outside `backend/src/embedded/aliases.js` on a path device mode reaches (no `Buffer`, streams or filesystem writes there), and a new bare `require` needs either an alias or a frontend dependency. Every `/api` router is listed once in `backend/src/routes/mounts.js`, with `device: 'mount'` (the phone runs it too) or `device: 501` (server-only); `server.js` and `embedded/index.js` both mount from that table, and `backend/test/apimounts.test.js` fails on a router mounted anywhere else. `backend/test/embedded.test.js` loads the routes the way the bundle does.
- **Auth:** preserve central auth/mount placement. Authenticated mutations must be user-scoped with `req.user.id`; do not rely on client-provided user IDs.
- **Managing together:** in somebody else's collection `req.user` is its owner, with nothing of the owner's account on it, and `req.actor` the person who logged in. A route such a session may use is listed in `backend/src/members/access.js`; any other is refused, and `backend/test/memberaccess.test.js` fails until a new route is on one of its lists.
- **Providers:** normalize and cache through the existing provider modules. For Pokémon search/set work use `pokemonProvider.apiFor(lang)`; for an existing card ID use `cardApi`. Do not add feature-local language/ID-prefix branching.
- **Async/error handling:** non-critical startup warmups/background jobs may intentionally use fallbacks; mutations, auth, and ownership checks must fail explicitly. Do not turn deliberate non-blocking work into request-path blocking.
- **React/state:** function components and hooks are standard. Keep request/listener cleanups in `useEffect`; local loading/error state stays with the component. Load data through `utils/request.js` (`useApi`/`fetchJson`, latest-wins) rather than bare `fetch().then(r => r.json())`. Lint refuses a new bare `fetch`; the older ones are counted per file in `frontend/eslint-suppressions.json`, so after converting one run `npm run lint:prune` and commit the lower count. Tabs stay mounted while hidden, so a view that refetches on `statsTrigger` waits until it is shown (`utils/useShownTrigger.js`). A view that changes data calls `onUpdate` so the others refetch; a write nobody announced is caught by the fetch interceptor and announced on the next tab change (`utils/unseenWrites.js`). A view reads the game from `utils/currentGame.js` (`useCurrentGame`, or `useOneGame` where it needs one) and has no game picker of its own. Use `const { t } = useT()` and stable translation keys rather than literal UI text.
- **Without a connection:** the fetch interceptor keeps the writes that can wait (`frontend/src/utils/waiting.js`; `waitingOps.js` reads each as a change, answers its view like the server would, and puts it on the lists) and sends them later under a key the server honours once (`middleware/sentOnce.js`). Changing the request or the answer of such a route (`/collection`, `/collection/bulk`, `/collection/edit`, deck cards, list items) means changing `waitingOps.js` with it. Every other write is refused offline. Read those lists through `fetchJson`/`useApi`, or the waiting changes are not on them.
- **Undo, not questions:** a delete goes to the trash (`utils/thingTrash.js`; `trashThing(kind, id, userId)`), answers `trash_batch`, and the client offers `undoToast(trashUndo(data), …)`. Only what nothing can bring back asks first, through `ask()` (`frontend/src/utils/ask.js`); never `window.confirm`.
- **Styling:** reuse tokens (`--bg-*`, `--text-*`, `--surface-*`, `--accent-*`) and classes (`btn`, `glass-panel`, `finder-chip`) rather than hard-coded colors. Each of the 13 looks gives the tokens in `frontend/src/looks.css`, `shapes.css` draws with them, and `utils/look.js` decides which one is on (`data-theme`). `--accent-red` is only for what is wrong, lost or down; what is chosen is `--accent-blue`, with `--on-blue` written on it. A new surface on `--bg-secondary` goes in the list at the top of `shapes.css`, so its text takes the panel's ink. Dialogs use the shared `Modal` with the `.modal-overlay` backdrop (stacking from `--z-modal`, above the phone tab bar); pass a modifier class such as `modal-overlay--camera` rather than an inline `overlayStyle`.
- **Words:** user-facing text follows `docs/WRITING.md`: one name per thing (its table says which), labels before sentences, and no text that only explains the obvious. Server errors reach the user too.
- **Formatting:** match the touched file’s style. No formatter or TypeScript/typecheck command is configured. Frontend ESLint is strict because its script uses `--max-warnings 0`.
- **Domain invariants:** card behavior is game-scoped; thread new card fields through both Pokémon and Scryfall normalization. Storage ordering is `position = slot * 1000`, not an array index.

## Important Files

- `package.json` — root command orchestration.
- `backend/src/server.js` — backend entry, route composition, lifecycle scheduling, static SPA serving.
- `backend/src/routes/mounts.js` — the one table of `/api` routers, for the server and for device mode.
- `backend/src/db.js` (facade) and `backend/src/db/` — SQLite access and transactions (`connection.js`), schema (`schema.js`), migrations (`migrations.js`).
- `backend/src/routes/collection.js` — search, scan matching, collection and price operations.
- `backend/src/routes/storage.js` — physical storage/location rules.
- `backend/src/middleware/auth.js` — bearer/API-key auth, roles, rate limits.
- `frontend/src/App.jsx` — frontend composition/session/fetch behavior.
- `frontend/src/utils/i18n.jsx` — translation context and locale loading.
- `frontend/vite.config.js` — HTTPS dev server, proxy, build behavior.
- `.env.example` — canonical runtime configuration.
- `Dockerfile`, `docker-compose.yml`, `entrypoint.sh` — production build, persistence, privilege model.
- `PROJECT.md` — architecture and operational reference; `README.md` — landing page; `docs/` — install, configuration and operator reference.

## Runtime/Tooling Preferences

- Use **npm**, with separate root, `backend/`, and `frontend/` manifests/lockfiles; this is not an npm workspace.
- Local documented floor: Node 22.12+ and npm 10+ (Vite 8 and the Capacitor CLI refuse anything older, and the backend `require()`s ES modules from `shared/`; each package.json's `engines` says so). Use **Node 24** (LTS, supported until April 2028, `.nvmrc`) for server/container/CI parity; every workflow, the mobile/demo releases included, runs on it.
- Frontend: React/Vite, ESM, JSX, HTTPS on `https://localhost:5173`. Backend: Node/Express/CommonJS on `http://localhost:3001` by default.
- Native dependencies (`sqlite3`, `sharp`, `onnxruntime-node`) are platform-sensitive. Install/rebuild in the target environment; Docker production uses Debian/glibc, not Alpine.
- Configure runtime through `.env.example`. Preserve `DB_PATH`, TLS, CORS, `PUBLIC_BASE_URL`, `TRUST_PROXY`, bootstrap auth, and provider-key semantics. Do not commit `.env`, database/WAL files, build output, models, catalogs, or generated native assets.
- Scan models/catalogs are stateful downloads outside the image. A missing catalog must retain the documented `503 notBuilt` behavior; do not guess a match.

## Testing & QA

- `npm test` (`scripts/test-all.mjs`) runs backend unit (`test/run.js`), backend e2e (`test/e2e/run.js`), frontend utility tests, locale validation and the TCGCSV mirror test, each regardless of the others, then prints a summary and fails if any failed. `node scripts/test-all.mjs <name>` runs a subset; `cd backend && npm test` runs both backend runners the same way.
- E2E suites start servers only through `backend/test/e2e/harness.js`: a free port, `HTTPS_PORT` blank, `offline.js` preloaded, and `stop()` waits for the exit. Write fixtures before `startServer` (`harness.prepare(db)` builds the schema in the suite's own process) or through the API, never into the file while a server is running.
- E2E runs never reach the network. `offline.js` answers the provider clients (Scryfall from fixtures, everything else refused), and `netguard.js` refuses any other connection or DNS lookup off the machine; `test/e2e/run.js` lists each one and fails the run. A suite that needs a provider gets a local fake (see `riftbound.test.js`).
- Backend tests are plain Node/assert scripts, not Jest/Vitest. Unit suites live in `backend/test/*.test.js`; E2E suites in `backend/test/e2e/*.test.js` run serially against real Express processes. A test that cannot run on this install (the scan tests, without the models) exits 77, which `test/run.js` reports as SKIP, not PASS. Both runners kill a file that runs past five minutes.
- Set `DB_PATH` **before** importing DB-dependent backend modules. Use a per-PID temporary SQLite path and clean its `.db`, `-wal`, and `-shm` files. Prefer real temporary SQLite state over DB mocks.
- Keep provider tests deterministic/offline with checked-in fixtures and existing Axios interception. `backend/test/live/*.live.js` requires credentials and may consume provider credits; it is intentionally outside normal test discovery.
- Frontend utility tests live beside utilities as `frontend/src/utils/*.test.js`, using built-in `node:test`/`node:assert`. Match the surrounding test style; do not add a test framework. Components are smoke-rendered the same way, with `react-dom/server` through `frontend/src/utils/renderHarness.js` (`renderSmoke.test.js` renders App and every lazy view).
- Locale changes require `cd frontend && npm run check:locales`. Preserve English keys/order, placeholders, and required plural categories; add translations under `frontend/src/locales/<BCP-47>.json`.
- CI: `.github/workflows/test.yml` gates every PR and push to main on backend unit + e2e, frontend utility tests, locale validation, lint and build, the website's build (a broken link in `docs/` fails it), and the mirror test (runners have no scan models, like a fresh install). The release workflows (`docker-build.yml`, `server-release.yml`, `mobile-release.yml`) call it on a tag and build nothing until it passes; on PRs and main they do not repeat it. `docker-build.yml` builds the image for amd64 and arm64 and smoke-tests it (native modules load, `/api/health` answers, as root and as `--user node` on another `PORT`) before anything is tagged; `server-release.yml` also builds and boots the Linux binary on PRs that touch backend packaging, `launch.js` or `shared/`, and `android.yml` and `ios.yml` build the app on PRs that touch native code, start it and open its demo. `scan-tests.yml` runs the scan tests weekly with the models. `audit.yml` fails only on critical advisories in production dependencies; Dependabot (`.github/dependabot.yml`) proposes weekly grouped updates. Third-party actions are pinned by commit SHA; only a release's publish job can write. There is no coverage threshold or configured coverage tool.
