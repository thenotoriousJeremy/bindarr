import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useSyncExternalStore, Suspense } from 'react';
import Login from './components/Login';
import Logo from './components/Logo';
import Ask from './components/Ask';
import Toast from './components/Toast';
import AccountMenu from './components/AccountMenu';
import AddMenu from './components/AddMenu';
import OfflineBar from './components/OfflineBar';
import SharedBar from './components/SharedBar';
import GameMenu from './components/GameMenu';
import Finder from './components/finder/Finder';
import { showToast as pushToast, dismissToast, getToast, subscribeToast } from './utils/toast';
import { App as CapacitorApp } from '@capacitor/app';
import { getTabParam, navigate, useRouteSync, goToSection, goToTab, initialTab, leaveFor, setTabParam, useTabParam } from './utils/router';
import { parseFindParam, routePath, setParam } from './utils/routes';
import { followAccount, forgetCurrentGame, useCurrentGame, useGameSwitches, useLastGame } from './utils/currentGame';
import { forgetRecent } from './utils/finder';
import { useT } from './utils/i18n';
import { useStableCallback, useStableHandlers } from './utils/useStableCallback';
import { clearApiCache } from './utils/useApi';
import { fetchJson, isAbortError } from './utils/request';
import { isNative, isDemo, isDeviceMode, setDeviceMode, getServerUrl } from './apiBase';
import { addOwnedGames, hasBoosters } from './utils/games';
import { applyUiPrefs, saveUiPrefs, storedPrefs } from './utils/uiPrefs';
import { getCurrency } from './utils/formatPrice';
import { setOpeningUnit } from './utils/openingUnit';
import { offersTradeShortcuts } from './utils/tradeAccess';
import { parseOidcReturn, takeVerifier } from './utils/nativeOidc';
import { isSuperseded, keepSession, sessionToken, watchSession } from './utils/session';
import { isOwnersPage } from './utils/sharedCollection';
import { useSharedCollection } from './utils/useSharedCollection';
import { loadStoredUser, saveStoredUser } from './utils/storedUser';
import { readOidcCode } from './utils/webOidc';
import { clearOfflineData, isOffline, isWriteMethod, noteApiResponse, noteApiUnreachable, offlineWriteResponse, setWriteBlockedText, subscribeOffline } from './utils/offline';
import { lazyWithReload } from './utils/lazyWithReload';
import { isDataWrite, noteWrite, takeUnseenWrites } from './utils/unseenWrites';
import { startWaiting, waiting } from './utils/waiting';
import { hiddenTabs, splitTabs, tabOf } from './utils/navTabs';
import { NAV_TAB_META } from './utils/navTabMeta';
import { usePhone, useWidePhone } from './utils/useMediaQuery';
import { useShortcuts } from './utils/useShortcuts';
import { wishlist } from './utils/wishlist';
import { useFriendsWatch } from './utils/useFriendsStatus';
import { startTab, useStartPage } from './utils/useStartPage';
import { oidcErrorKey } from './utils/oidcErrors';

// View components are code-split so heavy deps (recharts in the chart views)
// load on demand instead of in the initial bundle. A view whose chunk an upgrade
// removed reloads the page once rather than crashing (see utils/chunkReload).
const HomePage = lazyWithReload(() => import('./components/home/HomePage'));
const CardsPage = lazyWithReload(() => import('./components/cards/CardsPage'));
const LocationManager = lazyWithReload(() => import('./components/LocationManager'));
const Settings = lazyWithReload(() => import('./components/Settings'));
const AdminPanel = lazyWithReload(() => import('./components/AdminPanel'));
const SetupWizard = lazyWithReload(() => import('./components/SetupWizard'));
const SharedCollection = lazyWithReload(() => import('./components/SharedCollection'));
const SharedContainer = lazyWithReload(() => import('./components/SharedContainer'));
const DeckBuilder = lazyWithReload(() => import('./components/DeckBuilder'));
const Notes = lazyWithReload(() => import('./components/Notes'));
const SealedPage = lazyWithReload(() => import('./components/sealed/SealedPage'));
const SetsPage = lazyWithReload(() => import('./components/sets/SetsPage'));
const FindPage = lazyWithReload(() => import('./components/FindPage'));
const ScanPage = lazyWithReload(() => import('./components/add/ScanPage'));
const NumberRun = lazyWithReload(() => import('./components/add/NumberRun'));
const SlabPage = lazyWithReload(() => import('./components/add/SlabPage'));
const ImportPage = lazyWithReload(() => import('./components/add/ImportPage'));
const PreconPage = lazyWithReload(() => import('./components/add/PreconPage'));
const PacksPage = lazyWithReload(() => import('./components/add/PacksPage'));
const TradesPage = lazyWithReload(() => import('./components/transfers/TradesPage'));
const Help = lazyWithReload(() => import('./components/help/Help'));
const NewCustomCard = lazyWithReload(() => import('./components/NewCustomCard'));
const Friends = lazyWithReload(() => import('./components/friends/Friends'));

// The tabs that stay as they are when the game changes: they are about no one game, or see
// to it themselves (what was scanned so far; the trade being put together). The others
// start afresh.
const ANY_GAME_TABS = new Set(['scan', 'import', 'trades', 'friends', 'notes', 'settings', 'admin']);

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error", error, errorInfo);
  }
  // Tabs stay mounted while hidden, so a crash would otherwise persist until a
  // manual reload. Clearing it when its tab is left gives the view a fresh try
  // the next time it is opened.
  componentDidUpdate(prevProps) {
    if (prevProps.active && !this.props.active && this.state.hasError) {
      this.setState({ hasError: false, error: null });
    }
  }
  render() {
    if (this.state.hasError) {
      // Class component, so no hook: App hands t down as a prop.
      const t = this.props.t;
      // Theme tokens: the old pink-on-dark error text was unreadable in the light theme.
      return (
        <div style={{ padding: '2rem', color: 'var(--text-strong)', background: 'var(--surface-1)', border: '1px solid var(--accent-red)', borderRadius: '8px', margin: '2rem' }}>
          <h2 style={{ fontSize: '1.2rem', marginBottom: '1rem', color: 'var(--accent-red)' }}>{t('error.crashed')}</h2>
          <pre style={{ whiteSpace: 'pre-wrap', color: 'var(--text-strong)', background: 'var(--surface-2)', padding: '1rem', borderRadius: '4px', fontSize: '0.85rem' }}>{this.state.error && this.state.error.toString()}</pre>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.75rem', marginTop: '1rem', color: 'var(--text-secondary)' }}>{this.state.error && this.state.error.stack}</pre>
          <button className="btn btn-primary" style={{ marginTop: '1.5rem' }} onClick={() => window.location.reload()}>{t('error.reload')}</button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Fallback shown while a lazily-loaded view chunk is fetched.
function ChunkFallback() {
  const { t } = useT();
  return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '4rem', color: 'var(--text-secondary)' }}>
      <div className="spinner" aria-label={t('common.loading')} />
    </div>
  );
}

// Global fetch interceptor to append authorization headers and handle 401s
const originalFetch = window.fetch;
window.fetch = function (input, options = {}) {
  // `input` may be a string, a URL, or a Request object — normalize before using string methods.
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  const isPublicOrAuthRoute = url.includes('/api/shared/') || url.includes('/api/auth/login') || url.includes('/api/auth/register') || url.includes('/api/auth/bootstrap') || url.includes('/api/auth/oidc/exchange');

  // Device mode answers /api on the phone itself, so being offline changes
  // nothing there: no banner, no refused writes.
  const isApi = url.startsWith('/api/') && !isDeviceMode();
  const method = options.method || (input && input.method);
  const write = isApi && isWriteMethod(method);
  const token = sessionToken();
  const finalOptions = { ...options };
  if (token && url.startsWith('/api/') && !isPublicOrAuthRoute) {
    finalOptions.headers = {
      ...finalOptions.headers,
      'Authorization': `Bearer ${token}`
    };
  }
  const answered = (response) => {
    if (isApi) noteApiResponse(response);
    // An accepted write the other tabs may not hear about (utils/unseenWrites).
    if (isDataWrite(method, url, response.ok)) noteWrite();
    if (!isPublicOrAuthRoute) watchSession(response);
    return response;
  };
  const failed = (err) => {
    // A request the page cancelled itself (a newer one replaced it, its view
    // closed) says nothing about the server: marking it unreachable flashed the
    // offline banner and refused writes until the next answer came in.
    if (!isApi || isAbortError(err)) throw err;
    noteApiUnreachable();
    // A read this page has had before is better than nothing (utils/waiting.js).
    const known = write ? null : waiting.recalled('GET', url);
    if (known) return known;
    if (!write) throw err;
    window.dispatchEvent(new Event('bindarr_offline_write'));
    return offlineWriteResponse();
  };
  const go = () => {
    // Without a connection the rest is refused before it is sent (utils/offline.js), with
    // a message the view can show rather than a network error it can only guess at.
    if (write && isOffline()) {
      window.dispatchEvent(new Event('bindarr_offline_write'));
      return offlineWriteResponse();
    }
    return originalFetch(input, finalOptions).then(answered, failed);
  };
  if (!isApi || !token || isPublicOrAuthRoute || typeof input !== 'string') return write ? Promise.resolve(go()) : go();
  // Changes that can wait for the connection do (utils/waiting.js).
  if (!write) {
    const known = waiting.early(method, url);
    return known ? Promise.resolve(known) : go();
  }
  return waiting.handle(method, url, finalOptions).then(kept => {
    if (!kept) return go();
    if (isDataWrite(method, url, kept.ok)) noteWrite();
    return kept;
  });
};

startWaiting({
  server: getServerUrl,
  noServer: isDeviceMode,
  offline: isOffline,
  unreachable: noteApiUnreachable,
  send: (url, options = {}) => originalFetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: `Bearer ${sessionToken()}` },
    // On a 401 the changes stay for when they log in again, which they have to be asked to.
  }).then(response => { noteApiResponse(response); watchSession(response); return response; }),
});

// bindarr://oidc links already acted on. Module-level, not state: getLaunchUrl
// keeps returning the link that cold-started the app for its whole lifetime, and
// the effect that reads it re-runs. Without this, signing out and starting a new
// SSO login would replay that old, spent code -- and burn the NEW login's verifier
// on it.
const handledOidcReturns = new Set();

function App() {
  const { t } = useT();
  const [token, setToken] = useState(sessionToken);
  // Through utils/storedUser, which also strips the API keys older builds kept in
  // this copy.
  const [user, setUser] = useState(() => loadStoredUser());

  // Follows the URL (utils/router.js); a reload lands back on the same tab.
  const [activeTab, setActiveTab] = useState(() => (token && user ? startTab(user) : initialTab()));
  // First-run setup (components/SetupWizard.jsx): null while closed, otherwise the
  // step it opens at. App holds the one instance, whether it opened itself at login
  // or Admin's "Run Setup Wizard" asked for it (runSetup below).
  const [setupStep, setSetupStep] = useState(null);
  const [selectedLocationId, setSelectedLocationId] = useState(null);
  const [focusEntryId, setFocusEntryId] = useState(null);
  // Which page of Help is open (components/help/Help.jsx), or null.
  const [help, setHelp] = useState(null);
  const [transferLaunch, setTransferLaunch] = useState(null);
  const [transferHistoryFocus, setTransferHistoryFocus] = useState(null);
  // utils/toast.js holds it, so the login screen and the app draw the same one.
  const toast = useSyncExternalStore(subscribeToast, getToast, getToast);
  const [statsTrigger, setStatsTrigger] = useState(0);
  // Filters the Cards tab should show its cards by, until it has taken them.
  const [askedCards, setAskedCards] = useState(null);
  const cardsAsked = useCallback(() => setAskedCards(null), []);
  const [offline, setOffline] = useState(isOffline);

  // Every tab opened this session stays mounted (hidden when inactive), so its
  // filters, search, open deck/container and inner scroll boxes are still there
  // when you come back. Mounted lazily: a tab costs nothing until first opened.
  // Adjusted during render rather than in an effect so the new tab mounts in
  // the same commit that activates it.
  const [mountedTabs, setMountedTabs] = useState([activeTab]);
  // The game (GameMenu.jsx, utils/currentGame.js): when it changes, the hidden tabs that
  // showed another one go. The one on screen starts afresh too if the change came from
  // the menu (its key, below), and stays if it is what brought the change.
  const game = useCurrentGame();
  const gameSwitches = useGameSwitches();
  const [mountedGame, setMountedGame] = useState(game);
  if (mountedGame !== game || !mountedTabs.includes(activeTab)) {
    const stay = mountedTabs.filter(tab => tab !== activeTab && (mountedGame === game || ANY_GAME_TABS.has(tab)));
    setMountedTabs([...stay, activeTab]);
    setMountedGame(game);
  }
  const transferActionSequenceRef = useRef(0);
  // Bumped when the account's games or currency replace this browser's: views
  // read those once, as they mount, so the panes are remounted with them.
  const [prefsVersion, setPrefsVersion] = useState(0);

  // The page itself (window) is the scroller, shared by every tab, so each
  // tab's offset is read as you leave it (showTab, before the DOM changes — a
  // scroll listener would race the page shrinking) and put back when it
  // returns (the restoring layout effect sits below the tab-bar fit check).
  const scrollByTabRef = useRef({});
  const shownTabRef = useRef(activeTab);
  const showTab = (tab) => {
    scrollByTabRef.current[shownTabRef.current] = window.scrollY;
    // A write no view announced with onUpdate (utils/unseenWrites): announce it
    // now, so the tab about to be shown refetches instead of showing what it
    // loaded before the change.
    if (takeUnseenWrites()) setStatsTrigger(prev => prev + 1);
    setActiveTab(tab);
  };

  // A focus request is consumed by the storage tab; clear it once you leave so
  // the same card can be located again, and so a stale target doesn't keep
  // suppressing storage's own default selection.
  useEffect(() => {
    if (activeTab !== 'storage') setFocusEntryId(null);
  }, [activeTab]);

  // A new session starts with only the landing tab mounted, so nothing from the
  // previous account's views lingers. Used by both logout paths; it touches only
  // state setters and a ref, so the 401 listener can call it without re-binding.
  const resetTabs = () => {
    clearApiCache();
    setActiveTab('dashboard');
    setMountedTabs(['dashboard']);
    setHelp(null);
    setTransferLaunch(null);
    setTransferHistoryFocus(null);
    wishlist.reset();
    forgetCurrentGame();
    forgetRecent();
    setOpeningUnit(null);
    scrollByTabRef.current = {};
    setSetupStep(null);
  };

  // Navigate tabs through here: it pushes the tab's URL, so Back and Forward walk
  // tab history, and useRouteSync below then shows the tab.
  // Stable identity (as are showToast and triggerRefresh): the tabs are
  // memoized, and a toast appearing re-renders App, which must not re-render
  // a 20,000-card grid through a handler prop that merely looks new.
  const goTab = useStableCallback((tab) => {
    if (tab !== activeTab) goToTab(tab);
  });
  const openSet = useCallback(({ setId, game, lang }) => navigate(routePath('sets', setParam({ game, set: setId, lang }))), []);
  const openTradeComposer = useStableCallback(card => {
    if (!card?.entry_id) return;
    setTransferLaunch({
      entryId: card.entry_id,
      requestId: ++transferActionSequenceRef.current
    });
    goTab('trades');
  });
  const openSealedTradeComposer = useStableCallback(unit => {
    if (!unit?.id) return;
    setTransferLaunch({
      type: 'sealed',
      unitId: unit.id,
      requestId: ++transferActionSequenceRef.current
    });
    goTab('trades');
  });

  // "Sell one" of a sealed product is a sale recorded under Trades, a phone on its own too.
  const sellSealed = useStableCallback(unit => {
    if (!unit?.id) return;
    setTransferLaunch({ type: 'sealed', unitId: unit.id, sale: true, requestId: ++transferActionSequenceRef.current });
    goTab('trades');
  });

  const openTradeHistory = useStableCallback(focus => {
    if (!focus?.type || focus.id == null) return;
    setTransferHistoryFocus({
      ...focus,
      requestId: ++transferActionSequenceRef.current
    });
    goTab('trades');
  });

  // The header's "+ Add" (AddMenu.jsx) and the search box's camera.
  const finderRef = useRef(null);
  const [newCard, setNewCard] = useState(null); // the custom card being made: { name }
  const addBy = useStableCallback(way => {
    if (way === 'find') { finderRef.current?.focus(); return; }
    if (['sealed', 'scan', 'slab', 'import', 'packs'].includes(way)) { goTab(way); return; }
    if (way === 'rapid') {
      // From a set's page, a run of that set's numbers.
      const set = activeTab === 'sets' && getTabParam('sets');
      if (set) setTabParam('numbers', set);
      goTab('numbers');
      return;
    }
    if (way === 'precon') goTab('precons');
    if (way === 'custom') setNewCard({ name: '' });
  });
  const scanNav = useStableHandlers({
    leave: () => leaveFor('collection'),
    done: () => navigate(routePath('collection')),
  });

  // Detect public share route on load
  const [shareToken] = useState(() => {
    const path = window.location.pathname;
    const match = path.match(/^\/share\/([a-zA-Z0-9_-]+)$/);
    return match ? match[1] : null;
  });

  // The menu: a phone's bar has fewer tabs (utils/navTabs.js), and the account menu the
  // rest. And the keys that do the same (utils/useShortcuts.js).
  // Whether this server has Friends, and the number on its tab (utils/friendsStatus.js).
  const { shared, go: goToCollection } = useSharedCollection(user);
  const friends = useFriendsWatch(!shareToken && token && user && !shared ? user.username : null, activeTab === 'friends');
  const showsTab = (tab) => friends.shows(tab) && !isOwnersPage(tab, user) && (tab !== 'sealed' || hasBoosters(game));
  const { bar, rest } = splitTabs(user, { phone: usePhone(), wide: useWidePhone(), shows: showsTab, friends: friends.on && !shared });
  useStartPage(!shareToken && !!token && !!user && !shared, friends.on && !hiddenTabs(user).includes('friends'));
  const tabsShown = bar.join();
  const addMenuRef = useRef(null);
  useShortcuts({
    on: !!(token && user),
    onAdd: () => addMenuRef.current?.open(),
    onTab: (n) => { if (bar[n]) goTab(bar[n]); },
    onList: () => setHelp('keys'),
  });

  // Where the search box and its results page lead (components/finder/).
  const cardNav = useStableHandlers({
    goTab,
    openSet,
    // All my cards: as they were left, or by these filters.
    showCards: (filters) => { if (filters) setAskedCards({ ...filters }); navigate(routePath('collection')); },
    openPlace: (id) => { setSelectedLocationId(id); goTab('storage'); },
    openDeck: (id) => { setTabParam('deckbuilder', id); goTab('deckbuilder'); },
    // A copy, in the box it is in.
    showCopy: (card) => { setSelectedLocationId(card.location_id || 'unsorted'); setFocusEntryId(card.entry_id || card.id); goTab('storage'); },
    scan: () => addBy('scan'),
    packs: () => addBy('packs'),
    importList: () => addBy('import'),
    createCard: (name) => setNewCard({ name }),
    find: () => addBy('find'),
  });
  // The line whose results are on screen: the box shows it.
  const resultsLine = parseFindParam(useTabParam('find')).q;

  const clearTransferLaunch = useStableCallback(requestId => {
    setTransferLaunch(current => current?.requestId === requestId ? null : current);
  });

  const clearTradeHistoryFocus = useStableCallback(requestId => {
    setTransferHistoryFocus(current => current?.requestId === requestId ? null : current);
  });

  const [sharedContainerId] = useState(() => {
    const id = new URLSearchParams(window.location.search).get('container');
    return /^\d+$/.test(id || '') ? id : null;
  });

  useRouteSync({ enabled: !shareToken, signedIn: !!(token && user), activeTab, showTab, onAdd: () => addMenuRef.current?.open(), onLost: () => showToast(t('gone.lost')) });

  // showToast(message) for a note; showToast(message, { onAction, actionLabel })
  // adds a button (Undo by default) and keeps the toast up long enough to use it;
  // { error: true } is for what did not work, and stays until it is closed.
  // Stable identity: the tabs are memoized and receive it as a prop.
  const showToast = useCallback((message, options) => pushToast(message, options), []);

  // Games, the game used last and currency follow the account (utils/uiPrefs). Called
  // with every user a sign-in or GET /me hands over, before it is shown.
  const applyAccountPrefs = useStableCallback(account => {
    const { gamesChanged, currencyChanged, push } = applyUiPrefs(account, isDemo() ? 'demo' : isDeviceMode() ? 'device' : getServerUrl());
    followAccount();
    if (currencyChanged) window.dispatchEvent(new CustomEvent('bindarr_currency_change', { detail: getCurrency() }));
    if (gamesChanged || currencyChanged) setPrefsVersion(v => v + 1);
    if (push) keepOnAccount(account, push);
  });
  const keepOnAccount = useStableCallback((account, prefs) => {
    saveUiPrefs(account, prefs)
      .then(ui_prefs => {
        if (!ui_prefs || isSuperseded()) return;
        setUser(prev => {
          if (!prev || prev.id !== account.id) return prev;
          const next = { ...prev, ui_prefs };
          saveStoredUser(next);
          return next;
        });
      })
      // They stay in this browser and are offered again at the next start.
      .catch(err => console.error('Failed to save preferences to the account:', err));
  });

  // The next visit, on any device, starts in the game used last: once the changing is
  // over, and not while the server cannot be reached.
  const last = useLastGame();
  const unreachable = offline && !isDeviceMode();
  useEffect(() => {
    const { default_game } = storedPrefs(['default_game']);
    if (!user || unreachable || !default_game || default_game === user.ui_prefs?.default_game) return undefined;
    const timer = setTimeout(() => keepOnAccount(user, { default_game }), 1500);
    return () => clearTimeout(timer);
  }, [last, user, unreachable, keepOnAccount]);

  // Web SSO return. The callback sends the browser back with ?oidc_code=..., a
  // one-time code that redeems only together with the HttpOnly cookie set when
  // THIS browser started the login (utils/webOidc) -- never the session itself,
  // which the old ?oidc_token= / ?token= sign-in took from any link. Off the URL
  // before it is used, so a reload or the history cannot present it again; and,
  // as with the native hand-off below, the answer is not dropped on a re-run (the
  // code is spent by then, and a second pass finds nothing left to read).
  useEffect(() => {
    if (isNative) return;
    const ret = readOidcCode(window.location.href);
    if (!ret) return;
    window.history.replaceState(window.history.state, document.title, ret.cleanUrl);
    fetch('/api/auth/oidc/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: ret.code })
    })
      .then(res => res.json().then(data => (res.ok ? data : Promise.reject(new Error(data.error || 'exchange failed')))))
      .then(data => {
        if (!data.token || !data.user) return;
        // Same completion as handleLoginSuccess, as in the native hand-off.
        setToken(data.token);
        setUser(data.user);
        keepSession(data.token);
        saveStoredUser(data.user);
        applyAccountPrefs(data.user);
        showToast(t('toast.welcomeBack', { name: data.user.username }));
        setActiveTab('dashboard');
      })
      .catch(err => {
        console.error('OIDC exchange failed:', err);
        showToast(t('login.errOidcFailed'), { error: true });
      });
  }, [t, showToast, applyAccountPrefs]);

  // Native SSO return (issue #94). The login ran in the system browser; the
  // server sends it back as bindarr://oidc?code=... (or ?oidc_error=...), either
  // to the running app (appUrlOpen) or as the link that cold-started it
  // (getLaunchUrl). The code is useless without the verifier Login.jsx stored, and
  // with no verifier pending this app never started a login -- so the link is
  // ignored rather than signing the user into whatever account it names.
  useEffect(() => {
    if (!isNative) return;
    let cancelled = false;
    let listener = null;

    const handleUrl = (url) => {
      const ret = parseOidcReturn(url);
      // The launch URL and appUrlOpen can both report the same link.
      if (!ret || handledOidcReturns.has(url)) return;
      handledOidcReturns.add(url);
      const verifier = takeVerifier();
      if (!verifier) return;

      if (ret.error) {
        // A code (routes/auth.js oidcReturn), never text a link could plant.
        showToast(t(oidcErrorKey(ret.error)));
        return;
      }
      fetch('/api/auth/oidc/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: ret.code, verifier })
      })
        .then(res => res.json().then(data => (res.ok ? data : Promise.reject(new Error(data.error || 'exchange failed')))))
        .then(data => {
          // Deliberately not gated on `cancelled`: the code and verifier are both
          // spent by now, and on a cold start the locale finishing its load (a new
          // `t`) re-runs this effect mid-request -- dropping the answer then would
          // sign nobody in and leave nothing to retry with.
          if (!data.token || !data.user) return;
          // Same completion as handleLoginSuccess, inlined so this listener does
          // not have to be re-registered on every render.
          setToken(data.token);
          setUser(data.user);
          keepSession(data.token);
          saveStoredUser(data.user);
          applyAccountPrefs(data.user);
          showToast(t('toast.welcomeBack', { name: data.user.username }));
          setActiveTab('dashboard');
        })
        .catch(err => {
          console.error('OIDC native exchange failed:', err);
          showToast(t('login.errOidcFailed'), { error: true });
        });
    };

    CapacitorApp.addListener('appUrlOpen', (event) => handleUrl(event.url))
      .then(handle => { if (cancelled) handle.remove(); else listener = handle; })
      .catch(err => console.error('appUrlOpen listener failed:', err));
    CapacitorApp.getLaunchUrl()
      .then(launch => { if (!cancelled && launch && launch.url) handleUrl(launch.url); })
      .catch(() => { /* no launch URL */ });

    return () => {
      cancelled = true;
      if (listener) listener.remove();
    };
  }, [t, showToast, applyAccountPrefs]);

  // Upgrade profiles cached before login responses included the user ID.
  useEffect(() => {
    if (!token || !user || user.id != null) return;
    let active = true;
    fetch('/api/auth/me')
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to refresh user profile');
        if (!data.user || data.user.id == null) throw new Error('Authenticated profile did not include a user ID');
        return data.user;
      })
      .then(profile => {
        if (!active || isSuperseded()) return;
        setUser(profile);
        saveStoredUser(profile);
        applyAccountPrefs(profile);
      })
      .catch(error => {
        if (active) console.error('Failed to refresh user profile:', error);
      });
    return () => { active = false; };
  }, [token, user, applyAccountPrefs]);

  // Fit the tabs by measuring, not by breakpoint. How much room they need depends on
  // Android's system font scale (the WebView honours it), the language and how many there
  // are — no media query can see any of that. Each pass starts with every label, so
  // widening the window brings them back; when they do not fit, .nav-compact leaves only
  // the open tab's (menu.css). Layout effect + classList (no state): measured and settled
  // before paint, so there is no flash and no re-render.
  const navRef = useRef(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const fits = () => nav.scrollWidth <= nav.clientWidth + 1
      && [...nav.querySelectorAll('.nav-tab')].every(tab => tab.scrollWidth <= tab.clientWidth + 1);
    const check = () => {
      nav.classList.remove('nav-compact');
      if (!fits()) nav.classList.add('nav-compact');
    };
    check();
    window.addEventListener('resize', check);
    // Web fonts change label widths after first paint.
    document.fonts?.ready.then(check).catch(() => {});
    document.fonts?.addEventListener?.('loadingdone', check); // another look's
    return () => { window.removeEventListener('resize', check); document.fonts?.removeEventListener?.('loadingdone', check); };
  }, [token, user, activeTab, tabsShown, t]);

  // The header stays in sight, so anything else that sticks to the top, or is
  // scrolled into view, stops below it: its height, for index.css.
  const headerRef = useRef(null);
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return undefined;
    const { style } = document.documentElement;
    const observer = new ResizeObserver(() => style.setProperty('--header-h', `${header.offsetHeight}px`));
    observer.observe(header);
    return () => { observer.disconnect(); style.removeProperty('--header-h'); };
  }, [token, user]);

  // Put the shown tab's page offset back (see showTab). Before paint, so there
  // is no flash of the old offset, and declared after the fit check above on
  // purpose: that check resizes the header, and scroll anchoring would shift a
  // restore made before it by a few pixels. Storage's focus-a-card scroll runs
  // later (passive effect) and wins.
  useLayoutEffect(() => {
    shownTabRef.current = activeTab;
    window.scrollTo(0, scrollByTabRef.current[activeTab] || 0);
  }, [activeTab]);

  // Another game's pages start at the top.
  const shownGameRef = useRef({ game, gameSwitches });
  useLayoutEffect(() => {
    const before = shownGameRef.current;
    shownGameRef.current = { game, gameSwitches };
    if (before.game === game && before.gameSwitches === gameSwitches) return;
    for (const tab of Object.keys(scrollByTabRef.current)) if (!ANY_GAME_TABS.has(tab)) delete scrollByTabRef.current[tab];
    if (before.gameSwitches !== gameSwitches && !ANY_GAME_TABS.has(shownTabRef.current)) window.scrollTo(0, 0);
  }, [game, gameSwitches]);

  // Offer first-run setup to an admin until it is finished or skipped. The flag,
  // and the step the wizard was on, live on the server, so closing it halfway
  // resumes it on that step at the next login on any device; everything it
  // configures is also reachable from Settings and Admin. Not in device mode: the
  // wizard sets up a server's scan models and catalogs, and nothing it offers
  // applies to a phone on its own.
  //
  // Asked once per sign-in: keyed on the account, not the user object. Saving a
  // key (in the wizard or Settings) hands App a new user object, and re-asking on
  // that opened a second wizard over Admin's, or reopened one just closed.
  const setupAccount = user && user.role === 'admin' ? user.username : null;
  useEffect(() => {
    if (!setupAccount || isDeviceMode()) return;
    let cancelled = false;
    import('./components/SetupWizard')
      .then(m => m.setupResumeStep())
      .then(at => { if (at !== null && !cancelled) setSetupStep(open => open ?? at); })
      .catch(() => { /* never block the app on the wizard's own probe */ });
    return () => { cancelled = true; };
  }, [setupAccount]);

  // Admin's "Run Setup Wizard": this same instance, so there is never a second one.
  // An unfinished setup carries on where it was closed; a finished one starts over.
  const runSetup = useStableCallback(() => {
    import('./components/SetupWizard')
      .then(m => m.setupResumeStep())
      .catch(() => null)
      .then(at => setSetupStep(open => open ?? at ?? 0));
  });

  // Offline banner, and the message a refused write carries (utils/offline.js).
  useEffect(() => subscribeOffline(setOffline), []);
  useEffect(() => {
    setWriteBlockedText(t('offline.writeBlocked'));
    const onBlocked = () => showToast(t('offline.writeBlocked'));
    window.addEventListener('bindarr_offline_write', onBlocked);
    return () => window.removeEventListener('bindarr_offline_write', onBlocked);
  }, [t, showToast]);

  // Handle automatic logout on 401
  useEffect(() => {
    const handleAutoLogout = () => {
      setToken(null);
      setUser(null);
      keepSession(null);
      localStorage.removeItem('bindarr_user');
      clearOfflineData();
      resetTabs();
      showToast(t('toast.sessionExpired'));
    };
    window.addEventListener('bindarr_logout', handleAutoLogout);
    return () => window.removeEventListener('bindarr_logout', handleAutoLogout);
  }, [t, showToast]);

  // The stored user is a copy, and one saved by an older build has no has_* key
  // flags (it had the keys themselves, which loadStoredUser drops), so Settings
  // would call every saved key "not set". Re-read it once per session start. An
  // unchanged answer keeps the same object, so nothing keyed on `user` re-runs.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch('/api/auth/me')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (cancelled || !data || !data.user || isSuperseded()) return;
        setUser(prev => (JSON.stringify(prev) === JSON.stringify(data.user) ? prev : data.user));
        saveStoredUser(data.user);
        applyAccountPrefs(data.user);
      })
      .catch(() => { /* offline or server down: the stored copy stands */ });
    return () => { cancelled = true; };
  }, [token, applyAccountPrefs]);

  // Cards were added or changed: a game that is new to the collection is shown.
  useEffect(() => {
    if (!token || !statsTrigger) return undefined;
    const stop = new AbortController();
    fetchJson('/api/auth/me', { signal: stop.signal })
      .then(({ data }) => { if (!stop.signal.aborted) addOwnedGames(data?.user?.owned_games); })
      .catch(() => { /* offline, or changed again meanwhile: the next answer says */ });
    return () => stop.abort();
  }, [token, statsTrigger]);

  // Pointer-reactive foil: one delegated listener drives --px/--py (0-100%) on
  // whichever card the pointer is over, so the holo/reverse-holo rainbow tracks
  // the cursor (MTG-style). CSS custom props inherit down to the overlay div.
  useEffect(() => {
    const onMove = (e) => {
      const card = e.target.closest && e.target.closest('.tilt-card-wrapper');
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--px', `${((e.clientX - r.left) / r.width) * 100}%`);
      card.style.setProperty('--py', `${((e.clientY - r.top) / r.height) * 100}%`);
      card.classList.add('foil-active');
    };
    const onLeave = (e) => {
      const card = e.target.closest && e.target.closest('.tilt-card-wrapper');
      if (card) card.classList.remove('foil-active');
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerout', onLeave, { passive: true });
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerout', onLeave);
    };
  }, []);

  const handleLoginSuccess = (newToken, newUser) => {
    setToken(newToken);
    setUser(newUser);
    keepSession(newToken);
    saveStoredUser(newUser);
    applyAccountPrefs(newUser);
    showToast(isDemo() ? t('demo.ready') : isDeviceMode() ? t('toast.deviceReady') : t('toast.welcomeBack', { name: newUser.username }));
    setActiveTab('dashboard');
  };

  // Device mode → back to the login screen to pick a server. The collection stays
  // in the on-device database, so choosing "This device" again finds it intact.
  // Stable, like every handler a (memoized) tab receives.
  const handleLeaveDevice = useStableCallback(async () => {
    const wasDemo = isDemo();
    if (wasDemo) await import('./device/runtime.js').then(m => m.removeDemo()).catch(() => {});
    setDeviceMode(false);
    setToken(null);
    setUser(null);
    keepSession(null);
    localStorage.removeItem('bindarr_user');
    resetTabs();
    // The demo's database was open in this page, and a page opens only one.
    if (wasDemo) window.location.reload();
  });

  const forgetSession = () => {
    setToken(null);
    setUser(null);
    keepSession(null);
    localStorage.removeItem('bindarr_user');
    // The last account's collection must not stay readable offline.
    clearOfflineData();
    resetTabs();
  };

  const handleLogout = () => {
    const notSent = waiting.items().filter(one => !one.refused).length;
    // Revoke token on server asynchronously
    fetch('/api/auth/logout', { method: 'POST' }).catch(err => console.error(err));
    // Changes it has not sent stay, and go when it signs in here again.
    forgetSession();
    showToast(notSent ? t('waiting.loggedOut', { count: notSent }) : t('toast.loggedOut'));
  };

  // Nothing of it is left on the server, so nothing waits for it here either.
  const handleAccountDeleted = useStableCallback(() => {
    waiting.dropAll();
    forgetSession();
    showToast(t('account.deleted'));
  });

  const handleUpdateUser = useStableCallback((updatedUser) => {
    setUser(updatedUser);
    if (!isSuperseded()) saveStoredUser(updatedUser);
  });

  const triggerRefresh = useCallback(() => {
    takeUnseenWrites(); // announced here
    setStatsTrigger(prev => prev + 1);
  }, []);

  // An import, restore or precon import (Settings) wrote cards behind every open
  // tab's back: drop the cached answers and have each tab refetch when shown.
  const handleDataChanged = useCallback(() => {
    clearApiCache();
    triggerRefresh();
  }, [triggerRefresh]);


  // Render shared collection view if URL matches /share/:token. ?container=<id>
  // narrows it to one binder or box, drawn as that container rather than a list.
  if (shareToken) {
    return (
      <ErrorBoundary active t={t}>
        <Suspense fallback={<ChunkFallback />}>
          {sharedContainerId
            ? <SharedContainer shareToken={shareToken} containerId={sharedContainerId} />
            : <SharedCollection shareToken={shareToken} />}
        </Suspense>
      </ErrorBoundary>
    );
  }

  // Render login screen if unauthenticated. The toast too: "your session expired"
  // and a failed SSO hand-off are said exactly when this screen is showing, and
  // without it here they were never seen. The same <Toast> as the app below.
  if (!token || !user) {
    return (
      <>
        <Login onLoginSuccess={handleLoginSuccess} />
        <Ask />
        <Toast toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  // One account and no server: the Admin tab's account, backup and catalog
  // management have nothing to manage, and its instance settings move into
  // Settings (see InstanceSettings).
  const deviceMode = isDeviceMode();
  const demo = isDemo();
  const showAdmin = user.role === 'admin' && !deviceMode;
  // "Propose trade" on a card or sealed unit starts an offer to another member,
  // and a phone on its own has none (utils/tradeAccess). Its deals with people
  // outside Bindarr are still under Trades.
  const tradeShortcuts = offersTradeShortcuts({ deviceMode }) && !shared;
  const proposeCardTrade = tradeShortcuts ? openTradeComposer : undefined;
  const proposeSealedTrade = tradeShortcuts ? openSealedTradeComposer : undefined;

  // Every tab learns whether it is the one shown (`active`): a hidden tab holds
  // its statsTrigger refetches until it is shown again (utils/useShownTrigger).
  const renderTab = (tab) => {
    const active = tab === activeTab;
    switch ((tab === 'admin' && !showAdmin) || isOwnersPage(tab, user) ? 'dashboard' : tab) {
      case 'dashboard':
        return <HomePage active={active} statsTrigger={statsTrigger} nav={cardNav} onUpdate={triggerRefresh} showToast={showToast} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
      case 'collection':
        return <CardsPage ask={askedCards} onAsked={cardsAsked} active={active} statsTrigger={statsTrigger} onUpdate={triggerRefresh} showToast={showToast} nav={cardNav} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
      case 'storage':
        return (
          <LocationManager
            active={active}
            statsTrigger={statsTrigger}
            onUpdate={triggerRefresh}
            showToast={showToast}
            selectedLocationId={selectedLocationId}
            setSelectedLocationId={setSelectedLocationId}
            focusEntryId={focusEntryId}
            setFocusEntryId={setFocusEntryId}
            onProposeTrade={proposeCardTrade}
            onViewTrade={openTradeHistory}
          />
        );
      case 'sets':
        return <SetsPage active={active} statsTrigger={statsTrigger} nav={cardNav} showToast={showToast} onUpdate={triggerRefresh} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
      case 'deckbuilder':
        return <DeckBuilder active={active} statsTrigger={statsTrigger} onUpdate={triggerRefresh} showToast={showToast} />;
      case 'trades':
        return (
          <TradesPage
            active={active}
            statsTrigger={statsTrigger}
            user={user}
            deviceMode={deviceMode}
            showToast={showToast}
            onUpdateUser={handleUpdateUser}
            onCollectionChanged={triggerRefresh}
            initialOffer={transferLaunch}
            historyFocus={transferHistoryFocus}
            onInitialOfferHandled={clearTransferLaunch}
            onHistoryFocusHandled={clearTradeHistoryFocus}
          />
        );
      case 'notes':
        return <Notes active={active} showToast={showToast} />;
      case 'sealed':
        return <SealedPage active={active} statsTrigger={statsTrigger} showToast={showToast} onUpdate={triggerRefresh} onProposeTrade={proposeSealedTrade} onSell={shared ? undefined : sellSealed} onProposeCard={proposeCardTrade} onViewTrade={openTradeHistory} nav={cardNav} />;
      case 'find':
        return <FindPage active={active} statsTrigger={statsTrigger} offline={offline && !deviceMode} showToast={showToast} nav={cardNav} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
      case 'scan':
        return <ScanPage active={active} offline={offline && !deviceMode} onChanged={triggerRefresh} onLeave={scanNav.leave} onDone={scanNav.done} showToast={showToast} onShowCopy={cardNav.showCopy} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
      case 'numbers':
        return <NumberRun active={active} offline={offline && !deviceMode} onChanged={triggerRefresh} onOpenSet={openSet} showToast={showToast} onShowCopy={cardNav.showCopy} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
      case 'slab':
        return <SlabPage active={active} offline={offline && !deviceMode} onChanged={triggerRefresh} showToast={showToast} onShowCopy={cardNav.showCopy} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
      case 'import':
        return <ImportPage active={active} offline={offline && !deviceMode} onChanged={handleDataChanged} showToast={showToast} />;
      case 'precons':
        return <PreconPage active={active} offline={offline && !deviceMode} onChanged={handleDataChanged} showToast={showToast} />;
      case 'packs':
        return <PacksPage active={active} offline={offline && !deviceMode} onChanged={handleDataChanged} showToast={showToast} />;
      case 'friends':
        return <Friends active={active} user={user} onUpdate={triggerRefresh} showToast={showToast} />;
      case 'settings':
        return <Settings active={active} statsTrigger={statsTrigger} user={user} onUpdateUser={handleUpdateUser} showToast={showToast} onLeaveDevice={handleLeaveDevice} onDataChanged={handleDataChanged} onOpenCollection={goToCollection} onAccountDeleted={handleAccountDeleted} />;
      case 'admin':
        return <AdminPanel showToast={showToast} onRunSetup={runSetup} />;
      default:
        return <HomePage active={active} statsTrigger={statsTrigger} nav={cardNav} onUpdate={triggerRefresh} showToast={showToast} onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory} />;
    }
  };

  return (
    <div className="app-container">
      {setupStep !== null && (
        <Suspense fallback={null}>
          <SetupWizard key={prefsVersion} user={user} initialStep={setupStep} onUpdateUser={handleUpdateUser} showToast={showToast} onClose={() => setSetupStep(null)} />
        </Suspense>
      )}
      {/* On every page, and always in sight: the search box and "+ Add". */}
      <header ref={headerRef} className="app-header app-header--main">
        <div className="logo-section">
          <div className="logo-icon">
            <Logo />
          </div>
          <h1 className="logo-text"><GameMenu user={user} onUpdateUser={handleUpdateUser} showToast={showToast} /></h1>
        </div>

        <Finder
          key={prefsVersion} ref={finderRef} owner={`${demo ? 'demo' : deviceMode ? 'device' : getServerUrl()}|${user.id}`} offline={offline && !deviceMode}
          results={activeTab === 'find' ? resultsLine : null} onUpdate={triggerRefresh} showToast={showToast} nav={cardNav}
          onProposeTrade={proposeCardTrade} onViewTrade={openTradeHistory}
        />
        <AddMenu ref={addMenuRef} onPick={addBy} />
        <AccountMenu
          user={user} tabs={rest} page={activeTab} deviceMode={deviceMode} admin={showAdmin}
          on={{ page: goTab, settings: (section) => goToSection('settings', section), help: setHelp, logOut: handleLogout, collection: goToCollection }}
        />
      </header>


      {/* Each tab has its name as aria-label and title too: where the names do not fit,
          only the open tab's is drawn (navRef's check above). */}
      <nav ref={navRef} className="nav-tabs" aria-label={t('nav.main')}>
        {bar.map(tab => {
          const [labelKey, Icon] = NAV_TAB_META[tab];
          const label = t(labelKey);
          const on = tabOf(activeTab) === tab;
          return (
            <button key={tab} type="button" className={`nav-tab${on ? ' active' : ''}`} onClick={() => goTab(tab)} aria-label={label} title={label} aria-current={on ? 'page' : undefined}>
              <span className="nav-tab-icon"><Icon size={20} aria-hidden="true" /></span>
              <span className="nav-tab-label">{label}</span>
            </button>
          );
        })}
      </nav>

      {shared && <SharedBar owner={shared} onLeave={() => goToCollection(null)} />}
      {!deviceMode && <OfflineBar offline={offline} onChanged={triggerRefresh} />}
      {demo && (
        <div className="offline-bar demo-bar" role="note">
          <span>{t('demo.bar')}</span>
          <button type="button" onClick={handleLeaveDevice}>{t('demo.leave')}</button>
        </div>
      )}

      {/* Main Content Area */}
      <main style={{ flex: 1 }}>
        {/* One pane per tab opened so far (see mountedTabs). Inactive panes are
            hidden, not unmounted; the active one carries .view-transition, so
            the fade replays on every switch. Each has its own boundary, so a
            crash stays in its tab and clears when you leave it. */}
        {mountedTabs.map(tab => (
          <div
            // Cards follows the games and the currency by itself, and reading all of
            // them again for the account's preferences is the whole collection twice.
            key={`${tab}:${tab === 'collection' ? 0 : prefsVersion}:${ANY_GAME_TABS.has(tab) ? 0 : gameSwitches}`}
            className={tab === activeTab ? 'tab-pane view-transition' : 'tab-pane tab-pane-hidden'}
          >
            <ErrorBoundary active={tab === activeTab} t={t}>
              <Suspense fallback={<ChunkFallback />}>
                {renderTab(tab)}
              </Suspense>
            </ErrorBoundary>
          </div>
        ))}
      </main>

      {help && (
        <Suspense fallback={null}>
          <Help page={help} onPage={setHelp} onClose={() => setHelp(null)} showToast={showToast} tabs={bar.length} />
        </Suspense>
      )}
      {newCard && (
        <Suspense fallback={null}>
          <NewCustomCard name={newCard.name} onClose={() => setNewCard(null)} onChanged={triggerRefresh} showToast={showToast} />
        </Suspense>
      )}
      <Ask />
      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
