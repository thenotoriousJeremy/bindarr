# Bindarr — Architecture & Developer Guide

Developer-facing reference for the codebase. For install/run/deploy and end-user
features, see [README.md](README.md) and [docs/](docs/); this document explains **how the system is
built and why**.

Bindarr is a self-hosted trading-card collection manager for **Pokémon**,
**Magic: The Gathering**, **Disney Lorcana** and **Riftbound**. It identifies cards from a phone photo (no typing),
tracks their real-world physical location (which binder page / box row slot),
values the collection over time, and helps you pull and re-file the cards for a
deck.

- **Backend**: Node.js + Express, SQLite (single file), served together with the built frontend from one container.
- **Frontend**: React + Vite SPA.
- **Auth**: opaque session tokens in a server-side `sessions` table, sent as a `Bearer` header.
- **Card data**: Pokémon TCG API / TCGdex / optional pokemontcgapi.com (Pokémon), Scryfall (MTG), and Lorcast (Disney Lorcana), cached locally in `card_cache`.
- **Image ID**: two small ONNX models — `cornelius` finds the card's corners, `milo` embeds the dewarped card as a 128-d unit vector — then a brute-force cosine sweep over a prebuilt catalog of every cached card's artwork. Corner detection also runs in the browser, so the outline on screen is the crop that gets matched.

Stack: React + Vite (charts are our own SVG, `components/charts/`) on the front, Express + `sqlite3` + Helmet +
`express-rate-limit` on the back, `onnxruntime-node` + `sharp` for images on the
server and `onnxruntime-web` in a worker on the client, Docker + GitHub Actions
to ship.

---

## Repository layout

```
backend/
  src/
    server.js              Express app: middleware, route mounts, static SPA, health, job list, startup/shutdown
    db.js                  Facade over db/: connection.js (connection, lock, run/get/all, withTransaction),
                           schema.js (CREATE statements), migrations.js (initDb, addColumns)
    scheduler.js           Background jobs on clocks kept in job_runs, checked every 15 minutes
    middleware/auth.js     authenticateToken (session lookup), requireAdmin, rate limiters
    middleware/sentOnce.js a change sent again under the same X-Bindarr-Change key is made once
    routes/
      auth.js              register / login / logout / me / per-user settings
      collection.js        collection CRUD, locations & compartments, sorting, scan-match, stats, import/export
      decks.js             deck CRUD, deck cards, checkout / return, /:id/locations locator payload
      sets.js              set catalog lookup
      settings.js          app-wide settings (admin)
      shared.js            public read-only shared collection by share_token
      admin.js             user management, card seeding
      friends.js           the Feed page: feed, friends, codes, reactions, reports
      friendExchange.js    where friends' Bindarrs call this one (public)
    friends/               The friends feed: what is posted, who gets it, and the exchange with friends on
                           other servers and phones. docs/friends.md explains how the parts fit together
    members/               Managing a collection together: whose collection a session is in (session.js), what it
                           may reach there (access.js), and whose name a change carries
    tcgApi.js              Pokémon TCG API client (search + fetch by id) -> card_cache shape
    scryfallApi.js         Scryfall (MTG) client -> same normalized card shape
    lorcastApi.js          Lorcast (Disney Lorcana) client -> same normalized card shape
    tcgdexApi.js           TCGdex client: multilingual Pokémon cards
    whattrackApi.js         Optional Pokémon prices in GBP: a sweep, no cards or sets
    pokemontcgapi.js        Optional Pokémon client: Western, Japanese and Simplified Chinese print lines
    tcgcsvApi.js           TCGCSV pricing + the tcgplayer_product id mapping
    psaApi.js              PSA cert lookup (what is in the slab), cached forever in psa_cert
    gradedPrices.js        Graded-price lookup (what the slab is worth) via PokemonPriceTracker, or PokeInvest
    pokeinvestApi.js       PokeInvest client: a slab's median sold price by grade, an ungraded copy's by condition
    cvScan.js              Image ID pipeline: cornelius corners -> dewarp -> milo embedding -> cosine over a catalog
    catalog.js             Catalog builds: cache every set's cards, then embed their artwork (Admin -> Catalogs)
    cardSets.js            Set discovery per game/language, and fetching a set's cards into card_cache
    cardArt.js             Per-card art overrides (user-supplied images)
    finder/                The search box: a game's card names in memory, matching, look-ups (see "The search box")
    utils/
      compartmentSort.js   Placement engine: which compartment/slot a card files into; sort comparators
      priceHelpers.js      Price resolution across printings; vintage-set detection; UTC parsing
      authHelpers.js       Auth-related helpers
      npz.js               Minimal .npz reader, for the published (not locally built) catalogs
      pokemonProvider.js   The single Pokémon provider decision for this language
      languages.js         Language code/name resolution
      priceSweeps.js       The steps every price sweep takes, the ordered list and its single-flight runner
      shutdown.js          SIGTERM/SIGINT: close listeners, stop jobs, bounded wait, close SQLite
      staticCache.js       Cache headers for frontend/dist (hashed assets/ immutable, the rest revalidated)
      syncJobs.js          Set sync and the price-sweep entry point, shared by server.js and embedded/
    embedded/              Device mode: the composition root the phone app runs instead of server.js,
                           plus stand-ins for the Node modules a phone lacks (see "Device mode" below)
    backup.js              Atomic, verified VACUUM INTO snapshots in BACKUP_DIR; pre-migration snapshots
  scripts/                 fetch-models.mjs, build-catalog.mjs, the scan-gate measurement harness
                           and prune-onnxruntime.mjs (packaging: keeps one platform's scan libraries)
  data/models/             cornelius.onnx, milo.onnx and the built catalogs (CV_MODEL_DIR)
  test/                    Node test suites and an e2e runner under test/e2e/
frontend/
  src/
    main.jsx, App.jsx      Entry + root: auth state, fetch wrapper (injects Bearer), tab routing, code-split views
    apiBase.js             Where /api goes in the native app: the user's server, or the device backend
    device/                Device mode runtime; generated/ holds the bundled backend (build-device-backend.mjs)
    components/            One component per screen/widget (see Frontend section)
    utils/                 Pure helpers: sorting, pricing, printing/rarity styling, language, shuffle
Dockerfile, docker-compose.yml, .github/workflows/docker-build.yml   Container build + smoke test + CI publish to GHCR
.github/workflows/test.yml, audit.yml, .github/dependabot.yml        Test gate on every PR (and before every release), dependency audit, weekly update PRs
.github/workflows/android.yml, scan-tests.yml                        Android build on native PRs, started in an emulator; weekly scan tests with the models
```

Regenerable/large artifacts live in `backend/data/models` (the two ONNX files and
the built catalogs, `CV_MODEL_DIR`) and the SQLite DB — both gitignored. A catalog
is ~5 MB per 10k cards, two orders of magnitude smaller than the per-set ORB
indexes this replaced (~2.6 GB), but it is still build output, so the container
points `CV_MODEL_DIR` at `/app/database/models` on the mounted volume — otherwise
an image update discards every catalog an admin built.

The two models are in neither the repository nor the image, and that is a
licensing decision rather than an omission: they are AGPL-3.0 while Bindarr is MIT,
so the operator fetches them into `CV_MODEL_DIR` as a deliberate step
(`node scripts/fetch-models.mjs`, optionally `--catalogs` for the published
fallbacks). Every file comes from one pinned Hugging Face commit and must match
the SHA-256 recorded for it in `utils/modelAssets.js`, on a server and on a
phone alike. Startup says so when they are absent, because that is the ordinary
state of a fresh install, and `/api/scan-match` answers `503 notBuilt` rather than
failing obscurely at session creation.

---

## Backend

### Request lifecycle

`server.js` wires Helmet (with an enforced CSP, or Report-Only under `CSP_REPORT_ONLY=true`, that allow-lists the card-image
hosts), JSON body limits, the API routers, then serves the
built SPA and a SPA fallback. `GET /api/health` is unauthenticated and backs the
Docker `HEALTHCHECK`. An empty `users` table stays empty unless
`DEFAULT_ADMIN_PASSWORD` is set, which seeds the `admin` account at startup;
otherwise the first browser visit sets that account's password through
`POST /api/auth/bootstrap`. Both paths name it `admin` — the bootstrap route ignores
any username posted to it, because the name has to be knowable to whoever set
`DEFAULT_ADMIN_PASSWORD` and is what `db.adoptOrphanRows` is reached through. No
password is ever logged.

While no account exists, bootstrap also needs a one-time **setup code**, so that
whoever reaches a new server first cannot claim it. `routes/auth.js` makes one at
startup (or takes `SETUP_CODE`) and prints it as a `SETUP:` log line once the
database confirms the `users` table is empty; `/api/auth/config` reports
`setupCodeRequired`. A request straight from loopback with no proxy headers needs
no code (a local install, and the test suites), which in practice means Docker's
port mapping and any reverse proxy always ask for it. The first SSO login that
would create the owner is gated the same way (`/api/auth/oidc/login?setup_code=`).

Startup also probes `CV_MODEL_DIR` with a real write — `fs.access(W_OK)` reports
permission bits, which is not the same question as whether the filesystem will
accept a file — and warms the two ONNX sessions and the default catalog, so the
first scan of a session does not pay for the load. An unwritable model directory
is reported and survived: everything except catalog builds still works.

The listener starts at once and never waits on network work; `/api/health`
answers 503 until `initDb` finishes, and so does every other `/api` request (with
`Retry-After`, from `routes/mounts.js`'s `whenReady` gate), so nothing runs
against a schema a migration is still changing. A database that cannot be opened or
migrated is fatal: the error is logged and the process exits 1, so a
supervisor restarts it instead of a live process answering 503 forever.
Before a different release migrates a database that holds data, `initDb`
writes a `pre-migration-…` snapshot (see Backups below).

### Background jobs

`scheduler.js` runs the periodic work from `server.js`'s job list, on clocks kept
in the `job_runs` table rather than in timers, so a restart neither resets a
period nor skips a run: one 15-minute check compares each job's period against
its stored last run, and whatever fell due while the server was down runs at the
first check after boot. Each job is single-flight but independent of the others,
and a failure is recorded and retried after an hour.

| Job | Every | Notes |
|-----|-------|-------|
| `sets-refresh` | 7 days | Forced set refresh for all three games, set-cache reload, catalog auto-update. Run (forced) during startup when overdue; otherwise startup only fills empty set tables. The auto-update (`CATALOG_AUTO_UPDATE`) builds every catalog that is behind, the oldest-built first (`catalog.autoUpdates`), each as only the sets it is missing or that grew, within the scope it was built with (recorded in its meta), so no game waits behind another and a scoped catalog stays scoped. |
| `pokemon-details` | 1 day | `pokemonDetails.fillAll`: rarity, type and stage for the Pokémon cards known only from a set list, a set at a time from TCGdex's GraphQL endpoint. No request when none lacks them. |
| `sets-check` | 1 day | `utils/syncJobs.checkSets`: one set-list request per provider, so a new set appears within a day rather than at the next weekly refresh. `GET /api/sets/tcgplayer-unpublished` lists the TCGplayer groups no Pokémon set matches yet, which Sets shows as a notice. |
| `scan-catalog-releases` | 1 day | `catalogReleases.updateInstalled`: one manifest request per installed Bindarr catalog, then only the delta segments it lacks; nothing at all with none installed. Off with `CATALOG_AUTO_UPDATE=0`. |
| `tcgcsv-sync` | 1 hour | `tcgcsvApi.syncIfUpdated`, whose own gate reads `last-updated.txt` at most daily. A 403 cooldown is not an error. Off with `BINDARR_DISABLE_TCGCSV_SYNC=1`. |
| `price-sweeps` | 1 hour | `utils/priceSweeps.runPriceSweeps`: one ordered list, sequential, TCGCSV last, single-flight, failures isolated. Each provider's `shouldSweepPrices` gate decides whether it is actually due. |
| `session-purge` | 1 day | Deletes expired sessions. |
| `friends-purge` | 1 day | Friends' posts past 90 days, trades cleared from the list that long ago, unused friend codes, mail held too long (`friends/feed.js`). |
| `backup` | `BACKUP_INTERVAL_HOURS` | First period counted from the newest existing backup, or from first boot on a new database. A stored backup is followed by thinning old prices (below). |

Friends keeps three short timers of its own, for posting a finished sitting
(`friends/composer.js`), for calling friends' servers (`friends/sync.js`) and for
reading the public file of "Follow Jeremy" (`friends/follow.js`). Each is
one timer set for whatever is due next, and there is none while nothing is. What they
work from is in the database, so a restart loses nothing.

### Backups

`backup.js` snapshots with `VACUUM INTO` a temporary file in `BACKUP_DIR`
(default `backups/` beside the database), verifies it with `PRAGMA quick_check`
and a table count on a separate read-only connection, then renames it to `.bak`;
on failure the temporary file is removed and older backups are untouched.
A regular backup is then made smaller (`utils/backupTrim.js`, on a second copy,
with its own connection): cached `mtg-`, `tcgdex-` and `lorcana-` cards that
nothing refers to are removed with their price history and set listings, and the
result is checked (`quick_check`, `foreign_key_check`, row counts). Any failure
stores the full copy. A new table or column that names a card must be listed in
`utils/cardReferences.js` (`test/cardreferences.test.js` fails otherwise). The
file is fsynced before it is renamed. Pre-migration snapshots, of the schema or
of card ids, are complete.
Snapshots are serialised. Regular ones rotate to `BACKUP_KEEP_LAST`;
`pre-migration-<db>-<from>-to-<to>-<time>.bak` keep their own last three, and at
most one is taken per upgrade, so a restart loop on a failing migration cannot
rotate the real pre-upgrade copy out. `PRAGMA user_version` holds the release
that last completed `initDb` (`major*1e6 + minor*1e3 + patch`), which is how a
pending upgrade is detected. A pre-migration snapshot that fails is logged loudly
and startup continues. The admin list, create and download routes use the same
directory, and a download resolves only a plain `.bak` file directly inside it.

### Shutdown

SIGTERM (`docker stop`) and SIGINT run `utils/shutdown.js`: close the HTTP and
HTTPS listeners (requests in progress finish), stop the scheduler, ask the price
sweeps to stop between sweeps and a catalog build to stop and write what it has,
wait at most 8 s for running work, close SQLite (which checkpoints the WAL) and
exit 0. A second signal exits immediately. In Docker, node is PID 1 —
`entrypoint.sh` execs gosu, which execs node — so the signal reaches it.

### Static files

`utils/staticCache.js` serves `frontend/dist`: Vite's content-hashed `assets/`
with `max-age=1y, immutable`; every file with a fixed name (`/ort/`'s
onnxruntime wasm, the manifest, the logo, `index.html` and the SPA fallback)
with `Cache-Control: no-cache` and an ETag, so it revalidates to a 304 and an
upgrade is picked up on the next load. `/models/cornelius.onnx` is revalidated
the same way by its own route.

### Auth

Authentication is DB-backed session tokens, not JWTs:

- `POST /api/auth/login` verifies a PBKDF2 password hash and inserts a row into `sessions` (`user_id`, `token`, `expires_at`).
- `authenticateToken` (`middleware/auth.js`) reads the `Bearer` token, looks up its SHA-256 (`authHelpers.hashSessionToken`; the table never holds the token itself) in `sessions` where `expires_at > now`, and sets `req.user = { id, username, role, tcg_api_key, ... }`.
- `requireAdmin` gates admin-only routes on `req.user.role === 'admin'`.
- A bearer token that matches no session is then checked against `users.api_key` — a long-lived read-only credential for external scripts (issue #33). It sets `req.user.via_api_key`, which makes `authenticateToken` refuse any non-GET (403) and `requireAdmin` refuse it outright. No user object the server returns (`/auth/me`, login, settings) carries a key: they report `has_*` flags and provider keys are write-only. The API key itself is stored as a SHA-256, like a session token, and shown once, in the response that creates it; `GET /auth/api-key` answers 410, and a lost key is replaced, not read back. Keys from before the change were hashed in place at boot and keep working. The gate's 401s carry `code: 'session_expired'`; a password change revokes the user's other sessions, an admin reset all of them. Read-only is the whole reason a non-expiring credential is acceptable here; anything that weakens it has to replace it with something scoped.
- Rate limiters (`authLimiter`, `loginLimiter`, `passwordLimiter`, `searchLimiter`, `importLimiter`, and `importPreviewLimiter` for import previews) protect login and expensive endpoints. Signed-in limits count per account, not per IP, so a household behind one router does not share a budget; sign-in counts failures only; a password change allows ten wrong current passwords per 15 minutes per account. Password hashing is asynchronous (off the event loop), and a lookup of an unknown or SSO-only user still runs one hash, so timing does not reveal which usernames exist. `TRUST_PROXY=true` is read as one hop: Express's `true` would trust the client's whole X-Forwarded-For.
- Public share links have their own limiter (60 a minute per IP, artwork images exempt) and reuse a built view for 15 seconds, inside `routes/shared.js`.
- `memberLimiter` (20 per 15 minutes per account) is for letting somebody into a collection, which says whether a username exists.
- Friends has two: `friendExchangeLimiter` for friends' servers calling in (900 a minute per IP), and `friendCallLimiter` for the actions that make this server call an address a member gave it (40 per 15 minutes per account).

Every `/api` router is listed once in `routes/mounts.js`, and `server.js` mounts
from that table: the public entries, then ONE `app.use('/api', authenticateToken)`
gate, then the body parsers and the rest, every one of which requires a valid
session. Only the deliberate public mounts sit
above it — `/api/health`, `/api/auth` (whose non-public routes carry
`authenticateToken` themselves), `/api/shared` (GET-only), `/api/admin` (opens with
`authenticateToken` + `requireAdmin`), `/api/card-art` (public reads, admin-gated
writes) and `/api/friend-exchange` (friends' servers, which have no account here: what
lets a message in is that it is sealed for one, by a key that account accepted; anything
else gets the same 404). `backend/test/invariants.test.js` inspects the composed app and fails if
anything else appears above the gate, if an exported rate limiter is not mounted, or
if `card_cache` gains a writer other than `cacheNormalizedCards`;
`backend/test/apimounts.test.js` fails on a router mounted outside the table.

### Route map

| Mount | File | Responsibility |
|-------|------|----------------|
| `/api/auth` | auth.js | `config` (incl. `setupCodeRequired`, `version`), `bootstrap`, `register`, `login`, `logout`, `me`, `PUT /settings` (per-user, e.g. `tcg_api_key`), `POST/DELETE /api-key` (read-only external key, shown once) |
| `/api` | collection.js | Card `search`, `scan-match`, `collection/cert/:certNumber`; `collection` CRUD + `bulk` + `edit` (any fields on chosen copies, or `count` of them) + `lookup` + `:id/history` + `history/:batch/undo` + `:id/market-value/fetch`; `locations` & `compartments` CRUD; `recommend(-batch)`, `apply-all`, `resort`; `stats`, `stats/history`, `stats/networth`, `stats/games` (every game with its cards, value, change and unsorted copies; all four take `?game=` or `?games=a,b`, `utils/games.js asked`), `export` (`?ecosystem=` Bindarr's own layout, or another app's: moxfield, archidekt, deckbox, manabox, tcgplayer, dragonshield), `import` (`preview: true` describes the file and writes nothing, and `suggest: true` adds the lines that need an answer, `asks`, each with what is off about it and the cards it could be (`finder/suggest.js`); `preset`, `mapping` and `game` say how to read a file; `choices` sends back the cards a preview found and the ones picked, `only_choices` leaves out the rest, `skip_existing` the copies an earlier import brought (`utils/importedBefore.js`); `place` is a container, or `'file'` for where the file says, which `make_places` makes (`utils/importPlaces.js`); the write is one history batch, `batch_id`; `utils/importPipeline.js`); `cards/:id/price-history` |
| `/api/find` | find.js | The search box: `/` as you type, `/all` every result a page at a time, `/printings` of one Magic name, `/every` the same line in several games at once, `/elsewhere` how many cards the words find in other games |
| `/api/decks` | decks.js | Deck CRUD, `:id/cards` (POST takes a `board`, `main` or `side`; DELETE `?board=side`, else the main row), `:id/cards/:card_id/move` (`{from, to, quantity}` between boards), `:id/checkout`, `:id/return`, `:id/locations` (checkout/check-in locator payload). The deck list's `total_cards`/`total_card_types` count the main deck, `side_cards` the sideboard; a deck's cards carry their `board` and per-row `allocated_qty`/`missing_qty` |
| `/api/sets` | sets.js | Set catalog for dividers and scan scoping; non-English Pokémon set lists come from TCGdex, whose ids differ per language; `tcgplayer-unpublished` (sets TCGplayer lists before the Pokémon provider does) |
| `/api/tags` | tags.js | A user's tags: list (with copy counts), create, rename/recolour/share, delete. Which copies carry a tag is set through `/api/collection/edit` |
| `/api/views` | views.js | Saved collection views: name + the screen's config JSON, in order |
| `/api` | lists.js | Lists (`/lists` with each list's sums, in all and `by_game`, the default Wishlist at `/lists/default`, buylists, `decks/:id/missing-list`): items CRUD; `lists/:id/items/:itemId/acquire` ("Got it") adds the copies still wanted through `addCardToCollection`, and takes a wishlist item the collection now covers off its list |
| `/api/set-completion` | setCompletion.js | A set's checklist against the collection (by card, or by finish), `sets`, `started` (how far along each is, `utils/setProgress.js`); `remove` sends one copy of a set's card to the trash: one in no container first, then one no checked-out deck holds, then the newest |
| `/api/members` | members.js | Who can manage the account's collection, and the collections it helps with: list, `choices` (usernames to pick from, without those that contain an @), add several at once (all or none), remove, `helping/:id` (leave), `switch` (put this session in a collection, or back in one's own), `prefs` |
| `/api/settings` | settings.js | App-wide settings (read any; write requires admin) |
| `/api/notifications` | notifications.js | Per-user notification channels (Discord/ntfy/webhook/Apprise; URL and token write-only, reported as `has_url`/`has_token`), `channels/:id/test`, what each channel is sent (`events_*`), price-move thresholds (`PUT /prefs`) |
| `/api/shared` | shared.js | Public, read-only collection view by `share_token` (no auth); `?list=trade` the copies for trade, `?list=wishlist` the owner's default Wishlist in the same row shape |
| `/api` | transfers.js | Trades and gifts between members: `/transfers` (list, propose), `/transfers/:id/counter`, `accept`, `reject`, `cancel`; `/transfers/users` (members who trade, with their trades with the reader and how much they have for trade), `/transfers/marked/:userId` (what a member marked for trade, with what each is worth), `/transfers/sealed/:unitId/trade`. Opt-in per member (`users.trades_enabled`); refused to API keys; a card on an open offer carries `value`, what it is worth to the reader; at accept the offered copies must be unchanged and not held by a checked-out deck; 501 on the phone |
| `/api` | historicalTrades.js | Trades made before Bindarr, recorded by one member and confirmed or declined by the other (`/transfers/history`, `:id/confirm`, `:id/reject`) |
| `/api` | externalTransfers.js | Deals with people outside Bindarr, one account's own record (`/transfers/external`, `/transfers/external/contacts`), sales among them (`transaction_type: 'sale'`: given copies only, an optional buyer, one `sale_total` split by each copy's value or a `sale_price` on each). `?type=sale` or `deal` lists one kind, and `/transfers/external/sales?since=` adds the sales up; runs on the phone too |
| `/api` | backup.js | `GET /backup` (the whole account as one JSON file, outside deals included), `POST /backup/restore` (replace the account's contents from one; ids renumbered, card data only ever added; provenance pointing at another account's history is dropped) |
| `/api/friends` | friends.js | The Feed page: `summary` (the tab's numbers, the only thing polled), the overview, `feed` (its first page also has the new reactions to one's own posts), `posts/:id`, reactions, `people` (add, accept, mute, remove, block, call now), `invites` (friend codes), `follow` (POST and DELETE: "Follow Jeremy"; `follow/offered`: it has been offered, which happens once), `profile`, `picture` (PUT and DELETE) and `pictures/:id`, `draft` (the post being gathered), `people/:id/shelf` and `shelf` (what a friend, or the account itself, shows: a friend elsewhere is asked over the network, and the answer says `waiting` until theirs is here), `shares` (post a container), `trades` (ask, answer, cancel, complete), `DELETE posts` and `DELETE feed`, `directory`, `reports` (admins). Refuses API keys |
| `/api/friend-exchange` | friendExchange.js | Public: one sealed message in, one back (`friends/exchange.js`). The same router answers alone on `FRIENDS_PORT` (`friends/listener.js`) |
| `/api/admin` | admin.js | User management, admin-only collection and runtime metrics, card cache seeding, `catalogs` (list / `build` / `stop` / `progress`), DB backups |

`METRICS_ENABLED=true` enables the admin-only `/api/admin/metrics` panel and
in-memory request/provider instrumentation. `PROMETHEUS_METRICS_ENABLED=true`
enables a Prometheus-only listener at `/metrics`, on
`PROMETHEUS_PORT` (default `9100`), and its instrumentation. The listener serves no
other routes; protect its port with network rules. Both feature flags default to
off. Prometheus exports the same collection totals and per-user card/type
breakdowns as the admin panel, so the endpoint exposes usernames and individual
collection values to clients that can reach the port. Set
`PROMETHEUS_METRICS_TOKEN` to require `Authorization: Bearer <token>`
(`utils/metricsAuth.js`); without it the endpoint is unauthenticated. Runtime
counters are held in memory and reset on server restart; collection metrics are
queried from the database on each scrape. Provider totals include API calls and
catalog card-image downloads; retries count as separate attempts. Prometheus also
exports `bindarr_upstream_requests_by_operation_total` with `operation="api"` or
`operation="card_image"` for the breakdown.

### Device mode (the app without a server)

The Android/iOS app can run with no server ([MOBILE.md](MOBILE.md#device-mode-no-server)).
It does that by running these same route modules inside its WebView, rather than
by reimplementing them:

- `embedded/index.js` is the composition root, the device's `server.js`. It mounts
  the same table as the server (`routes/mounts.js`) in the same order behind the
  same `authenticateToken` gate: an entry marked `device: 'mount'` runs on the
  phone too, one marked `device: 501` answers `501 { deviceMode: true }` there
  (`/api/shared`, `/api/admin`, `/api/card-art`, `/api/friend-exchange` (a phone
  calls its friends' servers and is never called), notifications, binder art,
  trades with other members (every `/api/transfers` path but `/transfers/external`,
  which is mounted ahead of it), `/api/health`). It also answers `/api/scan-match` with the route's own
  `503 notBuilt` shape before the route reaches for Node's `Buffer`, and a scan
  whose on-device embedding failed with `scanFailed`, not `notBuilt`.
- Requests and background database work take turns (`embedded/units.js`, one
  FIFO lock). A WebView cannot carry an async context across awaits, so the
  `async_hooks` stand-in cannot tell a transaction's statements from another
  caller's; taking turns keeps every transaction to one caller. Each request
  holds the lock for its duration; a background unit (exchange rates, the trash
  purge, the product map) lets it go for its network fetches and between its
  transactions. A slow provider call therefore delays the phone's other requests.
- `frontend/scripts/build-device-backend.mjs` bundles it with Vite (Rolldown, CJS
  in, one ESM file out) before every dev/build run. `embedded/aliases.js` is the
  single table of swapped modules: `express` becomes `embedded/router.js` (the
  slice of Express 4's Router the routes use), `sqlite3` becomes an adapter over
  an injected async driver, `fs` reports no files (so scanning stays `notBuilt`),
  `crypto` keeps only `randomBytes`, and native modules (`sharp`,
  `onnxruntime-node`, ...) become a stub that throws if called. Bare imports
  resolve against the frontend's `node_modules`, so the backend's native
  dependencies are never needed to build the app.
- `embedded/dispatch.js` turns `{ method, url, headers, body }` into the req/res
  surface the routes use and back. `frontend/src/device/runtime.js` wraps that
  in `fetch()`: `apiBase.js` sends every `/api` call there in device mode, with
  the device's own session token.
- On first launch `start()` runs `initDb()` (schema and migrations unchanged), then
  creates the `admin` owner with no password and a never-expiring session. It then
  runs the server's startup jobs from `utils/syncJobs.js`. Set lists get a forced
  refresh whenever a launch finds the last one a week old, tracked in a
  device-only `device_state` table, because a weekly timer never fires in an app
  that is opened and closed all day. The same clocks run the daily set check, the
  daily trash purge and the TCGCSV sync, which on a phone runs at most weekly (a
  scan-data download's product-map build counts as that week's sync). Leaving
  device mode for a server stops every timer.
- Scan data downloads from the same pinned Hugging Face commit the server uses
  and must match its SHA-256 (`utils/modelAssets.js`). It is stored where the OS
  does not back it up: Android's backup rules exclude it, iOS keeps it in
  Library/NoCloud (an earlier download in Documents is moved there on launch).
- The SQLite driver (`frontend/src/utils/deviceSqlite.js`) maps db.js's statements
  onto `@capacitor-community/sqlite`. It sends BEGIN/COMMIT/ROLLBACK through the
  plugin's transaction calls, passes `transaction: false` on every run (so
  `withTransaction` owns the transaction), routes PRAGMAs through `query` (Android
  rejects row-returning statements on its update path), and strips iOS's
  `ios_columns` header row. The sqlite3 adapter runs statements one at a time in
  issue order, which is what node-sqlite3's single connection guarantees db.js.

- Scanning: `/api/scan-match` and `/api/search` take `embedding` (milo's 128 numbers)
  in place of `image`. In device mode the app computes it (`frontend/src/device/
  scanEngine.js`, onnxruntime-web) and swaps it into the body, and
  `cvScan.setSource()` supplies the published catalogs the phone downloaded
  (`device/scanAssets.js`), so `cvScan.match` skips only the decode and the
  forward pass. A game with no catalog on the phone answers `503 notBuilt`.
  The model sizes, the sharpness gate, the ImageNet normalisation and the
  corners-to-homography step live once, in `shared/scanModel.mjs`, for the
  server, the browser and the phone: a catalog embedded with one preprocessing
  must be queried with the same, so `backend/test/scanshared.test.js` pins them
  byte for byte. Corners that make no card fall back to the whole frame on the
  phone as on the server.

`backend/test/embedded.test.js` loads the real routes through the same alias table
and drives them through `handle()`, against node-sqlite3 as the driver; it also
covers a backup round trip and a scan through `setScanSource`.

### Card data sources

`tcgApi.js` (Pokémon), `tcgdexApi.js` (non-English Pokémon) and `scryfallApi.js`
(MTG) all normalize provider cards into one shape and upsert into `card_cache`, so
the rest of the app is game-agnostic. Every card carries a `game` field
(`pokemon` | `mtg`) and a `language`. A user's Pokémon TCG API key (stored
per-user) is passed through where available.

#### Games served from TCGplayer's catalogue

Yu-Gi-Oh!, One Piece, Digimon, Flesh and Blood, Star Wars: Unlimited, the
Gundam Card Game and Cyberpunk TCG have no provider of their own: `tcgcsvGameApi.js` (`provider: "tcgcsv"` in the registry,
bound per game through `cardApi.PROVIDERS`) writes their `card_cache` rows and
`sets` from the TCGCSV cache. Card ids are `<game>-<TCGplayer product id>` — the
key the published scan catalogs for these games use (`scan.publishedIds:
"cardId"`; Gundam and Cyberpunk TCG have none, so `null`, and scans only against Bindarr's own
or a locally built catalog), so a scan hit names a card with no mapping table — and set ids are
`<game>-<group abbreviation>` (`g<groupId>` when there is none, or an older group
holds it). A game is activated (`tcgcsv_catalogues`) by its first search, set
list or catalog build; only then is its category synced. After each TCGCSV
version only the groups whose products changed are rewritten and only prices
that moved are updated (per-group hashes). Prices cover every finish TCGplayer
quotes: Normal/Unlimited, Foil (any foil), and Yu-Gi-Oh!'s 1st Edition in
`price_1st_edition`, which is why the registry's `printings: "edition"` maps
Unlimited to `Normal` and keeps `1st Edition` as stored.

#### Pokémon cards TCGdex does not have

On an install whose Pokémon provider is TCGdex, `pokemonTcgplayer.js` fills TCGdex's
gaps from the same TCGCSV cache: a TCGplayer group no TCGdex set with cards covers
is written as cards `tcgplayer-<product id>` in sets `tcgp-<lang>-<code>`, priced
by TCGplayer, and a TCGdex card with no art borrows the product's image. Which
groups those are is measured by the weekly catalog build (it walks every TCGdex
set anyway) and published as `pokemon-tcgplayer.<lang>.json`; an install reads
that file, never TCGdex, and writes the rows in the background of a Pokémon search
or set list (`ensure`, which never syncs TCGCSV itself and does nothing until the
cache holds Pokémon). Only groups whose products or prices changed are rewritten.
A group the coverage stops listing (TCGdex serves the set now, or TCGplayer dropped
it) is taken out with the rows that only described its cards; a card anything else
refers to stays, "anything" being every table with a `card_id` column, read from
the database so that a table added later counts too. A group with no product list
in the day's TCGCSV data (the mirror keeps `[]` for a 404) is unknown, not empty:
the weekly coverage keeps last week's answer for it, and an install leaves its
rows alone until a day with data. These sets are priced by `pokemonTcgplayer.refresh` in the
daily sweep, not by `tcgcsvApi`'s set matcher, and the weekly catalog update never
asks TCGdex for them.

#### The game registry

Which games exist is one table, `shared/games.json`, which both halves load (the
frontend with `with { type: 'json' }`, so its bare-Node tests can too). Each entry carries the game's value and labels, card-id
prefixes, provider, printed languages, printing scheme, feature flags (prices,
scan, grading, graded prices, decks), default deck format and size, card-back
key, marketplace link kinds and how a published scan catalog keys its rows.
`backend/src/utils/games.js` and `frontend/src/utils/games.js` wrap it. Lists of
games (validation, pickers, catalog builds, container restrictions, the
languages each game is printed in) read it; genuinely game-specific behaviour
stays in the provider that owns it.

`games.gameOfId` is explicit about card ids: a registered prefix names its game;
an unprefixed id is pokemontcg.io's only in that API's `<set>-<number>` shape;
anything else is unknown, and `cardApi.getCardById` answers null (the routes,
404) instead of asking pokemontcg.io about it. A new game must register a prefix
— the shape check cannot tell a foreign `abc-1` from a Pokémon one.

`utils/pokemonProvider.js` owns the Pokémon provider decision. It is asked,
never re-derived from the language: four call sites once derived it themselves and
four of them disagreed, which is how 21,828 rows were cached with the wrong
normalizer and ended up with no image and no collector number.

#### Optional pokemontcgapi.com provider

`pokemonProvider.apiFor(lang)` maps the central policy to its client. When the
admin selects `pokemontcgapi`, `en`, `ja` and `zh-cn` use `pokemontcgapi.js`;
other languages retain TCGdex. The existing default migration is untouched.
The credential comes only from `POKEMONTCGAPI_KEY` on the server. Merely setting
it does not enable the provider.

Card and set IDs both use `pokemontcgapi-<canonical-id>`. Aliases are accepted
upstream but normalized back to the canonical ID. `cardApi` dispatches stored IDs
independently of today's setting. There is no guessed cross-provider or
cross-language ID conversion: changing a name's locale does not identify the same
physical printing in another release line.

The API's card endpoint does not document a region filter. Searches filter
`print_region` before applying Bindarr's page/limit window, following cursors even
when a page has no matching region. Set lists use `region=WEST|JP|CN`, and set
cards use the `/cards?set=...` shortcut. All list requests use `limit=250` and
include images and translations but NOT prices: prices are what the API's
credits pay for (a 250-card page measured 1 credit without them and 40 with
them), so listing rows are cached unpriced (`price_trend` null, which
`extractPrices` distinguishes from a genuine zero) and `cacheListedCards` copies
any price already stored onto the incoming row so a listing never erases one.
The price arrives at the two moments the app shows a value: `hydrateCard`, called
by `cardApi.hydrate` when a card enters the collection, fetches that one card
with prices (2 credits); and the automatic sweep prices owned/decked cards in
batches, only those whose stored price has aged past three days, as often as
`app_settings.price_refresh_days` allows (`shouldSweepPrices` is the single gate;
the hourly `price-sweeps` job is unforced). `cacheListedCards` also puts a kept row's
`last_updated` back, so a listing cannot make an old price look fresh to the sweep.
User-entered names are quoted as literal query phrases; set IDs go through the
separate `set` parameter.

`pokemontcgapi_cache` stores complete response bodies, ETags and fetch times for
up to 1,024 requests. A key digest scopes entries to the account's plan visibility;
the key itself is never persisted. Responses are reused for 24 hours, then
conditionally revalidated. In-flight identical requests coalesce, redirects are
disabled, and only a same-origin, same-endpoint next cursor is accepted. A 429
pauses further upstream calls for Retry-After (at least one minute), without
sleeping in the request handler or automatically retrying a paid request.
`card_cache` remains the normalized, durable store, written through
`cacheNormalizedCards`. Cached cards can still answer when the API is unavailable.

`cacheNormalizedCards` also keeps what other writers put in a row. A write marked
`incomplete` (a set brief from a catalog build: name, number and image only)
never overwrites an existing row; the TCGplayer product id and marketplace links
survive a provider that omits them; and a price whose `price_source` is `tcgcsv`
or `tcgcsv-en` is not replaced by a provider's own price when a card is
re-cached by a search, an add or a background refresh. Before this, every
catalog build reset rarity, types, prices and product ids on owned cards.

Every provider client goes through `utils/providerClient.js`: pacing per
endpoint, one cooldown per provider after a 429 (Retry-After in seconds or as a
date, capped at five minutes), during which interactive calls fail fast while
background sweeps wait, a retry policy, one `Bindarr/<version>` User-Agent, and
the metrics hooks. TCGCSV sends the same headers it always has.

Price normalization chooses ungraded Cardmarket EUR, then TCGplayer USD, and
keeps every printing/average column in that source and currency. It ignores slab
quotes and known different locales; `index_eur` is a composite, so it is not
presented as a Cardmarket price. Missing quotes stay absent. Source labels are
`pokemontcgapi-cardmarket` and `pokemontcgapi-tcgplayer`. Its own sweep reads only
stale owned/decked IDs in batches of 25, with a separate timestamp, and only while
selected. The older pokemontcg.io and TCGCSV sweeps skip these IDs/sets.

WhatTrack (`whattrackApi.js`, `WHATTRACK_KEY`, `app_settings.pokemon_price_source`) is
prices only. Its sweep runs after TCGCSV's and replaces the whole row in GBP where set,
number and name single out one card. `price_source` is `whattrack`, or
`whattrack-estimate:<finishes>` naming the finishes that are estimates. While it is on,
TCGCSV and re-caching leave those rows alone. `app_settings.whattrack_asked` (JSON) holds
when each set was asked, so a sweep cut short by the daily limit goes on where it stopped.

Set browsing, `cardSets` downloads and catalog coverage use the selected client.
Existing cached cards and scan catalogs survive a switch; a rebuild includes the
new provider's artwork. A complete catalog can consume many credits and is not
started by selecting the provider.

Offline contract and HTTP integration tests live in
`backend/test/pokemontcgapi.test.js`, with documented fixtures under
`backend/test/fixtures/pokemontcgapi/`. They cover ID routing, admin activation,
search/add, regions, cursor/UI pagination, persisted ETag revalidation, price
currencies, quota backoff and cache fallback. No live key is needed by the tests.

#### Migrating pokemontcg.io card ids

pokemontcg.io shuts down on `pokemonProvider.POKEMONTCG_SUNSET` (1 March 2027).
From then `decide()`/`configured()` answer TCGdex whatever is stored, `tcgApi`
answers from the cache and its client refuses to send (all read
`pokemonProvider.clock`, which tests move), and `utils/pokemontcgShutdown`
(boot, an hourly scheduler job, the phone's launch and upkeep) rewrites a stored
`pokemontcg` setting once, records it in `job_runs` (`pokemontcg-auto-switch`),
runs the same `followProviderSwitch` as Settings, emits `pokemontcg_closed` to
admins and gives old cards TCGplayer art where TCGCSV can place them. It never
renumbers. The pokemontcg.io client, its branches and that module are to be
removed after the date.

`cardApi` cannot translate pokemontcg.io ids: a provider switch leaves every owned row
on them. `pokemonMigration.js` is the one-off, admin-triggered move
(`/api/admin/pokemon-migration/{status,preview,apply,revert}`, mounted inside
`routes/admin.js`). The target is `pokemonProvider.migrationTarget(setting)`:
pokemontcgapi.com when configured, otherwise TCGdex English.

- **Mapping** (`utils/pokemonIdMap.js`, pure). Sets via `setCatalogueMatch`
  (id, unpadded id, `pt5`→`.5`, then name), falling back to a subset's parent
  (TG/GG/SV/Classic Collection sets the target folds in). Numbers via `numKey`
  (padding, `/total`, separators and case dropped; letter suffixes kept). Card
  names must be compatible, and TCGplayer product ids (card_cache,
  `tcgplayer_product`, the `tcgplayer_catalog` product map) must agree where
  both sides have one. Classes: `mapped`, `product` (product id only),
  `ambiguous`, `unmapped`. Ties, mismatches and two old ids on one new id are
  never moved.
- **Preview** lists target sets through the provider clients
  (`tcgdexApi.getSetCards` / `pokemontcgapi.getSetCards`, four at a time,
  cached an hour), never per card, and caches the plan for apply.
- **Apply** calls `backup.createBackup()`, then one `withTransaction`: card-id
  columns are found from the schema (`card_id`, or a foreign key to
  `card_cache`), so tables added later are re-keyed generically by rowid.
  Collection rows are copies and just re-point; a deck listing both ids sums
  (the primary key leaves no other choice); a price point at the same instant
  keeps the target's; the old `card_cache` row is deleted. Every change is
  journaled in `pokemon_id_migration_undo`, the old→new log in
  `pokemon_id_migration_log`, the run in `pokemon_id_migration_runs`. Missing
  target rows are inserted from the listing carrying the old row's
  rarity/types/price, stamped stale. After commit: the local scan catalog's id
  list is re-keyed, cards are hydrated through `cardApi.hydrate`
  (pokemontcgapi.com in one batched priced listing), TCGCSV re-prices, and a
  provider switch gets the same follow-up as Settings.
- **Revert** plays the newest run's journal back, skipping rows changed since.
- Apply refuses to run during a catalog or product-map build (the latter opens
  raw `BEGIN`/`COMMIT` on the shared connection). Re-running apply is a no-op
  for data and resumes unfinished hydration.

Tests: `test/pokemonidmap.test.js` (the mapping table, from
`test/fixtures/pokemonmigration`), `test/pokemonmigration.test.js` (preview,
apply, re-run, revert over a temp DB through the admin router),
`test/pokemonmigrationapi.test.js` (pokemontcgapi.com target).

#### Riftbound

`riftcodexApi.js` reads RiftCodex (free, no key, `RIFTCODEX_BASE_URL`). The
catalogue is fetched whole (pages of 100) on first use — a search, the set list, an
id, a catalog build — cached through `cacheNormalizedCards` with `keepPrices` (it
carries no prices, so its re-cache must not null the swept ones), and refreshed by
the weekly set refresh only on installs that hold Riftbound cards. Search reads the
cache, with domain/type/rarity/supertype filters.

Ids are `riftbound-` + the lowercased `riftbound_id` with every character outside
`[a-z0-9-]` written as `.` + hex (`unl-229*-219` → `riftbound-unl-229.2a-219`),
which round-trips and needs no escaping in URLs, SQL or CSV. Records sharing a
`riftbound_id` are either one printing listed twice (identical faces; the record
with a TCGplayer product is kept) or distinct printings (OPP promo and Metal): the
canonical one keeps the plain id, the others get `~<RiftCodex id>`. Names never
merge printings. New card columns: `orientation` (battlefields are landscape),
`artist`, `card_text`, `attributes` (energy/might/power JSON; energy is also `cmc`).

Prices: `riftboundPrices.js` reads TCGCSV category 89 from `tcgcsvApi`'s cache
(same pacing, 403 cooldown and base URL). Category 89 is synced once the install
has used Riftbound (a Riftbound card cached, owned or not), and backfilled into the
current version the first time. Match is by product id only; Normal →
`price_normal`, Foil → `price_holofoil`, trend prefers Normal; a missing quote
leaves the stored price. Own clock: `riftbound_prices_swept_at`.

Sets RiftCodex lacks (Radiance, on 2026-11-16; #181): `riftboundTcgplayer.js`
writes each TCGplayer group of category 89 whose set RiftCodex serves no card in,
from the TCGCSV cache, with no request of its own (server and phone alike). Ids are
RiftCodex's shape, built from the group abbreviation and TCGplayer's Number (RAD +
`061a/167` → `riftbound-rad-061a-167`; 1,213 of 1,224 RiftCodex codes come out the
same), so when RiftCodex adds the set its rows land on the same ids. Products
sharing a Number follow RiftCodex's canonical rule and the others get
`~tcgp<product id>`; a Number of no RiftCodex shape (`T02 // T05`) gives
`<set>-tcgp<product id>`. Products RiftCodex already serves under another set,
sealed product and groups of sealed product only are skipped. A row has TCGplayer's
name, number, rarity, picture and product id, and its card type, domains, tags and
stats from the `ext` the slim cache keeps on category 89 cards (`tcgcsvSlim`
`riftboundProduct`, an optional field, so `SLIM_VERSION` stands); no rules text. RiftCodex's refresh
records the sets it serves (`riftcodexCovers`) and takes over any it now has: its
rows replace these on shared ids, and fallback cards it lacks go unless something
refers to them (`utils/cardReferences`, the rule `pokemonTcgplayer` uses). Every
Riftbound read (search, set list, id, set listing, catalog build) first brings the
rows up to date (`ensure`: local, cheap once current); only groups whose products
changed are rewritten, prices are the daily sweep's. With TCGCSV cached but no
category 89 in it, `ensure` starts the first-use sync `tcgcsvGameApi` uses (at most
hourly); with no TCGCSV data at all, the scheduled sync brings it. The weekly CI
catalog build syncs category 89 before walking Riftbound's sets.

Deck rules are the `riftbound` entry in `shared/deckRules.mjs`: per-zone copy
limits (enforced on add) and Riot's construction rules as deck warnings. Scan: `cardSets` lists
cached sets, `catalog.embedUrl` embeds Riot's full-width art; landscape art is
squashed into the square as printed, like the camera dewarp of a card held the way
it is printed. Real-model accuracy is unmeasured.

#### Marvel Champions

`marvelcdbApi.js` reads MarvelCDB (free, no key, `MARVELCDB_BASE_URL`): the whole
catalogue in one answer (~4.3k cards), on first use, cached through
`cacheNormalizedCards`. `sets-check` asks daily with `If-Modified-Since`, on installs
that hold its cards, and an unchanged catalogue is an empty 304
(`app_settings.marvelcdb_version`; raise `SHAPE` when normalizing changes). A phone
without a server can't be answered so and fetches it all, weekly (MOBILE.md).

MarvelCDB has a row per printed side and per letter. `realCards()` makes one card of the
sides of one, keeps the lettered rows that are cards of their own, and leaves out strays.
Ids are `champions-` + its code (`champions-01097`, `champions-01043a`). A "set" is a
product, `attributes.quantity` is how many copies it holds, and a reprint shares its
`oracle_id` with the first printing.

The game has no boosters, finishes, rarities or prices. What the UI leaves out for that is
asked of the registry (`hasBoosters`, `offersPacks`, `showsWorth` in `utils/games.js`,
`hasFinishes` in `utils/cardOptions.js`), not of the game's name, and a game with
`features.packs` gets the pack page. `routes/packs.js` lists the packs with how much of
each is owned, and adds up to 200 at once, one history batch for all, new boxes included.
What one card of a pack cost stays unknown (`purchase_price` null).

Deck rules are `championsWarnings` in `shared/deckRules.mjs`: the hero, their own cards,
aspects, and the heroes whose card changes those rules (`attributes.requirements`,
`options`). A MarvelCDB list names its hero without a count and calls cards by their short
name with the product in brackets: `LIST_NAMES` and `heroLeftOut` read those.

#### Two names per card, and which is which

`card_cache.name` is the **searchable** name and `printed_name` is the name **on the
card**. Display reads `printed_name || name` (`utils/languages.displayName`,
`langHelper.getCardDisplayName`); search reads both columns (`utils/cardSearchSql`,
`filterCopies` in `utils/cardsView.js`); logic that must not split a card across languages — the
four-copy deck rule, CSV export, marketplace links — reads `name` only.

Scryfall hands over both for free. TCGdex publishes one name per language, so
`normalizeCard` writes the localized name into both columns and
`tcgdexApi.learnEnglishName` fills `name` in from the card's own English printing
when a card is added (plus a backfill on the price sweep). A Japan-exclusive set has
no English printing and keeps the localized name in both columns.

A copy's language is chosen separately from the card that was picked — the add form's
dropdown, or a scan the English catalog answered — so `cardApi.printingInLanguage`
swaps the row for that language's printing inside `addCardToCollection`, which every
add path routes through. MTG resolves by set + collector number (language-invariant),
TCGdex by the language segment in its id. Null means keep what was picked: a card
never printed in that language, or a pokemontcg.io id, which is English-only and
whose set numbering does not map to TCGdex's.

### Image identification pipeline

Image-only, no OCR. Two ONNX models, both game-independent — a card is a card to
a corner detector and an embedder — so only the catalog differs per game and
language.

The browser does the first half. `utils/detectWorker.js` runs **cornelius**
(384×384, ~4.2 MB, fetched once from `GET /models/cornelius.onnx`) through
`onnxruntime-web` on a worker thread to draw the live outline, then
`scanner/scanFrame.localDewarp` perspective-warps the captured frame to a 448×448
square using the shared `shared/imgproc.mjs` and uploads only that. Two reasons:
the previous version posted a JPEG per preview frame (~2.7 MB per minute of
pointing the camera at a card), and the outline on screen is now *by
construction* the crop that gets matched. Detection is ~80 ms per frame on the
wasm EP — name the EP explicitly, WebGPU measured 1075 ms for this model. Since
1.8.3 the detector is fastweb-single (still served as `cornelius.onnx`), ~22 ms
on one wasm thread on a desktop. In the native app the outline instead comes from
the `bindarr-native-detector` plugin (native ONNX Runtime on all cores; see
MOBILE.md "Native card detection"), with the worker as its fallback. Both share
`utils/detectResult.js` for everything after inference. One detection runs at a
time, and `utils/framePacer.js` starts the next with the camera's newest frame as
soon as it is answered. Waiting for the next frame instead would round each one up
to whole camera frames.

The photo is taken once the card lies still, which is a speed kept up for a time
(`autoCapture.nextSteady`) and not a number of detections: those are further apart on
a slow phone, and counted one by one they took a steadier hand there than most people
have. It is cut out of the picture its corners were found in, kept at full size while
the detector works on it, not out of what the camera shows by then.

Server side, `cvScan.match(buffer, game, topK, opts)`:

1. **Dewarp.** An already-rectified upload (`cropped: true`) is only resized to
   448 — re-running cornelius on a crop that already *is* the card would find the
   same square again for the price of a decode and a forward pass. A whole frame
   goes through `detectAndDewarp`: cornelius on a 384 copy, then a homography onto
   a 448 square sampled from a 1200px decode. Below a sharpness of 0.02 the corner
   peaks are flat — nothing card-like in frame — and the raw frame is matched
   instead, which still recovers most of those.
2. **Embed.** **milo** turns the 448 square into a 128-d L2-normalised vector.
   One crop, one forward pass, reused by every catalog swept. It is most of a scan's
   time, so it runs on two threads where there are two cores: 104 ms instead of 195 on
   a dual-core Pentium.
3. **Sweep.** A brute-force dot product against each catalog (both sides are unit
   vectors, so the dot product *is* the cosine). 21,775 rows costs ~6 ms, which is
   why there is no ANN index here: building one would cost more than it saves.
4. **Rank.** Hits from every catalog merge into one list sorted by score —
   comparable because it is the same model and the same normalisation — deduped by
   id, and cut to `topK`.

The route (`POST /api/scan-match`) hydrates each candidate from `card_cache`,
re-expresses it in the scanned language, and `scanner/scanDecision.js` gates the
result: a card it is sure of is added, any other becomes a question in the session's
list ("Which card is it?"), and scanning goes on either way.

#### Language is a fallback chain, not a filter

Artwork is identical across languages, so any catalog can answer *which card this
is*; only the printing differs. `loadAll` therefore sweeps the catalog for the
scanned language **and** the English one, and the route re-expresses the winner
(`getPrintingInLang` — by set + collector number for MTG, by id for Pokémon)
before it reaches the picker.

That second sweep is not a nicety. A non-English catalog is only as complete as
its provider: TCGdex serves card records for **28 of the 177 Japanese Pokémon
sets it lists**, so a Japanese catalog holds ~3.3k of ~16k cards. A cosine sweep
never returns nothing, so every card outside those 28 sets used to come back as
the nearest of the wrong 3.3k, sometimes confidently. The English catalog has a
row for nearly all of them — verified: Japanese スズナ → Candice at 0.863,
モンジャラ → Tangela, ダブラン → Duosion, from the English catalog alone. The right
card in the wrong language beats a wrong card in the right one.

The two catalogs hold the same card, though, a hair apart, and rivals that close make a
question of a certain match. `scanCandidates.settleLanguages` settles it once the hits are
named: an English hit that re-expresses to a card already in the list is dropped, and one
that stays English (`langFallback`) goes behind a card of the language that is the same
picture (`utils/sameArt.js`, the two catalog rows compared) and scores within
`STRONG_MARGIN` of it. An English hit of any other picture stays a rival, for the
language's catalog may lack the card. Measured in December 2026 with blurred, tilted and
glared pictures of the catalogs' own cards (so kinder than a phone), about 200 each:

| scan | catalogs | right card first | added by itself | of those wrong |
| --- | --- | --- | --- | --- |
| Portuguese (196) | English | 183 | 178 | 7 |
| Portuguese | + its own, not settled | 187 | 25 | 5 |
| Portuguese | + its own | 192 | 184 | 0 |
| French (193) | English | 172 | 164 | 4 |
| French | + its own | 185 | 178 | 0 |
| Italian (199) | English | 187 | 174 | 0 |
| Italian | + its own | 191 | 184 | 0 |
| Traditional Chinese (200) | English | 0 | 170 | 170 |
| Traditional Chinese | + its own | 182 | 155 | 0 |

The rest of the Chinese ones are questions: one picture is printed in several sets or foils.
With each scanned card taken out of its language's catalog the answer is a card of another
Pokémon as often as without this rule (2 of 200), but another printing of the same picture
more often (30 against 16): a reprint cannot be told from the card by its picture.

#### Set scoping is a filter, and it is per catalog

Passing set ids skips every row that does not belong *before* scoring: the whole
point of scoping is that a runner-up from an unwanted set can no longer outrank
the right card. There is nothing to build — the ORB path needed a per-set index
first, which was the client's old "preparing set" wait.

The filter is evaluated per catalog, because set ids do not survive a language:
`SV4a` names no row in the English catalog. A catalog with no rows in scope is
**dropped** from the sweep rather than searched unscoped, since searching it
unscoped would reintroduce exactly the wrong-card answer the scope exists to
prevent. If no catalog has rows in scope the filter is ignored entirely — "no
match" for a card that is plainly there is the worse failure.

#### "Nothing here is your card"

A sweep always returns its nearest row, so a card the catalog has never heard of
arrives in the same shape as one it has. The gate is how far the winner stands
above **its own catalog's** ranks 2–11 (`GAP_FLOOR`, default 0.10, env
`CV_SCAN_GAP`) — not its absolute cosine, because absolute cosine tracks photo
quality and the gap does not. Measured by `scripts/measure-scan-floor.js` over 60
cards per catalog, each searched with its own row masked out so that it *is* a
missing card:

| strangers accepted | reference-quality input | blurred / tilted / dim input |
| --- | --- | --- |
| absolute cosine ≥ 0.65 | 31–41 of 60 | 15–19 of 60 |
| gap ≥ 0.10 | 12 of 60 | 11–12 of 60 |

One threshold, same behaviour on a good photo and a bad one, across both the
3,296 row Japanese catalog and the 21,771 row English one, and no correct answer
was rejected in any of the four runs (worst genuine gap 0.105). The gap is
measured within a single catalog on purpose: the same card sits in both the
Japanese and the English one, and its own twin a rank down would flatten a merged
neighbourhood and make every correct answer look like a stranger.

When it trips, the response carries `notInCatalog: true` **and** the candidates.
The client adds nothing and says it may be none of these, but still shows the
list: a bad photo and a missing card look identical from here, and one
of the candidates is right often enough to be worth the glance. The strangers
that do get through are cards whose *artwork* is reprinted elsewhere — right art,
wrong printing, which no similarity gate can separate and which the client's
same-name check already routes to the picker.

The server now says so itself. Above `STRONG_SIM` the card is known, and when
the candidates within `STRONG_MARGIN` of the top share its artwork,
`scanCandidates.breakPrintingTies` orders them by the printing the user owns,
then the scan's language, then the newest, and the response carries
`ambiguousPrinting: true`. The scanner (`components/scanner/scanDecision.js`)
treats that as a printing to pick rather than a confident add; without the
field, its own same-name check still decides. Scores and the margin are
unchanged; only the order inside a same-art group is.

#### "That is a Magic card"

The scanner sends the other games the user has on (`others`). When the scanned game's
catalogs are not sure of a card, `lookElsewhere` asks the ones of those games that are
built, with the vector it already has, and answers `looksLike` when one has a hit as
strong (`STRONG_SIM`) and as clear of its neighbours (`GAP_FLOOR`) as a scan of that game
would need. With 24 cards each of Pokémon, Magic and Lorcana under the scanners of the
other two games it named 144 of 144 from good pictures, 139 from blurred and tilted ones,
and none wrong. A catalog is read from disk at its first use, so a scan waits 1.5 s for
them at most. `scanner/OtherGame` shows it; pressing its button changes the game, and the
camera, which outlives that, scans the card again.

### Why embeddings replaced the ORB stack

The previous pipeline was a 64-bit dHash sweep plus a bag-of-visual-words lookup
for recall, then ORB descriptors with a RANSAC homography to verify. Measured
against CollectorVision on the same 100-card noisy MTG sample:

| pipeline | exact printing | right card | latency |
| --- | --- | --- | --- |
| hash 250 + BoVW 10 + ORB verify | **78.0%** | 88.0% | 1187 ms |
| cornelius + milo | 76.0% | **90.0%** | 310 ms |

Two points of exact printing for 3.8× the speed — and the reason to switch is
what went with it. ~2.6 GB of per-set ORB indexes plus two whole-game rollups
became two ONNX files and one catalog per (game, language) at ~5 MB per 10k
cards. There is no index build in the scan path at all, so set-scoped scanning
needs no preparation and a scan has no geometric verification stage to be slow in.

Both models are AGPL-3.0 ([milo](https://huggingface.co/HanClinto/milo),
[cornelius](https://huggingface.co/HanClinto/cornelius)) and Bindarr is MIT.
Shipping them enabled is a licensing decision, not only a technical one.

Test-time augmentation (two extra dewarps at 0.92×/1.08× crop tightness, averaged
as unit vectors) took exact printing from 76% to 81% with right-card unmoved, for
two more forward passes — ~100 ms of a ~255 ms scan. Removed for latency; the git
history has it if that trade ever looks different.

### Catalog builds

A catalog is one (game, language) pair, and building it has two phases:

1. **Cache** — walk every set the provider lists for that language and pull its
   cards into `card_cache` (`cardSets.cacheSetCards`).
2. **Embed** — run every cached card's artwork through milo and write the
   embedding table the scanner sweeps (`milo-<game>[-<lang>]-local.bin`, plus a
   `.json` carrying ids, dimensions and source urls).

They are one job rather than two buttons because phase 2 can only ever be as
complete as phase 1 — and phase 1 is the half that was missing for years.
Caching used to happen only as a side effect of building a scan index, so a set
nobody indexed, searched or browsed simply was not there: Pokémon held 7,118 of
20,460 English cards (35%), with 104 of 174 sets holding only the handful the
owner happened to have.

Both phases resume. Phase 1 is idempotent; phase 2 keeps every embedding whose
**embedded** source url is unchanged. A cancelled build — the Stop button, or a
`docker stop` during one — writes what it has **plus** the previous catalog's
vectors for every card it did not reach, so stopping a rebuild never shrinks the
catalog, and resuming reuses all of it. Local Magic builds embed back faces too,
as `<id>_back`, the way the published catalogs do. Each catalog's meta records
the scope it was built with, which the weekly auto-update rebuilds within. A set with
no data in the chosen language raises an *absent* error rather than a failure —
per-language provider coverage is patchy enough that counting gaps as failures
would abort every non-English build partway through.

Admin → Scan catalogs drives it (`/api/admin/catalogs`, admin-only) and lists what
exists **with a denominator**, because "built, 3,297 cards" reads as complete and
is not. English is counted against the `sets` table; a non-English total comes
from the provider's own set list for that language, so Japanese Pokémon reads
*3,297 of 16,192*. A catalog can be perfectly built and still cover a fifth of the
game.

The scanner matches card **art**, so a build embeds a sharp image rather than the
thumbnail the UI shows: TCGdex's `/low.webp` (245×337) becomes `/high.webp`
(600×825), pokemontcg.io's 245px `{n}.png` becomes `{n}_hires.png`, Lorcast's
`normal` becomes `large`, and TCGplayer's `_200w.jpg` becomes `_in_600x600.jpg`.
Embedding the thumbnail meant matching the camera's sharp 448 crop against an
upscaled blur. Resume keys on `catalog.artKey` of the url actually embedded: a
resolution change re-embeds, while an encoding change does not — TCGdex's WebP
and PNG of a card embed to cosine 0.996–0.999 (two different cards score ~0.32),
so the move from PNG to WebP (~73 KB against ~290 KB a card, a whole English
Pokémon build ~1.6 GB instead of ~6.3 GB) re-downloads nothing.

What a build costs is almost all images (measured 2026-11-15): Magic ~110k at
~130 KB, Pokémon ~22k. The card lists are cheap, and a whole-game English Magic
build reads Scryfall's `default_cards` bulk file (77 MiB gzipped JSONL, streamed
by `scryfallBulk.js`) instead of ~946 paged searches; `CATALOG_SCRYFALL_BULK=0`
goes back to searching. A scoped Magic build searches its exact codes, twenty to
a query. Magic families nest: `cardSets.mtgRootIndex` folds every descendant into
its release (51 sets, ~1,000 Commander tokens and art cards, sat two levels down
and were never fetched) and leaves digital sets out of every family.

Embedding runs in worker threads (`embedPool.js`, `embedWorker.js`;
`CATALOG_EMBED_WORKERS`, default cores − 1 up to 4). onnxruntime-node's `run()`
blocks the thread that calls it — measured 0 event-loop ticks across a 45 ms
inference — so on the server thread a build stalled every request for hours, and
milo takes batch size 1 only, so threads are the way to use more cores. A
stopped build keeps every vector it did not reach, and a card whose image fails
to download keeps its previous vector.

**Weekly update.** `catalog.setsBehind` lists the sets a build of the catalog
would walk (`listAllSets`, the build's own universe, in the provider's own ids)
that have nothing cached in the catalog's language — for a scoped catalog, only
its own sets (`scope` in its meta, the union of every scoped build). A set a
build found empty upstream (`set_data_gaps`) is retried by four builds, since
providers list a set before its cards, and then stops counting. `grownSets` adds
the sets the catalog already has that are unfinished: cached cards with art the
catalog lacks, or a provider total above what is cached; a set that stays
unfinished with nothing changing for eight builds is left until something moves
(`catalog_set_checks`). The weekly job builds every behind catalog in turn, the
one built longest ago first (`catalog.autoUpdates`), each as exactly those sets.
The old count compared the `sets` table with card_cache and never reached zero
for Magic (114 digital and unreachable sets), so it rebuilt the whole game every
week, and it took only the first behind catalog, so Magic, Lorcana and Riftbound
were never updated at all.

Locally built catalogs are keyed by `card_cache.id`, so every hit resolves by
construction. The published fallback catalogs (`milo-<game>.npz`, read by
`utils/npz.js`) are keyed by provider id — TCGplayer product ids for Pokémon, of
which only ~24% map to a card a given install has ever cached — which is why a
local build always wins when one is present.

### Published catalogs (the `scan-catalogs` release)

So that no install has to download a game's worth of images, the project builds
the catalogs itself: `.github/workflows/scan-catalogs.yml` runs every Wednesday,
one job per catalog (every scanned game in English, and Japanese Pokémon), and
publishes them as assets of the `scan-catalogs` release. It is a prerelease on a
tag of its own, so the update check (`/releases/latest`) never returns it and no
`v*` workflow fires for it.

**Format** (`utils/catalogSegments.js`, shared with the phone app). A catalog is a
base segment followed by delta segments. A segment is `BCS1`, a JSON header (ids,
ids removed, generation, sequence) and the vectors as float16: half the bytes, and
a unit vector round-trips within 1e-4 per component (measured), far below any
difference a cosine search can see. `<key>.json` is the manifest: the segments in
order, each with its size and SHA-256. Rows are Bindarr card ids, so every match
names a card.

**Build** (`scripts/scan-catalogs/build.mjs`). It restores the published catalog
(the segments, plus `<key>.state.json.gz`: the image url each row was embedded
from) into catalog.js's own local-catalog files, caches every set into a throwaway
database, and runs the normal build, so only new or changed art is downloaded and
embedded (`artKey` resume). The result is compared with the published float16 bits
and the difference becomes one delta segment. A new base, under the next
generation, is written when nothing is published yet, on `--rebase`/`--fresh`,
after 26 deltas, or once the deltas hold a quarter of the rows. A published card
the build did not embed is removed only when it is provably gone
(`utils/catalogDiff.js`): no longer listed, from a set this run knows the whole of
— one it downloaded or, for Pokémon's TCGplayer-only cards, a group whose product
list came back. The state file records each row's set. A set that failed to
download, a group TCGCSV had no data for, or an image that would not download
keeps last week's vector, and the run's summary names the failed sets and groups. A build that would still remove more than 3%
of the published rows is refused: that is a provider failing, and publishing it
would delete those cards from every scanner. For Pokémon the build also works out
which TCGplayer groups TCGdex lacks (`pokemonTcgplayer.computeCoverage`), publishes
that as `pokemon-tcgplayer.<lang>.json`, and embeds those cards too; when a TCGdex
set failed to download, last week's coverage stands, since a set that failed reads
exactly like one TCGdex does not serve. A last job writes `catalogs.json` (what
Admin lists) from the manifests, read through the API rather than the CDN, and
deletes segments of superseded generations only. The build jobs run `npm ci` and
provider code for hours with a read-only token and hand their files over as
artifacts; only the two short jobs that create the release and publish to it can
write.

**Install** (`catalogReleases.js`, Admin → Scan catalogs → Bindarr's catalogs). The
manifest first, then only the segments not on disk (or on disk at the wrong size),
each refused as it streams once it runs past the manifest's size, then checked for
SHA-256 and a clean decode before it is kept. A new generation downloads into
`<key>.next`, emptied first, with its state file, and replaces the working one in
one rename only when complete. Pokémon catalogs are keyed by TCGdex's ids, so they
are offered only while TCGdex is the install's Pokémon provider (`fitsInstall`);
`applyProvider`, run at startup and after the provider changes, switches an
installed one off (not loaded, updated or downloaded) or back on. The `scan-catalog-releases`
scheduler job repeats that daily for every installed catalog: one manifest request
when nothing changed (`CATALOG_AUTO_UPDATE=0` turns it off, `CATALOG_RELEASE_URL`
moves it). `cvScan.load` applies the segments in order and merges the result with
a catalog built locally for the same game, the local row winning a shared id. A
match the install has never cached is fetched by `cardApi.getCardById` (one TCGdex
or Scryfall request; none for the TCGCSV-served games). Phones do the same in
`frontend/src/device/scanAssets.js`, falling back to the model author's snapshot
when the release cannot be reached. A phone installs no segment it cannot verify
(no WebCrypto, no install), and asks for the release's list only when its scanning
setup is opened.

Measured with the script end to end against a local stand-in for the release
(2026-11-15): a rebuild with nothing new uploads nothing, a set added becomes a
delta of just its cards, an install downloads base plus delta, and the vectors it
loads match the build's to 9.6e-5. Ten scans of card art photographed on a
background, five after a generation change, all found their card (cosine
0.84–0.96, runner-up 0.60–0.74).

### Measuring the scan gate

`GAP_FLOOR` decides whether an answer is presented as an answer at all, so it is
measured rather than guessed:

```bash
node scripts/measure-scan-floor.js pokemon Japanese 60
```

It samples catalog rows evenly (not the first N — ids are ordered by set, so the
first N would measure one set's internal confusability), degrades each card's own
art two ways, and reports two distributions per regime: **genuine**, searched
against the whole catalog, and **impostor**, the same image with its own row
masked out, which is exactly the missing-card case. It then sweeps candidate
thresholds for both the absolute cosine and the gap, printing what each would cost
in strangers accepted and correct answers rejected.

Read the two regimes against each other rather than in isolation: a threshold
whose columns move between them is measuring photo quality, not card identity.
Both are optimistic — neither models glare or a shadow across the art — so prefer
a gate that behaves the same in both over one tuned to either.

### The search box

`GET /api/find` (`routes/find.js`) answers each pause in typing from memory and the
database; no request waits for a card source.

- `shared/cardFind.mjs` reads the line, on the server, on the phone and in the
  browser alike: which words are a name and which a set, number, finish, price,
  container and so on (`parseLine`), and the index names are matched in, typing
  mistakes included (`createNameIndex`). A line with two readings ("rare candy" is a
  card and a rarity) is tried each way; the first that finds a card wins.
- `finder/library.js` keeps the names, sets and numbers of the last four games
  searched, read from `card_cache` and `card_name_list` once and then only what was
  added. `finder/match.js` turns a reading into rows, `finder/mine.js` reads the
  user's own copies, `finder/answer.js` puts the answer together.
- `finder/lists.js` fetches a game's list of cards, in the background, the first time
  it is searched and every three days after. TCGdex and Scryfall lists go into
  `card_name_list`, never `card_cache`: a row there is a card the install uses, whose
  price is kept up to date.
- `finder/lookup.js` asks the source for what an answer lacks: a price, a picture,
  Magic's printings of a name, and filters only Scryfall can answer (`f:modern`). Only
  with `deep=1`, which the client sends once the line has rested; `asking` in the
  answer says when to come back.
- A game whose `finder` in `shared/games.json` is `names` (Magic) is answered by card
  first, then by printing.

In the frontend, `components/finder/` is the box and its panel, `FindPage` the results
page, `utils/finder.js` the rows and addresses, and `utils/finderOffline.js` the same
search over the user's own cards when the server cannot be reached.

### Sets

`setListing.js` answers which cards a set has, for the Sets page and for a run of numbers
(`GET /api/set-completion`). Each game has its lister: a card source's own list, kept in
`set_listings` for three days, or for the games that come from TCGplayer the rows of its
catalogue (`tcgcsv_cache`). On a phone that catalogue may still be downloading: the answer
is then a 503 with the code `catalogue_pending`, and the page asks again by itself.
A listed card nobody has opened yet may have no more than its name, number and picture. It
says so (`incomplete`, `utils/cardBrief.js`), and what is added of it is looked up first,
so that it goes in with the right finish.

### Prices

`utils/priceHelpers.resolveCardPrice(row)` is the single answer to "what is this
worth", and its order is: `collection.market_value` (this copy's own value),
then the price column matching the row's `printing`, then `price_trend`. Any
query whose result reaches it must select `c.market_value` alongside the
`cc.price_*` columns, or a graded copy silently reverts to the raw card's price
in that one view — the failure is invisible, it just reads low.

Where the provider price itself comes from depends on the game AND the language,
because it depends on which marketplace sells that printing:

| Rows | Source | `price_source` | Currency |
|------|--------|----------------|----------|
| MTG, any language | Scryfall `prices.usd`, else `prices.eur` (reversed when `app_settings.mtg_price_source` is `cardmarket`) | `scryfall` | USD or EUR |
| Pokémon English / Japanese | TCGCSV (TCGplayer categories 3 / 85) | `tcgcsv` | USD |
| Pokémon other languages | the **English** TCGplayer product | `tcgcsv-en` | USD |
| Pokémon fallback | TCGdex's Cardmarket block | `tcgdex` | EUR |

Two rules hold that together. **A row is never mixed**: if a printing's USD price is
missing, the EUR normal *and* foil prices are used together, because a USD normal
next to a EUR foil is a pair nothing can compare. And **nothing is converted** — an
exchange rate is a live number this app has no source for, and a stale hardcoded one
misprices a collection silently — so `price_currency` travels with the row and the UI
prints the matching symbol (`utils/formatPrice.priceText`). Collection totals sum the
currencies as-is; `/api/stats/networth` reports `currencies` so a consumer can tell.
`price_history.currency` records each point's currency, and the chart and timeline
read only points in the card's current one, so a currency switch starts a new series
rather than drawing a price move.

The timeline (`/api/stats/history`) reads only the moments it draws
(`utils/valueHistory.js`). Its bare `{ date, value }` array holds one price per
card. `?detail=1` is what Home uses: `{ points, change, recordedSince }`,
where a copy is worth at a past moment its value today times the card's recorded
price then over its recorded price now, so the last point equals Net Worth, and
`change.price + change.added` is what the line rose. `period` is a number of days, `1y`,
or `all` (from the oldest copy, at least 30 days).

`GET /api/stats/todo` is Home's to-do list: cards not put away and since when, offers
waiting for an answer, and up to 50 cards whose price moved at least 20% and 1.00 in
seven days, in one currency or, with no rates, each in its own.

**Price history storage and thinning.** `price_history` is `WITHOUT ROWID`, keyed
`(card_id, recorded_at)`, so the key is not stored twice; a database made before is
rewritten once by `initDb` (one transaction, retried at the next start if it fails).
`utils/priceThinning.js` keeps, per card and currency, every point of the last
`PRICE_HISTORY_DAILY_DAYS` days, the last point of each older week and the first
point. It runs only from `backup.runScheduledBackup`, after that run's backup is
stored, a few cards per transaction. Device mode has no scheduled backup, so never
thins.

`tcgcsv-en` exists because TCGplayer has no German, Korean or Chinese Pokémon
catalogue: those cards are priced off the English product for the same set and
number. That is the closest real quote and much better than 0.00, but it is not the
printing the user owns, so the card's panel labels it "TCGplayer (English printing)"
rather than presenting it as this card's price.

Coverage is a function of the sweep's scope, not of the cache: `tcgcsvApi`'s daily
sweep runs over sets the user owns cards from (`scope: 'owned'`, one request per
set), so a browsed-but-unowned set reads 0.00 until a card from it is added.

What a slab holds is a question of its own. `psaApi.js` asks PSA for a certificate
number, with the owner's key, and keeps the answer in `psa_cert` for good.
`utils/slabLabel.js` reads the label (the card's name, its language) and puts the
cards the source has for it in order, by name, set and the label's year.
`GET /collection/cert/:certNumber` names a `best` one only where a single card
clearly fits: a label says which card it is, not which printing, so nothing is
added before the owner has seen it.

`market_value` is written from two places and read as one number: the owner types
it (`PUT /collection/:id`, source `manual`) or fetches it
(`POST /collection/:id/market-value/fetch`, source `pokemonpricetracker` or
`pokeinvest`, the owner's `graded_price_provider`). The fetch path lives in
`gradedPrices.js` and exists because no card API prices slabs. It is per-request
and never swept: PokemonPriceTracker's free tier meters at 100 lookups a day,
PokeInvest's at 1,000 a month. PokeInvest (`pokeinvestApi.js`) is asked by
TCGplayer product id, and an answer naming another product is refused; a slab
takes the median for its grader and plain numeric grade (never a Pristine 10 or a
Black Label for a plain 10), an ungraded copy the median for its own condition. A
Near Mint copy with too few sales falls back to every ungraded sale, a played one
does not, and a Damaged one is refused before any call (PokeInvest has no such
bucket). Sale prices are in US dollars and are converted to the card's own
`price_currency` before they are stored (`gradedPrices.inCurrency`), because a
copy's `market_value` is read in that currency (409 when there is no exchange rate
yet).

A price sweep in which every request failed throws instead of being recorded as
done, so the failure notification fires and the sweep is retried within the
hour. TCGdex rows take every finish's price from one source (TCGplayer when it
has any, else Cardmarket), so a row never mixes dollars and euros, and the price
chart plots Cardmarket's 1/7/30-day averages only beside a trend in their
currency. `frontend/src/utils/resolveCardPrice.js` mirrors the same order
for cards not yet saved.

**What a copy is worth to its owner** is one more step on top:
`priceHelpers.copyValue(row, valuation)` (and `copyValueSql` for queries that sum
or rank in SQL), from `shared/copyAttributes.mjs`. A proxy is worth 0; a value set
on the copy stands; a slab keeps its raw price; otherwise, when the owner values by
condition (`users.value_by_condition`, on by default), the finish's price times the
condition's share of Near Mint (defaults LP 0.85, MP 0.75, HP 0.60, Damaged 0.40,
`users.condition_factors` to change them). Collection rows carry it as
`price_trend` and the unadjusted price as `market_price`; Home, net worth,
timeline and public share all read it. `users.default_price_paid` (on by default)
fills a copy added without a price paid with that day's copy value, so its gain
starts at zero; copies opened from a sealed unit are left at 0 for the unit's cost
allocation.

### Notifications

Background jobs report through `notify.emit({ type, ... })`, which returns at once
and never throws. Price sweeps, the auto-backup and catalog builds call it from
their failure paths (`price_sweep_failed`, `backup_failed`,
`catalog_build_failed`, sent only to channels of current admins), and the
scheduler's `price-sweeps` job emits `price_sweep_done` with the
`utils/priceSweeps` summary once a run finishes (a sweep that threw is reported
from that summary). That runs the price-move check: for each user with a price channel, every owned (and, if
enabled, wanted — on any of their `card_lists` of kind `wishlist`, which every
price sweep prices too) card's latest `price_history` point is compared with the price the user
was last told about (`notification_price_state`). Over either per-user bar
(`notification_prefs.price_pct` / `price_abs`, `min_price` floor) it joins one
digest message; a card is reported at most once per 20 h.

The same round looks for wanted cards down to their owner's price: a card they still
lack, on any list, whose price is no more than that item's `price_max` (converted at
the ECB rate). It is said once, and again only after the price has been back above
the limit or the limit was lowered below what was said (`notification_target_state`).
Price sweeps price every card with a `price_max`, not only wishlist ones.

What one person does to another goes through `notify.tell()`, called by
`utils/socialNotices.js`: trades and trade records between members, trades and requests
between friends, and a friend's post with a card on the reader's wishlist. It is awaited
inside the transaction that does the thing, so the message is queued with it or not at
all, and it never throws. One person can cause ten messages an hour per channel, and one
friend request a day. A muted friend causes none.

A channel picks its groups: `events_price`, `events_wishlist` (prices reached and friends'
posts), `events_friends` (friends and trades) and, for admins, `events_admin`.

`notification_log` is both the record and the queue: messages are inserted
`pending` and a single-flight worker POSTs them with backoff (30 s × 4ⁿ, five
attempts), honouring Discord's `retry_after` and `X-RateLimit-*` headers.
Pending rows survive a restart. Admin failures are deduped per job and source
for 6 h. Every destination passes `utils/notifyGuard.js`: http(s) only, no
redirects, and loopback/private ranges refused (checked on save and again in the
socket's own DNS lookup) unless `NOTIFY_ALLOW_PRIVATE=true`; link-local is
always refused.

### Storage & sorting engine

`utils/compartmentSort.js` decides where a card physically files:

- A **location** (binder/box/etc.) contains ordered **compartments** (binder pages / box rows).
- Filing is planned in memory (`FilingPlan`): the container is read once and sorted once with the comparator in `shared/cardSort.mjs` (the one the frontend draws with too), then every card is placed in one pass that honours capacity, the per-compartment `rule_config` filters, stacking and fixed slots. A re-sort is planned before its transaction and written in chunked UPDATEs, so 1,000 cards take about 0.2 s instead of half a minute holding the database. `recommendSlot()` answers the same question for one card.
- Binders (`Binder`, `Toploader Binder`) start in `custom` order (`defaultSortOrder`); other containers start sorted by name. A custom-order binder keeps pockets: a new card takes the first empty one, fixed slots included, and nothing renumbers its pages. Only an explicit move or re-sort changes a filed card's pocket. Stacking containers count pockets, not rows, and give each stack one position. A write that cannot place everything says so instead of overfilling a page: `unplaced` on an add, `unplaced_copies` on a quantity change, `rule_rejected` on a bulk move (a refused card stays where it was).
- **Slot encoding**: a card's `position` is `slot * 1000` (slot 1 → 1000, slot 2 → 2000). `Math.floor(position / 1000)` recovers the human slot number. The gaps leave room for manual reordering.
- Sort schemes are either `custom` (manual order, honored via stored `position`) or structured (name / set-number / price / type-color / language), optionally foil-aware (`foil_sorting`). Structured schemes also drive the visual set/category **dividers** in the binder view.
- The Storage view holds only what it shows: `GET /api/collection?location_id=none&fields=storage` (Unsorted) and `?location_id=<open container>&fields=storage`, slim rows; opening another container swaps its copies in, and one-card actions re-read just the compartments and entries they touched (`utils/storageQueries.js`). The card popup reads the full row by id.
- The deck builder's **Browse collection** asks for `GET /api/collection?game=<game>&fields=grid`, the Collection screen's slim rows, and groups them into one result per card (`components/deck/ownedCards.js`). `PICKER_FIELDS` there names every field it reads; `collectionpaging.test.js` fails if the slim rows stop carrying one.

---

## Data model (SQLite)

| Table | Purpose / key columns |
|-------|-----------------------|
| `users` | `id`, `username`, `password_hash` (PBKDF2, iterations embedded), `role`, `share_token`, `share_enabled`, `trades_enabled` (listed to other members and offered trades only when set), `tcg_api_key`, `psa_api_token`, `graded_price_api_key`, `pokeinvest_api_key`, `graded_price_provider` (where Fetch graded/sold price asks: NULL = PokemonPriceTracker, or `pokeinvest`; `shared/gradedPriceProviders.mjs`), `api_key` (SHA-256 of the read-only external credential, which is shown once); valuation settings `value_by_condition`, `condition_factors` (JSON shares of the Near Mint price, null = defaults) and `default_price_paid`, both on by default (see Prices) |
| `sessions` | `user_id`, `token` (`sha256:` + hash of the bearer token), `expires_at` — Bearer-token auth |
| `collection_members` / `session_collections` | Who else may manage an account's collection (`owner_id`, `member_id`, `role`), and which sessions are in somebody else's. There `req.user` is the owner and `req.actor` the person (`src/members/`) |
| `collection_event_actors` | Who made a change in the history, where that was not the owner (`actor_name` stays once the account is gone) |
| `card_cache` | Normalized card metadata keyed by provider `id`: `name` (searchable) and `printed_name` (as printed), `language`, `set_id`/`set_name`, `number`, `image_url`, `types`/`subtypes`/`supertype`, `rarity`, `cmc`, `color_identity`, `price_*` with `price_source`/`price_currency`, `tcgplayer_product_id`, `tcgplayer_url`/`cardmarket_url`, `game`, `last_updated`. Written only through `utils/cardCache.cacheNormalizedCards`, which upserts — `INSERT OR REPLACE` re-created the row and reset every column outside the provider's own list — and keeps a fuller row's data, product ids and TCGCSV prices on a re-cache (see Card data sources) |
| `collection` | One row per physical copy (`quantity` is 1; `splitStackedRows` splits any older stacked row at boot): `id` (entry_id), `user_id`, `card_id`→card_cache, `quantity`, `condition`, `printing` (CHECK list in `shared/copyAttributes.mjs` PRINTINGS; which of them a game has is its registry `printings` kind), `language`, flags `signed`/`altered`/`misprint`/`proxy`, `purchase_price`, `location_id`, `compartment_id`, `position`, `list_type` (always `collection`: a wanted card is an item on the user's default Wishlist, see `card_lists`; the `wishlist` rows older releases wrote are moved there at boot by `utils/wishlistMigration.js`, and readers still count only `collection` as owned, `utils/collectionMetrics.OWNED_SQL`), `is_trade`, `game`, `added_at`; acquisition provenance (`sealed_unit_id`, `acquired_via_transfer_item_id`, `acquired_via_historical_trade_item_id`, `acquired_via_external_item_id`, each SET NULL so deleting the history keeps the card); per-copy grading (`grader`, `grade`, `cert_number`) and per-copy value (`market_value`, `market_value_source`, `market_value_at`) |
| `tags` / `collection_tags` | A user's own labels (`name`, `color`, `shared` for the public share link's `?list=tag`) and which copies carry them. Keyed on the copy, so a trashed copy takes its tags with it and a restore brings them back. Set through the edit engine (`tags_add`/`tags_remove`), managed at `/api/tags` |
| `collection_events` | Each copy's history (`utils/collectionHistory.js`): `entry_id` (no foreign key: the history outlives the copy), `event` (`added`, `edited`, `moved`, `deleted`, `restored`, `sold`, `undone`...), `changes` JSON `{ field: [before, after] }`, `batch_id` (one action), `undone_at` |
| `trash_items` | Anything deleted that is not a copy (`utils/thingTrash.js`): one row per delete, `kind`, `item_id`, `name`, `card_count`, and `rows_json`, the deleted row with every row that hung on it, found through the schema's foreign keys. `utils/trash.js` puts it and `collection_trash` (copies) behind one `/api/collection/trash`. Purged after 30 days |
| `sent_changes` | Changes a client sent under a key of its own (`X-Bindarr-Change`, `middleware/sentOnce.js`): `user_id`, `change_key`, and the answer each got (`status`, `answer_json`; NULL while unfinished). The same key again gets that answer instead of a second effect; with `X-Bindarr-Take-Back` it is never made, or the client learns that it was. Purged after 90 days |
| `saved_views` | Named collection views: `name`, `config` (the screen's own JSON), `position`. `/api/views` |
| `card_lists` / `card_list_items` | Wishlists, buylists, "missing" lists (`kind`, optional `game`, `deck_id`); one item per wanted card (`quantity_wanted`, `any_printing`, `condition_min`, `language`, `notes`), owned/missing worked out against `collection` on read (`utils/listOwnership.js`). `is_default` marks each user's default Wishlist: the hearts, Collection › Wishlist and the public wishlist link all read it, and every request that still says `list_type: 'wishlist'` (older apps, files and trash) lands on it (`utils/defaultWishlist.js`) |
| `user_transfers` | A trade or gift proposed between two members: `proposer_id`, `recipient_id` (SET NULL when an account is deleted; `proposer_name`/`recipient_name` keep the names), `transfer_type` (`gift`/`trade`), `status` (`pending`, `accepted`, `rejected`, `cancelled`, `countered`), `response_to_transfer_id` (the offer a counter answers) |
| `user_transfer_items` | What moves in a transfer and to whom: `item_type` (`card`/`sealed`), `source_collection_id` / `source_sealed_unit_id` (SET NULL), `quantity`, `item_snapshot` (the copy as offered, which accept compares the live copy against), `purchase_cost` (the sender's, never shown to the other side) and `received_cost` |
| `historical_trades` | Backfilled completed trades between Bindarr users; remains pending until the other participant confirms, and can be declined. `creator_name`/`recipient_name` keep the names when an account is deleted |
| `historical_trade_items` | Card snapshots and per-participant collection mappings for a historical trade; confirmation applies only the selected per-item inventory changes and does not transfer purchase cost |
| `external_contacts` / `external_transactions` / `external_transaction_items` | Deals with people outside Bindarr, one account's own record: the contact (name only), each deal (`transaction_type` gift, trade or sale; `contact_name_snapshot`; a sale's `sale_total`) and what was `given` or `received` (a sold line's `sale_price` beside its `purchase_cost`). In the account backup, unlike the member-to-member tables, which belong to two accounts. A sold copy leaves through the trash, so its line loses `source_collection_id` until Undo or a restore brings the copy back; a line whose copy is back counts as taken back, and `utils/sales.js` leaves it out of the sale's takings and of the realized gain (`/api/stats` `summary.realized`, `/api/stats/networth` `realizedGain`) |
| `locations` | Physical containers: `user_id`, `name`, `type`, `sort_order`, `foil_sorting`, `rule_type`, `rule_config`, `game` |
| `compartments` | Pages/rows within a location: `location_id`, `idx`, `label`, `capacity`, `rule_config` |
| `compartment_assignments` | Maps sort categories to specific compartments (category→page filing) |
| `decks` | `user_id`, `name`, `description`, `checked_out`, `checked_out_at`, `created_at` |
| `deck_cards` | Deck contents: `deck_id`, `card_id`, `board` (`main` or `side`; key `(deck_id, card_id, board)`, so a card can be in both; an older table is rebuilt at boot with every row `main`), `quantity`, `is_commander` (main rows only). Which games keep a sideboard, and how big per format, is `deck.sideboard` in `shared/games.json` (`{ max, formats: { name: { max, companionOnly } } }`, `null` unchecked, `0` none), read by `sideboardRule`/`offersSideboard` in `shared/deckRules.mjs`. Every decklist is read by one section-aware reader, `shared/decklist.mjs` (`readDecklist`, also `writeDecklist` for exports), for deck creation, the deck builder's import, precons and the collection import |
| `card_name_list` / `card_name_lists` | Cards a source lists that nobody here has looked up: `game`, `language`, `ref` (the card id, or the name for Scryfall), `name`, `set_id`, `number`, `image_url`; and when each list was fetched. For the search box only (`db/searchIndex.js`); fetched again if dropped |
| `price_history` | Per-card price points over time, powering trend charts |
| `notification_channels` | Per-user destinations: `type`, `url`/`token` (secrets, never returned), ntfy `topic`, `enabled`, and what it is sent: `events_price`, `events_wishlist`, `events_friends`, `events_admin` |
| `notification_prefs` / `notification_price_state` | Per-user price-move thresholds; the last price each user was notified about, per card |
| `notification_target_state` | Which wanted cards a user was told are down to their price, and at what price |
| `notification_log` | Every delivery, and the outbound queue (`status`, `attempts`, `next_attempt_at`, `dedupe_key`) |
| `sets` | Set catalog (names/ordering) for dividers and set-scoped scan |
| `pokemontcgapi_cache` | Bounded persistent response cache: `request` (credential digest + path/query), `body`, `etag`, `fetched_at`; no API keys |
| `app_settings` | App-wide key/value settings (e.g. registration toggle) |
| `job_runs` | Background job clocks (`scheduler.js`): `name`, `last_run_at`, `last_status` (`ok`/`error`/`baseline`), `last_error` |
| `binder_artwork` | A user's uploaded binder picture: `user_id`, `mime`, `width`, `height`, `bytes`. The re-encoded file is `<db dir>/binder-art/<user_id>/<id>` |
| `binder_art_layers` | One per binder page: `compartment_id` (unique), `artwork_id`, placement in mm (`x_mm`, `y_mm`, `width_mm`, `rotation_deg`), `spread` (continues onto the next page), `mask` (JSON `[{side,row,col}]` of artwork pockets), `pocket_w_mm`/`pocket_h_mm`/`gap_mm`. Never joined to `collection` |
| `friend_profiles` | One per account that has had Friends on: `enabled`, `by_server` (on because every member's is, with no choice of their own yet: `friends/members.js`), `closed` (its owner wants no feed, so there is no tab), `follow_offered`, `name`, `picture`, its key pair (`public_key`, `secret_key`), what it shares (`games`, `share_trades`, `ask_over`, and `opens`: what friends may look at), `log_id`/`seq` (its run of change numbers) and `event_cursor` (how far its copies' history has been read) |
| `friend_pictures` | Profile pictures, each once under its hash; the `picture` columns hold that hash (`friends/pictures.js`) |
| `friend_links` / `friend_invites` | One row per friend from one account's side: `public_key`, `status`, `address`, how far each has read the other; `local_user_id` for a friend on this server. "Follow Jeremy" is a row with `status` `following`, which nothing is sent to. Open friend codes, as hashes |
| `friend_posts` / `friend_post_entries` | Posts, the account's own (`link_id` NULL) and received ones: `state`, `head` (what the feed shows) and `cards` as JSON. Which copies an own post is about, so a deleted or corrected copy is taken out of it or corrected there |
| `friend_inbox` / `friend_reactions` | The feed: one row per post and reader (`at`, `seen`, `hidden`, `wants`). One reaction per person per post (`news_for`: its author, until they have seen it) |
| `friend_trades` | One row per trade request from one account's side: `trade_id` (the same on both), `mine`, `state`, `give`/`want` as JSON, `note`, `answer`, `done`/`their_done` |
| `friend_mail` / `friend_reports` | Sealed posts held for two friends who can't reach each other; posts members reported |

**Entry identity**: a `collection.id` (`entry_id`) uniquely identifies one
physical copy. Features that track individual copies (checkout locator, storage
highlighting, history, tags) key on `entry_id`, never on `card_id + position`
(which can collide across compartments).

**Editing copies**: every field change goes through one engine,
`routes/collection/edit.js` `applyCopyChanges` (`POST /api/collection/edit`): any
set of fields on chosen copies, or on `count` of them (a split), checked per copy
(a finish its game lacks is skipped and counted), re-sorting the compartments it
touches, recorded as one history batch that `POST /api/collection/history/:batch/undo`
puts back wherever nothing has changed since. The older one-field bulk actions
(`/collection/bulk`) and the single edit (`PUT /collection/:id`) record history
the same way. The screens show a stack as one tile (`frontend/src/utils/stackTiles.js`),
but every edit names the copies it is for.
In `routes/collection/`, the single edit is `updateRequest.js` (reading and
checking the request) and `updateEntry.js` (provider lookups, then one
transaction); `bulk.js` lists the bulk actions, moving in `bulkMove.js` and
sealed links in `bulkSealed.js`.

**Changing a CHECK constraint**: SQLite cannot alter one, so `widenCheck` in
`db/migrations.js` rebuilds the table from its own CREATE statement with the list
widened (`rebuildTable`: foreign keys off outside the transaction, copy, drop,
rename the new table into place, put the indexes back, keep the AUTOINCREMENT
mark, roll back on any new foreign-key violation).

---

## Frontend

`App.jsx` holds auth state (`token`/`user` in `localStorage` under
`bindarr_*`), installs a `fetch` wrapper that injects the `Bearer` header on
`/api/*` calls and dispatches a logout event only on a `401` marked `session_expired` (`utils/sessionExpiry`), and tab-routes between
code-split view components. `/share/:token` renders the public view without auth.

### URL routing

Each tab has a path, and the deck, list and storage tabs carry what is open in
them: `/`, `/add`, `/cards`, `/sets/:game/:set[/:lang]`,
`/storage/:locationId`, `/decks/:id`, `/trades`, `/trades/offers/:id`, `/notes`,
`/sealed`, `/settings`, `/admin` (`utils/routes.js`, which also sends old
addresses on). The trash is `/cards/trash`.
The URL is the source of truth: `utils/router.js` is a small store over the
History API (no react-router), `useRouteSync` in `App.jsx` shows the tab the URL
names, and the components read their sub-view with `useTabParam`. A reload or a
link reopens the view; a link opened while signed out is kept in
`sessionStorage` through the login screen (and an SSO round trip) and opened
after sign-in, and a session lost to a 401 comes back to where it was. Hidden
tabs stay mounted and remember their last path, so returning to Decks lands on
the deck that was open. Switching storage containers replaces the entry rather
than stacking one per container.

Popups close on Back through `useBackGuard`, which pushes a guard entry.
`utils/navHistory.js` owns both kinds of entry and stamps each with its
position, so popstate knows the direction: Back closes the guards above where it
lands, Forward never closes anything and skips the entries of popups already
closed, and writes made while a silent step back is in flight wait for it. The
Android back button steps back while there is an entry to go to and exits the
app otherwise. The server's SPA fallback (`utils/staticCache.js`) serves
`index.html` for any non-`/api`, non-`/assets/` path, so nested routes reload.

**The menu** is `utils/navTabs.js`: which tabs the bar has, in the order of
`shared/tabs.json`, and which are in the account menu instead, because the member
turned them off (`ui_prefs.hidden_tabs`) or a phone's bar has no room.
`utils/navTabMeta.js` has their names and icons. Whether the names fit is measured
(`App.jsx`), not decided by a breakpoint.

**The app is in one game at a time** (`utils/currentGame.js`), or in All games (`''`).
A view reads it with `useCurrentGame`, or with `useOneGame` where All games is no answer,
and never has a picker of its own. A change from the menu (`utils/switchGame.js`) closes
what is open of the other game and remounts the views; a view that shows something of
another game calls `useAdoptGame`, which changes it in place and offers the way back.
The game is per browser tab (`sessionStorage`); the one used last is kept with the
account as `default_game` and starts the next visit. Cards of several games kept in one
place go through `utils/mixedGames.js`.

| Component | Role |
|-----------|------|
| `Login` | Auth screen (login/register) |
| `home/HomePage` | Home: what the cards are worth (`home/ValueChart`), what there is to do (`home/Todo`), the newest and dearest cards, sets being collected. Its other page, "Stats" (`/stats`, `home/HomeNumbers`), has what was paid and gained, and bars that open the cards behind them (`nav.showCards(filters)`) |
| `sets/SetsPage` | The Sets tab: `sets/SetsOverview`, and one set open at `/sets/:game/:set[/:lang]` (`sets/SetView`, its data and counting in `sets/useOneSet`) |
| `add/ScanPage` | "Scan with camera" (`/scan`). Keeps the session (`add/useScanSession`, its rules in `utils/scanSession.js`): the cards that went in, the questions still open and the box they go to |
| `CameraScanner` | The scanner on that page: camera (`scanner/useCameraStream`), in-browser corner detection + dewarp and POST `/api/scan-match` (`scanner/useScanPipeline`), what a match means (`scanner/scanDecision`), the picker (`scanner/WhichCard`) and the Camera panel. Stays mounted, camera on, when the game changes |
| `GameMenu` | The game the app is in, as the name at the top of every page, with the menu that switches it; `GamesDialog` picks which are shown |
| `GameChips` | One game out of those shown, on a page that needs one while the app is in All games |
| `MixedBar` | How many cards of a list or box are of other games, and the switch that shows them |
| `finder/Finder` | The search box in the header of every page, with its panel, keys and opened card |
| `FindPage` | Everything a search found (`/find`): filters, three views, `+`/`−` on every card |
| `AddMenu` | "+ Add" in the header: every way to add cards |
| `add/NumberRun` | "Enter card numbers" (`/numbers/pokemon/sv03.5`): the numbers typed against one set (`utils/numberRun.js`), sent one at a time (`add/useNumberRun.js`), and the list of what went in (`add/AddedList`, kept by `add/useAdding.js` here and on the scanner) |
| `add/SlabPage` | "Graded card" (`/slab`): what PSA says of a certificate number (`GET /api/collection/cert/:certNumber`) or a card found by hand, shown as the slab it is (`add/SlabCard`) before it goes in. `add/LabelScanner` reads the code on a label, where the browser can |
| `add/ImportPage` | "Import cards" (`/import`): a file or pasted text (`add/ImportStart`), what the server found in it and the lines that need an answer (`add/ImportCheck`, `add/ImportAsks`), a CSV's columns where nobody knows them (`add/ColumnMapper`) and what became of it (`add/ImportDone`). The answers and the counts are `utils/collectionImport.js` |
| `add/PreconPage` | "Precon deck" (`/precons/BloodRites_LCC`): MTGJSON's decks by name or set (`GET /api/precons`), one of them with what it is worth (`add/PreconDeck`, `/precons/deck`, `/precons/worth`), and what became of it (`add/PreconDone`) |
| `add/PacksPage` | "Add packs" (`/packs`): whole products of a game without boosters (`GET /api/packs`), ticked by kind, with where they go and what is in each (`add/PackCards`). On a phone that is a second step (`/packs/add`) |
| `SetPicker` | The field that finds a set by name or code, the ones collected first. On the Sets page and the one above |
| `AccountMenu` | The round button in the header: the tabs not on the bar, settings, the server for its admin, help |
| `HeaderMenu` | What those two and `GameMenu` are made of: a menu under its button, a sheet on a phone |
| `help/Help` | Help and the list of keys (`utils/useShortcuts.js` has the keys themselves) |
| `card/CardPanel` | One card, opened: beside the page on Cards, at the page's edge elsewhere, a sheet on a phone. Its copies by kind and place (`useCopies` reads and changes them, through `POST /api/collection/edit`), `CardPrices`, `CardPrintings`, `CardDetails`, and `CopyForm`, which changes one copy, some or all (`utils/copyForm.js`) |
| `transfers/TradesPage` | The Trades tab: what is open (`OpenTrades`, with `TradeBinder` and `People`), what is finished (`TransferHistory`), `SalesList`, one offer (`OfferPage`) and the form for a new trade or a counter (`TransferComposer`). The address says which (`TRADES_PARAM`); data and writes are in `useTransfers`, what an offer comes to in `utils/tradeView.js` |
| `cards/CardsPage` | The Cards tab: beside what it shows, everything it can show (`CardsSide`, a sheet on a phone): all copies, those not put away, for trade or favorite, a list, a tag, a saved view, the trash. A saved view whose `config` is `{ find }` is a search, and opens `/find`. The address says which (`/cards/lists/7`, `utils/routes.js` `CARDS_PARAM`) |
| `cards/CopyList` | Copies as pictures, a list or a table: filters, sorting, saved views (`utils/cardsView.js`), selecting and bulk actions |
| `cards/FilterList` | Every filter in one list to type in or look through, and the chips of what is on. `utils/cardFilters.js` says what there is, with counts, and what typed words mean; a new filter goes in `FILTERS` (`cardsView.js`) and in `listFilters` there |
| `cards/ListPage` | A list or the wishlist: which printing, condition, how many and up to what price, beside the price now; buying, copying, "Got it" |
| `finder/AddFinder` | The search box in a dialog, to put cards on a list |
| `LocationManager` | The Storage screen: puts together the parts below and the hooks in `components/storage/` |
| `storage/use*` | One concern each: `useStorageData` (reads and refreshes), `useContainerView` (page, row, layout), `useContainerRouting` (which container is open, locating a card), `useFiling`, `useCardMoves` (arrange, drag and drop, move, delete), `useCompartmentActions` (a page or row), `useContainerActions`, `useContainerSettings`, `useUnsortedQueue`, `useContainerContents` |
| `CompartmentView` | Renders one compartment (binder pocket grid or box coverflow); highlights cards by `entry_id`; greys checked-out cards |
| `BoxMap` | Every row of a box as a strip of card colors and rarities with divider tabs; seeks the row's coverflow (`seekTo`) and follows it (`onActiveSlotChange`) |
| `storage/PageMenu`, `storage/PageState` | The menu of a binder page or box row (actions listed by `utils/pageActions`), and its fill, rules and lock marks |
| `MenuButton` | The one menu button: keyboard, Esc, outside click; drawn in `<body>`. Used by the container's and each page's menu |
| `ContainerOverview` | "All cards": a container's cards in physical order, box rows split at dividers, binder pages with their pockets |
| `CreateContainerModal` | New-container wizard |
| `BinderArtworkEditor` | Binder artwork: upload, place over a page or spread, choose artwork pockets, print actual-size inserts (canvas pieces + `window.print()`) |
| `DeckBuilder` | The Decks tab: owns the decks, the open deck and every write. `deck/DeckOverview` (tiles), `deck/DeckPage` (finder, cards, "Deck check") and the deck dialogs; what a deck's status, groups and curve are is in `utils/deckView.js`, and the list's own numbers come from `backend/src/utils/deckSummary.js` |
| `deck/DeckOut` | Taking a deck out, putting it back, or seeing where it is: a list by place, with the page or row drawn on request |
| `SortFilterBuilder` | Drag-and-drop sort scheme + filter rule builders |
| `CatalogPanel` | Scan catalogs: what is built per game/language, coverage against the provider's own totals, build/stop with live progress |
| `friends/Friends` | The Feed tab (its key and address are still `friends`): `Feed`, `Post` and `Older`, `Welcome` and `FollowCard` (a feed without friends), `SetupFriends` (the wizard's step), `FriendPage` and `Shelf` (a friend's collection), `Trades` and `TradeDialog`, `ShareDialog`, `FriendList`, `AddFriendDialog` (codes and QR), `FriendSettings`; `utils/friendsStatus.js` keeps the tab's number |
| `Settings` | The Settings page: one file per section in `components/settings/`; `settings/sections.js` lists them in page order and feeds the section links (`/settings#backup`) |
| `AdminPanel`, `SharedCollection` | User admin, public view |

Client utils (`utils/`): `cardSort` (shared sort comparators + `sortCardsByOrder`),
`sortCategories` (divider categories and where they change, shared by every
storage view), `binderLayout` (page widths, pocket placement), `binderArtGeometry` (artwork placement, pocket crops, print packing), `boxStrip` +
`cardColors` (the box map's runs, gradient and tabs),
`resolveCardPrice`/`formatPrice` (pricing display), `cardPrinting`/`cardRarity`
(badge styling), `langHelper` (Japanese name handling), `cardOptions`
(condition/printing/language enums), `shuffle` (draw sim), `i18n`/`translate` (UI
language, React context rather than a library). Scanning adds
`cardDetector`/`detectWorker` (cornelius on a worker thread, or `nativeDetector`
in the app), `framePacer` (when the next camera frame is looked at), `detectResult`
(turning corner outputs into a detection), `sharpness` (is the frame worth
capturing) and `autoCapture` (the steady-hand cadence); the geometry
they share with the server lives in `shared/imgproc.mjs`, with the detector itself
in `shared/cardDetectPure.mjs`.

---

## Deck checkout / check-in

Reserving a deck's physical cards. **Checkout and check-in never move cards in
the DB** — a card's stored slot is both where you grab it and where it returns;
only `decks.checked_out` changes.

- `PUT /api/decks/:id/checkout` validates availability (owned minus copies locked by other checked-out decks) and sets the flag.
- `GET /api/decks/:id/locations` returns, per card, the specific stored copies to pull (`entry_id`, container, compartment display, slot from `position`) plus any `missing` count.
- `GET /api/collection` annotates each entry with `checked_out_qty` (`checkedOutAllocation` greedily allocates checked-out decks' requirements onto owned entries), so `CompartmentView` greys those copies with a "Taken out" badge.
- `deck/DeckOut` renders that payload as a list by place to tick off; nothing is written until it is confirmed (`{ partial: true }` when copies are missing), and `PUT /api/decks/:id/return` follows the same list back.

---

## Conventions & gotchas

- **Backend has no auto-reload** in production/local `node src/server.js`; restart it after backend changes so new routes/data load. Frontend uses Vite HMR.
- **SQLite runs in WAL mode** — checkpoint/stop before file-level backups so `-wal`/`-shm` are flushed. A clean stop (SIGTERM/SIGINT) closes the connection, which does the checkpoint. `synchronous` is `NORMAL` there, so commits do not wait for the disk: after a power cut the last few may be missing, but the file is never damaged. Where WAL is not in force (`db/connection.js` asks) SQLite's own `FULL` stays.
- **Background work goes in `server.js`'s scheduler job list**, not a new `setInterval`: an in-memory timer resets on every restart. A new price provider is one `utils/priceSweeps.js` entry plus its `SWEEP_COLUMN` key (`test/pricesweeplist.test.js` holds the two together). Its `updateCollectionPrices` runs through `runSweep` (due, mark, failure report), with `cardsToPriceSql` and `priceOneByOne` where they fit; `test/pricesweepsteps.test.js` pins each provider's requests, rows and logs.
- **Everything is game-scoped** (the values in `shared/games.json`); new card fields must be threaded through every provider's normalization, and a new game is a registry entry first.
- **`position = slot * 1000`** is the single source of truth for slot order; never assume packed array index equals slot.
- **Scanning needs a catalog**: the two ONNX models identify nothing on their own, and there is no second matcher to fall back to. `/api/scan-match` answers `503 notBuilt` with the fix in the message rather than an empty candidate list, which reads to the user as "your card could not be identified". A catalog is per (game, language) and only as complete as the provider's data for that language.
- **Frontend lint is strict**: CI runs `eslint --max-warnings 0`, so unused vars/imports and empty blocks fail the Docker build.

---

## Build, run, test

Setup and Docker deployment: see [docs/install.md](docs/install.md). Quick reference:

- Runtime: Node 24 in the image (`node:24-slim`, Debian/glibc), in every workflow and in `.nvmrc`; Node 22.12+ works locally (the `engines` field of each package.json). Bump the Dockerfile, the workflows, `.nvmrc` and these docs together.
- Backend: `cd backend && npm run dev` (nodemon) or `npm start`; port `3001`.
- Frontend: `cd frontend && npm run dev` (Vite, port `5173`, proxies `/api` → `3001`).
- Tests: `npm test` from the root runs every suite — the unit suites in `backend/test/`, the e2e suites under `backend/test/e2e/`, the frontend utility tests, the locale check and the TCGCSV mirror test — each whether or not an earlier one failed, then prints one summary (`scripts/test-all.mjs`). `cd backend && npm test` runs both backend runners the same way; `npm run test:unit` / `npm run test:e2e` run one. No framework — each file is a plain `node` script. A unit test that cannot run here (the scan tests, without the models) exits 77 and is reported as SKIP; `scan-tests.yml` runs those weekly with the models. Every e2e server is started by `backend/test/e2e/harness.js` on a free port, so two runs can overlap, and runs offline: `offline.js` answers the provider clients and `netguard.js` refuses any other connection off the machine, which fails the e2e run.
- Lint (matches CI): `cd frontend && npm run lint`.
