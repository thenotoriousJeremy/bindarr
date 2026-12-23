import { useState, useEffect, useRef, lazy, Suspense, memo } from 'react';
import { ShieldAlert, Share2, Clipboard, RefreshCw, KeyRound, Check, Database, Download, Upload, Eye, EyeOff, SlidersHorizontal, Info, Bug, Lightbulb, MessagesSquare, ScrollText, Layers, Languages, Smartphone, Server, PackageOpen } from 'lucide-react';
import GithubIcon from './GithubIcon';
import { GAMES, enabledGames, setGameEnabled, gameOptions, defaultGame, isGameEnabled, preconGames } from '../utils/games';
import RiotNotice from './RiotNotice';
import { CURRENCIES, getCurrency, setCurrency } from '../utils/formatPrice';
import { saveUiPrefs, storedPrefs } from '../utils/uiPrefs';
import { LOCALES, localeName, useT } from '../utils/i18n';
import { apiErrorText } from '../utils/apiError';
import { backupForUpload } from '../utils/backupUpload';
import { importFormatFor, readFileText, EXPORT_APPS } from '../utils/collectionImport';
import { REPO_URL } from '../utils/repo';
import { saveFile } from '../utils/saveFile';
import NotificationSettings from './NotificationSettings';
import { isDeviceMode } from '../apiBase';
import { tradesEnabledFor } from '../utils/tradeAccess';
import InstanceSettings from './InstanceSettings';
import PreconImportModal from './PreconImportModal';
import ImportPreviewModal from './ImportPreviewModal';
import NavTabsSettings from './NavTabsSettings';
import ValuationSettings from './ValuationSettings';
import { useShownTrigger } from '../utils/useShownTrigger';
import { readGradedPriceProvider } from '../../../shared/gradedPriceProviders.mjs';

// Device mode only; a server-mode build never loads the download manager.
const DeviceScanSetup = lazy(() => import('./DeviceScanSetup'));

// One secret: what it is called, what it buys you, and where to get one. Three of
// these replaced three near-identical panels, so a fourth provider is a few lines
// rather than another screenful.
//
// Write-only. The server says whether a key is set (`configured`), never what it
// is, so the box is only ever for typing a NEW key, and leaving it empty leaves the
// saved one alone. Clearing is its own button rather than "save an empty box",
// which would make every untouched field a delete.
function KeyField({ id, label, hint, link, linkLabel, configured, value, onChange, onClear, disabled, placeholder, t }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="form-group" style={{ marginBottom: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.5rem' }}>
        <label htmlFor={id}>{label}</label>
        <span style={{ fontSize: '0.72rem', fontWeight: 600, color: configured ? 'var(--accent-yellow)' : 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
          {configured && <Check size={12} />}
          {t(configured ? 'settings.keyConfigured' : 'settings.keyNotSet')}
        </span>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
          <input
            id={id}
            type={shown ? 'text' : 'password'}
            autoComplete="off"
            className="input-control"
            placeholder={configured ? t('settings.keyReplacePlaceholder') : placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled}
            style={{ fontFamily: 'monospace', paddingRight: '2.4rem', width: '100%' }}
          />
          <button
            type="button"
            onClick={() => setShown((v) => !v)}
            aria-label={t(shown ? 'settings.hideApiKey' : 'settings.showApiKey')}
            title={t(shown ? 'settings.hideApiKey' : 'settings.showApiKey')}
            style={{ position: 'absolute', right: '0.5rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: 0 }}
          >
            {shown ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>
        {configured && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClear}
            disabled={disabled}
            style={{ padding: '0.5rem 0.9rem', fontSize: '0.8rem', flexShrink: 0 }}
          >
            {t('settings.keyClear')}
          </button>
        )}
      </div>
      {/* The link carries a whole clause rather than sitting mid-sentence: a
          translator gets two complete units instead of two fragments whose order
          their language may not allow. */}
      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>
        {hint}{' '}
        <a href={link} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-yellow)', fontWeight: 600 }}>
          {linkLabel}
        </a>
      </div>
    </div>
  );
}

// One on/off setting: its name, a line saying what it does, and the switch
// (.switch-control in index.css).
function SettingsSwitch({ label, hint, checked, onChange, disabled }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', background: 'var(--surface-1)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
      <div>
        <div style={{ fontWeight: 700, color: 'var(--text-strong)', fontSize: '0.95rem' }}>{label}</div>
        <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{hint}</div>
      </div>
      <label className="switch-control">
        <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
        <span className={`switch-slider ${checked ? 'active' : ''}`}>
          <span className="switch-knob" />
        </span>
      </label>
    </div>
  );
}

// onDataChanged: an import, restore or precon import wrote cards, so the other
// open tabs (and useApi's cache) must refetch.
function Settings({ active = true, statsTrigger, user, onUpdateUser, showToast, onLeaveDevice, onDataChanged }) {
  const { locale, setLocale, t } = useT();
  const dataChanged = () => { if (onDataChanged) onDataChanged(); };
  // Device mode (no server): sharing, passwords and the read-only API key all
  // exist for other people or other machines, so their panels are left out.
  const deviceMode = isDeviceMode();
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordLoading, setPasswordLoading] = useState(false);
  
  const [shareEnabled, setShareEnabled] = useState(user?.share_enabled === 1);
  const [shareLocations, setShareLocations] = useState(user?.share_locations === 1);
  const [shareLoading, setShareLoading] = useState(false);
  const [containers, setContainers] = useState([]);
  const [tradesEnabled, setTradesEnabled] = useState(() => tradesEnabledFor(user));
  const [tradesLoading, setTradesLoading] = useState(false);

  // New values typed for the provider keys, not the saved ones -- the server never
  // sends those (see KeyField). Empty means "keep what is saved".
  const [tcgApiKey, setTcgApiKey] = useState('');
  const [psaToken, setPsaToken] = useState('');
  const [gradedKey, setGradedKey] = useState('');
  const [pokeinvestKey, setPokeinvestKey] = useState('');
  const [keysLoading, setKeysLoading] = useState(false);
  // Which service the card popup fetches a copy's value from
  // (shared/gradedPriceProviders.mjs). Saved as soon as it is picked, like the
  // switches; back to what it was if the save fails.
  const [gradedProvider, setGradedProvider] = useState(() => readGradedPriceProvider(user?.graded_price_provider));
  // The read-only API key. The server keeps only its hash, so the key itself is
  // here only right after it is made, the one time it is shown; otherwise the
  // stored user object knows only that one exists.
  const hasAccessKey = !!user?.has_api_key;
  const [accessKey, setAccessKey] = useState('');
  const [accessKeyLoading, setAccessKeyLoading] = useState(false);

  const [publicBaseUrl, setPublicBaseUrl] = useState('');

  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark');
  const [currency, setCurrencyState] = useState(() => getCurrency());
  const [defaultGameValue, setDefaultGameValue] = useState(() => defaultGame());
  const [shownGames, setShownGames] = useState(() => enabledGames());
  // The newest stored user, for a save that answers after another change.
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);
  // Send what was just chosen to the account (utils/uiPrefs). It is already in
  // this browser, so a failed save keeps it here and only says so.
  const saveToAccount = (...keys) => {
    saveUiPrefs(user, storedPrefs(keys))
      .then(ui_prefs => { if (ui_prefs) onUpdateUser({ ...userRef.current, ui_prefs }); })
      .catch(err => showToast(apiErrorText(t, err.body, 'prefs.errSave')));
  };

  const [versionInfo, setVersionInfo] = useState(null);
  const [showPrecons, setShowPrecons] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [backendReachable, setBackendReachable] = useState(true);

  useEffect(() => {
    fetch('/api/settings')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data) setPublicBaseUrl(data.public_base_url || '');
      })
      .catch(() => {});
  }, []);

  // The build stamps its own version in, so Settings can always state what it
  // is even with the backend down. The call below only adds the SERVER's
  // version (to catch a stale backend behind a fresh frontend) and powers the
  // update check — it is never what makes the version appear.
  const appVersion = import.meta.env.VITE_APP_VERSION || null;
  const isDemo = !!import.meta.env.VITE_DEMO;

  useEffect(() => {
    fetch('/api/settings/version')
      .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then(data => { setVersionInfo(data); setBackendReachable(true); })
      .catch(() => setBackendReachable(false));
  }, []);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await fetch('/api/settings/version?check=1');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setVersionInfo(data);
      setBackendReachable(true);
      if (data.check_failed) showToast(t('settings.updateNoGithub'));
      else if (data.update_available) showToast(t('settings.updateAvailable', { version: data.latest }));
      else showToast(t('settings.updateLatest'));
    } catch (err) {
      console.error(err);
      setBackendReachable(false);
      showToast(t('settings.updateNoServer'));
    } finally {
      setCheckingUpdate(false);
    }
  };

  // The version shown: the build's own stamp, falling back to whatever the
  // server reports if an older bundle has no stamp baked in.
  const shownVersion = appVersion || versionInfo?.version || null;
  // A frontend newer than the backend usually means a half-finished update —
  // worth surfacing, since it produces confusing bugs that look like app bugs.
  const versionSkew = appVersion && versionInfo?.version && appVersion !== versionInfo.version
    ? versionInfo.version
    : null;

  // Prefill a bug report with the details that otherwise take three round trips
  // to obtain. Environment only — nothing about the user's collection.
  const bugReportUrl = () => {
    const body = [
      '### What happened?',
      '',
      '',
      '### What did you expect?',
      '',
      '',
      '### Steps to reproduce',
      '1. ',
      '2. ',
      '',
      '### Environment',
      `- Bindarr (app): ${shownVersion || 'unknown'}`,
      `- Bindarr (server): ${versionInfo?.version || (backendReachable ? 'unknown' : 'unreachable')}`,
      `- Platform: ${navigator.platform || 'unknown'}`,
      `- Browser: ${navigator.userAgent}`,
      `- Screen: ${window.screen?.width}x${window.screen?.height}`,
      '',
      '<!-- Screenshots help a lot. Please remove anything you would rather not share. -->',
    ].join('\n');
    return `${REPO_URL}/issues/new?labels=bug&title=${encodeURIComponent('[Bug] ')}&body=${encodeURIComponent(body)}`;
  };

  const featureRequestUrl = () => {
    const body = [
      '### What would you like Bindarr to do?',
      '',
      '',
      '### Why would that help?',
      '',
      '',
      `<!-- Bindarr ${shownVersion || 'unknown'} -->`,
    ].join('\n');
    return `${REPO_URL}/issues/new?labels=enhancement&title=${encodeURIComponent('[Feature] ')}&body=${encodeURIComponent(body)}`;
  };

  // A full backup (GET /api/backup): the whole account, not a card list. Restoring
  // one is also how a collection moves between installs, a phone's included.
  const handleFullBackup = async () => {
    try {
      const response = await fetch('/api/backup');
      if (!response.ok) {
        showToast(t('settings.errExport'));
        return;
      }
      await saveFile(await response.blob(), `bindarr_backup_${new Date().toISOString().slice(0, 10)}.json`);
    } catch (err) {
      console.error(err);
      showToast(t('settings.errExportGeneric'));
    }
  };

  const restoreBackup = async (backup, fileName) => {
    if (!window.confirm(t('settings.confirmRestore', { file: fileName }))) return;
    showToast(t('settings.restoring'));
    try {
      const response = await fetch('/api/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backup: backupForUpload(backup, user?.role) }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok) {
        const restored = t('settings.restoreOk', { cards: result.cards, locations: result.locations, decks: result.decks });
        // An older backup's wishlist rows are wanted cards: they went on the Wishlist.
        showToast([
          restored,
          result.wishlisted > 0 && t('settings.restoreWishlisted', { count: result.wishlisted }),
          result.friends > 0 && t('friends.restored', { count: result.friends }),
          result.friends_kept && t('friends.restoreKept'),
        ].filter(Boolean).join(' '));
        dataChanged();
      } else {
        showToast(t('settings.restoreFailed', { error: apiErrorText(t, result, 'settings.unknownError') }));
      }
    } catch (err) {
      console.error(err);
      showToast(t('settings.restoreFailed', { error: err.message }));
    }
  };

  // A card list being imported: previewed first (ImportPreviewModal), imported
  // once the person confirms.
  const [importFile, setImportFile] = useState(null);
  // The app the "Export for another app" button writes for.
  const [exportApp, setExportApp] = useState(EXPORT_APPS[0].id);

  const handleImportFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';

    const format = importFormatFor(file.name);
    let fileData;
    try {
      fileData = await readFileText(file);
    } catch {
      showToast(t('settings.errReadFile'));
      return;
    }
    // The one Import button takes full backups too: they announce themselves,
    // and they restore rather than merge, so they get their own warning.
    if (format === 'json') {
      let parsed = null;
      try { parsed = JSON.parse(fileData); } catch { /* the import route reports it */ }
      if (parsed && parsed.format === 'bindarr-backup') {
        await restoreBackup(parsed, file.name);
        return;
      }
    }
    setImportFile({ name: file.name, format, data: fileData });
  };

  const shownTrigger = useShownTrigger(statsTrigger, active);
  // Containers to offer share links for. Only fetched once both share toggles are
  // on, because that is the only state the links work in, and again when this
  // tab is shown after a change elsewhere (a container added in Storage).
  useEffect(() => {
    if (!shareEnabled || !shareLocations) { setContainers([]); return; }
    fetch('/api/locations')
      .then(res => (res.ok ? res.json() : []))
      .then(list => setContainers(Array.isArray(list) ? list : []))
      .catch(() => setContainers([]));
  }, [shareEnabled, shareLocations, shownTrigger]);

  useEffect(() => {
    if (user) {
      setShareEnabled(user.share_enabled === 1 || user.share_enabled === true);
      setShareLocations(user.share_locations === 1 || user.share_locations === true);
      setTradesEnabled(tradesEnabledFor(user));
    }
  }, [user]);

  const handlePasswordChange = async (e) => {
    e.preventDefault();
    if (!currentPassword) {
      showToast(t('settings.errCurrentPassword'));
      return;
    }
    if (password.length < 8) {
      showToast(t('login.errPasswordShort', { count: 8 }));
      return;
    }
    if (password !== confirmPassword) {
      showToast(t('login.errPasswordMismatch'));
      return;
    }

    setPasswordLoading(true);
    try {
      const response = await fetch('/api/auth/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: currentPassword, password })
      });

      if (response.ok) {
        showToast(t('settings.passwordUpdated'));
        setCurrentPassword('');
        setPassword('');
        setConfirmPassword('');
      } else {
        const data = await response.json();
        showToast(apiErrorText(t, data, 'settings.errPasswordUpdate'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('settings.errPasswordUpdateGeneric'));
    } finally {
      setPasswordLoading(false);
    }
  };

  // `app`: another app's layout (EXPORT_APPS), instead of Bindarr's own.
  const handleExport = async (format, app = null) => {
    try {
      const response = await fetch(`/api/export?format=${format}${app ? `&ecosystem=${encodeURIComponent(app)}` : ''}`);
      if (!response.ok) {
        showToast(t('settings.errExport'));
        return;
      }
      const blob = await response.blob();
      // A Magic app's layout holds the Magic copies only, which may be none.
      if (app && blob.size === 0) {
        showToast(t('importer.exportNothing', { app: (EXPORT_APPS.find(a => a.id === app) || {}).name || app }));
        return;
      }
      await saveFile(blob, app ? `bindarr_collection_${app}.csv` : `bindarr_collection.${format === 'json' ? 'json' : 'csv'}`);
    } catch (err) {
      console.error(err);
      showToast(t('settings.errExportGeneric'));
    }
  };

  const handleShareToggle = async (checked) => {
    setShareEnabled(checked);
    setShareLoading(true);
    try {
      const response = await fetch('/api/auth/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ share_enabled: checked })
      });

      if (response.ok) {
        const data = await response.json();
        onUpdateUser(data.user);
        showToast(t(checked ? 'settings.sharingOn' : 'settings.sharingOff'));
      } else {
        setShareEnabled(!checked); // Revert
        showToast(t('settings.errSharing'));
      }
    } catch (err) {
      console.error(err);
      setShareEnabled(!checked);
      showToast(t('settings.errSharingGeneric'));
    } finally {
      setShareLoading(false);
    }
  };

  const handleLocationsToggle = async (checked) => {
    setShareLocations(checked);
    setShareLoading(true);
    try {
      const response = await fetch('/api/auth/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ share_locations: checked })
      });
      if (response.ok) {
        const data = await response.json();
        onUpdateUser(data.user);
        showToast(t(checked ? 'settings.locationsOn' : 'settings.locationsOff'));
      } else {
        setShareLocations(!checked);
        showToast(t('settings.errLocations'));
      }
    } catch (err) {
      console.error(err);
      setShareLocations(!checked);
      showToast(t('settings.errLocationsGeneric'));
    } finally {
      setShareLoading(false);
    }
  };

  // The same save as the two sharing switches, and the same way back into the
  // stored profile (onUpdateUser), so Trades & Gifts follows at once.
  const handleTradesToggle = async (checked) => {
    setTradesEnabled(checked);
    setTradesLoading(true);
    try {
      const response = await fetch('/api/auth/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trades_enabled: checked })
      });
      if (response.ok) {
        const data = await response.json();
        onUpdateUser(data.user);
        showToast(t(checked ? 'settings.tradesOn' : 'settings.tradesOff'));
      } else {
        setTradesEnabled(!checked);
        const data = await response.json().catch(() => null);
        showToast(apiErrorText(t, data, 'settings.errTrades'));
      }
    } catch (err) {
      console.error(err);
      setTradesEnabled(!checked);
      showToast(t('settings.errTradesGeneric'));
    } finally {
      setTradesLoading(false);
    }
  };

  const handleRegenerateToken = async () => {
    if (!window.confirm(t('settings.confirmRegenerate'))) {
      return;
    }

    setShareLoading(true);
    try {
      const response = await fetch('/api/auth/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regenerate_share_token: true })
      });

      if (response.ok) {
        const data = await response.json();
        onUpdateUser(data.user);
        showToast(t('settings.tokenRegenerated'));
      } else {
        showToast(t('settings.errRegenerate'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('settings.errRegenerateGeneric'));
    } finally {
      setShareLoading(false);
    }
  };

  // One PUT for the provider keys. The keys are write-only, so it carries only the
  // ones typed into: an empty box means "keep the saved key", not "delete it".
  const typedKeys = Object.fromEntries(
    [['tcg_api_key', tcgApiKey], ['psa_api_token', psaToken], ['graded_price_api_key', gradedKey], ['pokeinvest_api_key', pokeinvestKey]]
      .filter(([, value]) => value.trim())
  );
  const putKeys = async (keys, okMessage) => {
    setKeysLoading(true);
    try {
      const response = await fetch('/api/auth/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(keys)
      });
      const data = await response.json().catch(() => null);
      if (response.ok) {
        onUpdateUser(data.user);
        // Typed keys are saved now; the boxes go back to "replace".
        if ('tcg_api_key' in keys) setTcgApiKey('');
        if ('psa_api_token' in keys) setPsaToken('');
        if ('graded_price_api_key' in keys) setGradedKey('');
        if ('pokeinvest_api_key' in keys) setPokeinvestKey('');
        showToast(t(okMessage));
      } else {
        showToast(data?.error || t('settings.errKeys'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('settings.errKeys'));
    } finally {
      setKeysLoading(false);
    }
  };

  const handleSaveKeys = (e) => {
    e.preventDefault();
    if (Object.keys(typedKeys).length) putKeys(typedKeys, 'settings.keysUpdated');
  };

  // Removing a key is deliberate, and it cannot be undone from here -- the saved
  // value is not shown anywhere to copy back.
  const handleClearKey = (field) => {
    if (!window.confirm(t('settings.keyConfirmClear'))) return;
    putKeys({ [field]: '' }, 'settings.keyCleared');
  };

  // The price service a copy's value is fetched from. Its own save, at once, as
  // the switches above do: it is a choice, not a key to type in first.
  const handleGradedProvider = async (next) => {
    const before = gradedProvider;
    setGradedProvider(next);
    setKeysLoading(true);
    try {
      const response = await fetch('/api/auth/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ graded_price_provider: next })
      });
      const data = await response.json().catch(() => null);
      if (response.ok) {
        onUpdateUser(data.user);
        showToast(t('settings.gradedSourceSaved'));
      } else {
        setGradedProvider(before);
        showToast(apiErrorText(t, data, 'settings.errGradedSource'));
      }
    } catch (err) {
      console.error(err);
      setGradedProvider(before);
      showToast(t('settings.errGradedSource'));
    } finally {
      setKeysLoading(false);
    }
  };

  // Create/rotate/revoke the read-only API key. Rotating and revoking both break
  // whatever is already using the old key, so both ask first. A new key is shown
  // from this component's state, once: it is never in the user object App stores,
  // and the server cannot show it again.
  const handleAccessKey = async (action) => {
    if (action === 'create' && hasAccessKey && !window.confirm(t('settings.accessConfirmRotate'))) return;
    if (action === 'revoke' && !window.confirm(t('settings.accessConfirmRevoke'))) return;
    setAccessKeyLoading(true);
    try {
      const response = await fetch('/api/auth/api-key', { method: action === 'revoke' ? 'DELETE' : 'POST' });
      const data = await response.json().catch(() => null);
      if (response.ok) {
        const next = action === 'revoke' ? '' : (data?.api_key || '');
        setAccessKey(next);
        onUpdateUser({ ...user, has_api_key: !!next });
        showToast(t(action === 'revoke' ? 'settings.accessRevoked' : 'settings.accessCreated'));
      } else {
        showToast(data?.error || t('settings.errAccessKey'));
      }
    } catch (err) {
      console.error(err);
      showToast(t('settings.errAccessKey'));
    } finally {
      setAccessKeyLoading(false);
    }
  };

  const origin = publicBaseUrl || `${window.location.protocol}//${window.location.host}`;
  const activeTheme = theme || localStorage.getItem('theme') || 'dark';
  const themeQuery = activeTheme !== 'dark' ? `&theme=${encodeURIComponent(activeTheme)}` : '';
  const shareUrl = `${origin}/share/${user?.share_token}${activeTheme !== 'dark' ? `?theme=${encodeURIComponent(activeTheme)}` : ''}`;
  const tradeUrl = `${origin}/share/${user?.share_token}?list=trade${themeQuery}`;
  const wishlistUrl = `${origin}/share/${user?.share_token}?list=wishlist${themeQuery}`;

  const [copiedType, setCopiedType] = useState(''); // 'collection', 'trade', 'wishlist'

  // messageType is separate from type because the per-container rows key their
  // "copied" tick by container id, while sharing one toast message.
  const copyToClipboard = (url, type, messageType = type) => {
    navigator.clipboard.writeText(url).then(() => {
      setCopiedType(type);
      showToast(t(`settings.copied.${messageType}`));
      setTimeout(() => setCopiedType(''), 2000);
    }).catch(() => {
      showToast(t('settings.errCopy'));
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {showPrecons && <PreconImportModal onClose={() => setShowPrecons(false)} showToast={showToast} onImported={dataChanged} />}
      {/* Out here, not in the backup panel: a glass panel's backdrop-filter makes it
          the box a fixed overlay is placed in, so the dialog was drawn inside it. */}
      {importFile && <ImportPreviewModal file={importFile} onClose={() => setImportFile(null)} onImported={dataChanged} showToast={showToast} />}
      {/* Title Panel */}
      <div className="glass-panel">
        <h2 style={{ fontSize: '1.25rem', color: 'var(--text-strong)' }}>{t('settings.title')}</h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{t(deviceMode ? 'settings.subtitleDevice' : 'settings.subtitle')}</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1.5rem' }} className="settings-grid">
        {/* Device mode: where the collection lives, and the way back to a server. */}
        {deviceMode && (
          <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
              <Smartphone size={20} style={{ color: 'var(--accent-red)' }} />
              <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.deviceTitle')}</h3>
            </div>
            <div style={{ background: 'rgba(255, 255, 255, 0.02)', border: '1px solid var(--border-glass)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: '1.5', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <span>{t('settings.deviceIntro')}</span>
              <span>{t('settings.deviceBackupHint')}</span>
              <span>{t('settings.deviceLimits')}</span>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => { if (window.confirm(t('settings.deviceConfirmLeave'))) onLeaveDevice(); }}
              style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
            >
              <Server size={14} />
              <span>{t('settings.deviceConnectServer')}</span>
            </button>
          </div>
        )}

        {deviceMode && (
          <Suspense fallback={null}>
            <DeviceScanSetup showToast={showToast} />
          </Suspense>
        )}

        {deviceMode && <InstanceSettings showToast={showToast} deviceMode />}

        {/* Sharing Panel */}
        {!deviceMode && (
          <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
              <Share2 size={20} style={{ color: 'var(--accent-red)' }} />
              <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.sharingTitle')}</h3>
            </div>

            <SettingsSwitch
              label={t('settings.shareLibrary')}
              hint={t('settings.shareLibraryHint')}
              checked={shareEnabled}
              onChange={handleShareToggle}
              disabled={shareLoading}
            />

            {shareEnabled && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
              
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>{t('settings.linkCollection')}</label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input 
                      type="text" 
                      className="input-control" 
                      value={shareUrl} 
                      readOnly 
                      style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.2)', color: 'var(--text-secondary)', cursor: 'default' }}
                    />
                    <button className="btn btn-secondary" onClick={() => copyToClipboard(shareUrl, 'collection')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                      {copiedType === 'collection' ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                      <span>{t('settings.copy')}</span>
                    </button>
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>{t('settings.linkTrade')}</label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input 
                      type="text" 
                      className="input-control" 
                      value={tradeUrl} 
                      readOnly 
                      style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.2)', color: 'var(--text-secondary)', cursor: 'default' }}
                    />
                    <button className="btn btn-secondary" onClick={() => copyToClipboard(tradeUrl, 'trade')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                      {copiedType === 'trade' ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                      <span>{t('settings.copy')}</span>
                    </button>
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label>{t('settings.linkWishlist')}</label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input 
                      type="text" 
                      className="input-control" 
                      value={wishlistUrl} 
                      readOnly 
                      style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.2)', color: 'var(--text-secondary)', cursor: 'default' }}
                    />
                    <button className="btn btn-secondary" onClick={() => copyToClipboard(wishlistUrl, 'wishlist')} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}>
                      {copiedType === 'wishlist' ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                      <span>{t('settings.copy')}</span>
                    </button>
                  </div>
                </div>

                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.25rem' }}>
                  {/* The three query strings go in as placeholders rather than as
                      <code> elements: that keeps the sentence one translatable unit
                      and stops a translator from accidentally localising a URL. */}
                  💡 <strong>{t('settings.tipLabel')}</strong> {t('settings.themeTip', {
                    theme: activeTheme,
                    lcars: '?theme=lcars',
                    light: '?theme=light',
                    dark: '?theme=dark',
                  })}
                </div>

                <SettingsSwitch
                  label={t('settings.showLocations')}
                  hint={t('settings.showLocationsHint')}
                  checked={shareLocations}
                  onChange={handleLocationsToggle}
                  disabled={shareLoading}
                />

                {/* A container link opens that binder or box as itself — pockets
                    and pages, or box rows — rather than as a flat card list, which
                    is why it needs the locations toggle above to be on. */}
                {shareLocations && containers.length > 0 && (
                  <div className="form-group" style={{ marginBottom: 0 }}>
                    <label>{t('settings.linkContainer')}</label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                      {containers.map(loc => (
                        <div key={loc.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <span style={{ flex: 1, fontSize: '0.8rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {loc.name}
                          </span>
                          <button
                            className="btn btn-secondary"
                            onClick={() => copyToClipboard(`${origin}/share/${user?.share_token}?container=${loc.id}${themeQuery}`, `container-${loc.id}`, 'container')}
                            style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', whiteSpace: 'nowrap' }}
                          >
                            {copiedType === `container-${loc.id}` ? <Check size={14} style={{ color: 'var(--type-grass)' }} /> : <Clipboard size={14} />}
                            <span>{t('settings.copy')}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                  <button
                    className="btn btn-secondary"
                    onClick={handleRegenerateToken}
                    disabled={shareLoading}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}
                  >
                    <RefreshCw size={12} className={shareLoading ? 'spin-animation' : ''} />
                    <span>{t('settings.regenerateLink')}</span>
                  </button>
                </div>
              </div>
            )}

            {!shareEnabled && (
              <div style={{ display: 'flex', gap: '0.5rem', background: 'rgba(255, 71, 71, 0.05)', border: '1px solid rgba(255,71,71,0.1)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
                <ShieldAlert size={16} style={{ color: 'var(--accent-red)', flexShrink: 0 }} />
                <span>{t('settings.privateNotice')}</span>
              </div>
            )}

            {/* Trading with other members is opt-in. Off, nobody can find you
                in Trades & Gifts or send you offers, and you cannot send any. */}
            <SettingsSwitch
              label={t('settings.allowTrades')}
              hint={t('settings.allowTradesHint')}
              checked={tradesEnabled}
              onChange={handleTradesToggle}
              disabled={tradesLoading}
            />
          </div>
        )}

        {/* Change Password Panel */}
        {!deviceMode && (
          <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
              <KeyRound size={20} style={{ color: 'var(--accent-yellow)' }} />
              <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.securityTitle')}</h3>
            </div>

            <form onSubmit={handlePasswordChange} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="current-password">{t('settings.currentPassword')}</label>
                <input
                  id="current-password"
                  type="password"
                  name="current-password"
                  autoComplete="current-password"
                  className="input-control"
                  placeholder={t('settings.currentPasswordPlaceholder')}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  disabled={passwordLoading}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="settings-new-password">{t('settings.newPassword')}</label>
                <input
                  id="settings-new-password"
                  type="password"
                  name="new-password"
                  autoComplete="new-password"
                  className="input-control"
                  placeholder={t('settings.newPasswordPlaceholder', { count: 8 })}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  disabled={passwordLoading}
                />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="settings-confirm-password">{t('login.confirmPassword')}</label>
                <input
                  id="settings-confirm-password"
                  type="password"
                  name="confirm-password"
                  autoComplete="new-password"
                  className="input-control"
                  placeholder={t('login.confirmPasswordPlaceholder')}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  disabled={passwordLoading}
                />
              </div>

              <button 
                type="submit" 
                className="btn btn-primary" 
                disabled={passwordLoading}
                style={{ padding: '0.6rem 1.2rem', alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
              >
                {passwordLoading ? (
                  <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div>
                ) : t('settings.updatePassword')}
              </button>
            </form>
          </div>
        )}

        {/* Every key in one panel. These were four panels — four headers, four
            bordered intro boxes, four save buttons — for what is three text inputs
            and a generated credential. The explanations survive as a line under
            each field, because which key does what is the part nobody remembers. */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
            <KeyRound size={20} style={{ color: 'var(--accent-red)' }} />
            <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.keysTitle')}</h3>
          </div>

          {/* One form and one save for every key: they are all "keys for outside
              services", and a save each was a round trip each to set up an
              account once. */}
          <form onSubmit={handleSaveKeys} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
            <KeyField
              id="settings-tcg-api-key" label={t('settings.apiKeyTitle')} hint={t('settings.apiKeyIntro')}
              link="https://dev.pokemontcg.io" linkLabel={t('settings.apiKeyGetOne')}
              configured={!!user?.has_tcg_api_key} onClear={() => handleClearKey('tcg_api_key')}
              value={tcgApiKey} onChange={setTcgApiKey} disabled={keysLoading} t={t}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            />
            <KeyField
              id="settings-psa-token" label={t('settings.psaTokenTitle')} hint={t('settings.psaTokenIntro')}
              link="https://www.psacard.com/publicapi/documentation" linkLabel={t('settings.psaTokenGetOne')}
              configured={!!user?.has_psa_api_token} onClear={() => handleClearKey('psa_api_token')}
              value={psaToken} onChange={setPsaToken} disabled={keysLoading} t={t}
            />
            {/* Two services value a copy from its sales, each on its own key; the
                card popup asks the one picked here. PokemonPriceTracker stays the
                default, so an account that never picks keeps what it had. */}
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="settings-graded-source">{t('settings.gradedSourceTitle')}</label>
              <select
                id="settings-graded-source"
                className="select-control"
                value={gradedProvider}
                onChange={(e) => handleGradedProvider(e.target.value)}
                disabled={keysLoading}
              >
                <option value="pokemonpricetracker">{t('settings.gradedSourcePpt')}</option>
                <option value="pokeinvest">{t('settings.gradedSourcePokeinvest')}</option>
              </select>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>
                {t('settings.gradedSourceHint')}
              </div>
            </div>
            <KeyField
              id="settings-graded-key" label={t('settings.gradedKeyTitle')} hint={t('settings.gradedKeyIntro')}
              link="https://www.pokemonpricetracker.com/api" linkLabel={t('settings.gradedKeyGetOne')}
              configured={!!user?.has_graded_price_api_key} onClear={() => handleClearKey('graded_price_api_key')}
              value={gradedKey} onChange={setGradedKey} disabled={keysLoading} t={t}
            />
            <KeyField
              id="settings-pokeinvest-key" label={t('settings.pokeinvestKeyTitle')} hint={t('settings.pokeinvestKeyIntro')}
              link="https://www.pokeinvest.io/data-api" linkLabel={t('settings.pokeinvestKeyGetOne')}
              configured={!!user?.has_pokeinvest_api_key} onClear={() => handleClearKey('pokeinvest_api_key')}
              value={pokeinvestKey} onChange={setPokeinvestKey} disabled={keysLoading} t={t}
            />

            <button
              type="submit"
              className="btn btn-primary"
              disabled={keysLoading || !Object.keys(typedKeys).length}
              style={{ padding: '0.6rem 1.2rem', alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
            >
              {keysLoading ? (
                <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div>
              ) : t('settings.saveKeys')}
            </button>
          </form>

          {/* The one key that points the other way: not a credential Bindarr uses
              to reach a service, but one something else uses to read Bindarr. The
              server keeps only its hash, so it is shown once, right after it is
              made, from this component's state -- never from the user object App
              keeps in localStorage. Lost, it is replaced, not recovered. */}
          {!deviceMode && (
            <div style={{ borderTop: '1px solid var(--border-glass)', paddingTop: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="settings-access-key">{t('settings.accessTitle')}</label>
                {accessKey ? (
                  <>
                    <input
                      id="settings-access-key"
                      type="text"
                      readOnly
                      className="input-control"
                      value={accessKey}
                      onClick={(e) => e.target.select()}
                      aria-describedby="settings-access-key-once"
                      style={{ fontFamily: 'monospace', width: '100%' }}
                    />
                    <div id="settings-access-key-once" role="status" style={{ fontSize: '0.75rem', color: 'var(--accent-red)', marginTop: '0.35rem', lineHeight: 1.45 }}>
                      {t('settings.accessShownOnce')}
                    </div>
                  </>
                ) : (
                  <div id="settings-access-key" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                    {t(hasAccessKey ? 'settings.accessIsSet' : 'settings.accessNone')}
                  </div>
                )}
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>
                  {t('settings.accessIntro')} {t('settings.accessNetWorth')}
                </div>
                <pre style={{ margin: '0.4rem 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontFamily: 'monospace', fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                  {`curl -H "Authorization: Bearer ${accessKey || '<key>'}" ${origin}/api/stats/networth`}
                </pre>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={accessKeyLoading}
                  onClick={() => handleAccessKey('create')}
                  style={{ padding: '0.5rem 1rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                >
                  {accessKeyLoading ? (
                    <div className="spinner" style={{ width: '14px', height: '14px', margin: 0, borderWidth: '2px' }}></div>
                  ) : t(hasAccessKey ? 'settings.accessRotate' : 'settings.accessCreate')}
                </button>
                {hasAccessKey && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={accessKeyLoading}
                    onClick={() => handleAccessKey('revoke')}
                    style={{ padding: '0.5rem 1rem', fontSize: '0.8rem' }}
                  >
                    {t('settings.accessRevoke')}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sent by a server; a phone-only install has none to send them. */}
        {!deviceMode && <NotificationSettings isAdmin={user?.role === 'admin'} showToast={showToast} />}

        {/* Collection Backup & Data Options Panel */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
            <Database size={20} style={{ color: 'var(--accent-red)' }} />
            <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.backupTitle')}</h3>
          </div>

          <div style={{ background: 'rgba(255, 255, 255, 0.02)', border: '1px solid var(--border-glass)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
            {t('settings.backupHint')} {t('settings.fullBackupHint')}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="btn btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
            >
              <Download size={14} />
              <span>{t('settings.exportCsv')}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              className="btn btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
            >
              <Download size={14} />
              <span>{t('settings.exportJson')}</span>
            </button>
            <button
              type="button"
              onClick={handleFullBackup}
              className="btn btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
            >
              <Download size={14} />
              <span>{t('settings.exportFullBackup')}</span>
            </button>

            <label 
              className="btn btn-primary" 
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', cursor: 'pointer', margin: 0 }}
            >
              <Upload size={14} />
              <span>{t('settings.importBackup')}</span>
              <input
                type="file"
                accept=".json,.csv,.txt"
                onChange={handleImportFile}
                style={{ display: 'none' }}
              />
            </label>
            {/* A boxed Magic product, by name: MTGJSON's precon and Secret Lair lists. */}
            {preconGames().length > 0 && (
              <button
                type="button"
                onClick={() => setShowPrecons(true)}
                className="btn btn-secondary"
                title={t('precon.hint')}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
              >
                <PackageOpen size={14} />
                <span>{t('precon.open')}</span>
              </button>
            )}
          </div>

          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>{t('importer.formatsHint')}</div>

          {/* Another app's layout: identical copies on one line, a Magic app given the
              Magic copies only (utils/csvExporters on the server). */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
            <label htmlFor="settings-export-app" style={{ fontSize: '0.85rem', fontWeight: 600 }}>{t('importer.exportFor')}</label>
            <select
              id="settings-export-app"
              className="select-control"
              value={exportApp}
              onChange={(e) => setExportApp(e.target.value)}
              style={{ flex: '0 1 14rem' }}
            >
              {EXPORT_APPS.map(app => (
                <option key={app.id} value={app.id}>{app.magicOnly ? t('importer.magicOnlyApp', { app: app.name }) : app.name}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleExport('csv', exportApp)}
              className="btn btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}
            >
              <Download size={14} />
              <span>{t('importer.exportDownload')}</span>
            </button>
          </div>
        </div>

        {/* Valuation: how copies are valued, saved on the account. */}
        <ValuationSettings user={user} onUpdateUser={onUpdateUser} showToast={showToast} onChanged={dataChanged} />

        {/* Preferences Panel */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
            <SlidersHorizontal size={20} style={{ color: 'var(--accent-yellow)' }} />
            <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('prefs.title')}</h3>
          </div>

          {!deviceMode && user?.ui_prefs !== undefined && (
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('prefs.syncHint')}</div>
          )}

          {/* Interface language. The picker only appears once a second locale file
              exists to switch to — dropping one into src/locales is what makes it
              appear — but the call for translators shows either way, since with
              English alone there is nothing else to advertise it.
              This is not the card language: that is picked per card on entry. */}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor={LOCALES.length > 1 ? 'settings-ui-lang' : undefined}>{t('prefs.language')}</label>
            {LOCALES.length > 1 ? (
              <>
                <select
                  id="settings-ui-lang"
                  className="select-control"
                  value={locale}
                  onChange={(e) => setLocale(e.target.value)}
                >
                  {LOCALES.map(code => (
                    <option key={code} value={code}>{localeName(code)}</option>
                  ))}
                </select>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
                  {t('prefs.languageHint')}
                </div>
              </>
            ) : (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                {t('prefs.languageOnlyEnglish')}
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem', marginTop: '0.5rem' }}>
              <Languages size={13} style={{ color: 'var(--accent-yellow)', flexShrink: 0 }} />
              <span style={{ color: 'var(--text-secondary)' }}>
                {t('prefs.translateCta')}{' '}
                <a
                  href={`${REPO_URL}/blob/main/docs/TRANSLATING.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--accent-yellow)', fontWeight: 600 }}
                >
                  {t('prefs.translateCtaLink')}
                </a>
              </span>
            </div>
          </div>

          <NavTabsSettings user={user} onUpdateUser={onUpdateUser} showToast={showToast} />

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="settings-theme">{t('prefs.theme')}</label>
            <select
              id="settings-theme"
              className="select-control"
              value={theme}
              onChange={(e) => {
                const val = e.target.value;
                setTheme(val);
                localStorage.setItem('theme', val);
                document.documentElement.setAttribute('data-theme', val);
                showToast(t('prefs.themeSet', { theme: t(`theme.${val}`) }));
              }}
            >
              <option value="dark">{t('theme.dark')}</option>
              <option value="light">{t('theme.light')}</option>
              <option value="pokemon">{t('theme.pokemon')}</option>
              <option value="mtg">{t('theme.mtg')}</option>
              <option value="lorcana">{t('theme.lorcana')}</option>
              <option value="lcars">{t('theme.lcars')}</option>
            </select>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
              {t('prefs.themeHint')}
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="settings-currency">{t('prefs.currency')}</label>
            <select
              id="settings-currency"
              className="select-control"
              value={currency}
              onChange={(e) => {
                const val = e.target.value;
                setCurrencyState(val);
                setCurrency(val);
                showToast(t('prefs.currencySet', { currency: val }));
                saveToAccount('currency');
              }}
            >
              {CURRENCIES.map(c => (
                <option key={c.code} value={c.code}>{c.label}</option>
              ))}
            </select>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
              {t('prefs.currencyHint')}
            </div>
          </div>

          {/* Games shown. Hiding a game removes its tabs, filters and cards from
              the UI; only offered while more than one game exists to hide. */}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>{t('prefs.gamesShown')}</label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {GAMES.map(({ value, label }) => {
                const on = shownGames.includes(value);
                const isLast = on && shownGames.length === 1;
                return (
                  <label
                    key={value}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '0.6rem', margin: 0,
                      background: 'rgba(255,255,255,0.01)', padding: '0.6rem 0.8rem',
                      borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)',
                      cursor: isLast ? 'not-allowed' : 'pointer', opacity: isLast ? 0.7 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={isLast}
                      onChange={(e) => {
                        if (!setGameEnabled(value, e.target.checked)) {
                          showToast(t('prefs.lastGameKept'));
                          return;
                        }
                        const next = enabledGames();
                        setShownGames(next);
                        // A hidden game can't stay the default the other views open on.
                        setDefaultGameValue(defaultGame());
                        showToast(t(e.target.checked ? 'prefs.gameShown' : 'prefs.gameHidden', { game: label }));
                        saveToAccount('hidden_games', 'shown_games');
                      }}
                      style={{ width: '16px', height: '16px', accentColor: 'var(--accent-red)' }}
                    />
                    <Layers size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    <span style={{ fontSize: '0.9rem', color: 'var(--text-strong)', fontWeight: 600 }}>{label}</span>
                  </label>
                );
              })}
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
              {t('prefs.gamesShownHint')}
            </div>
          </div>

          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="settings-default-game">{t('prefs.defaultGame')}</label>
            <select
              id="settings-default-game"
              className="select-control"
              value={defaultGameValue}
              disabled={shownGames.length === 1}
              onChange={(e) => {
                const val = e.target.value;
                setDefaultGameValue(val);
                localStorage.setItem('default_game', val);
                // Game names are brands, so they come from GAMES rather than the
                // locale file — nobody translates "Magic: The Gathering".
                showToast(t('prefs.defaultGameSet', { game: GAMES.find(g => g.value === val)?.label || val }));
                saveToAccount('default_game');
              }}
            >
              {gameOptions().map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
              {t(shownGames.length === 1 ? 'prefs.defaultGameHintSingle' : 'prefs.defaultGameHint')}
            </div>
          </div>
        </div>

        {/* About / version */}
        <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
            <Info size={20} style={{ color: 'var(--accent-yellow)' }} />
            <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.aboutTitle')}</h3>
          </div>
          {/* Riot requires this notice wherever Riftbound content is enabled. */}
          {isGameEnabled('riftbound') && <RiotNotice style={{ margin: 0 }} />}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', background: 'rgba(255,255,255,0.01)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
            <div>
              <div style={{ fontWeight: 700, color: 'var(--text-strong)', fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span>{shownVersion ? `Bindarr v${shownVersion}` : t('settings.versionUnknown')}</span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  title={t('settings.copyVersionHint')}
                  onClick={() => {
                    const text = `Bindarr app v${shownVersion || 'unknown'} | server v${versionInfo?.version || (backendReachable ? 'unknown' : 'unreachable')} | ${navigator.platform || 'unknown'} | ${navigator.userAgent}`;
                    navigator.clipboard?.writeText(text)
                      .then(() => showToast(t('settings.versionCopied')))
                      .catch(() => showToast(t('settings.errCopyShort')));
                  }}
                  style={{ padding: '0.15rem 0.45rem', fontSize: '0.7rem' }}
                >
                  <Clipboard size={12} /> {t('settings.copy')}
                </button>
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {isDemo
                  ? t('settings.updateDemo')
                  : !backendReachable
                  ? t('settings.updateUnreachable')
                  : versionInfo?.check_failed
                    ? t('settings.updateGithubFailed')
                    : versionInfo?.update_available
                      ? t('settings.updateAvailable', { version: versionInfo.latest })
                      : versionInfo?.latest
                        ? t('settings.updateRunningLatest')
                        : t('settings.updateOnDemand')}
              </div>
              {versionSkew && (
                <div style={{ fontSize: '0.75rem', color: 'var(--accent-yellow)', marginTop: '0.25rem' }}>
                  {t('settings.versionSkew', { version: versionSkew })}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {/* The demo answers /api from static fixtures, so a "check" would
                  report "you're up to date" without having checked anything. */}
              <button type="button" className="btn btn-secondary" onClick={handleCheckUpdate} disabled={checkingUpdate || isDemo}>
                <RefreshCw size={16} className={checkingUpdate ? 'spin-animation' : ''} />
                {t(checkingUpdate ? 'settings.checking' : 'settings.checkForUpdates')}
              </button>
              {versionInfo?.update_available && (
                <a
                  className="btn btn-primary"
                  href={versionInfo.release_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: 'none' }}
                >
                  <Download size={16} />
                  {t('settings.getVersion', { version: versionInfo.latest })}
                </a>
              )}
            </div>
          </div>

          {/* Support links. Each opens GitHub's own compose page in a new tab —
              prefilled, never submitted, so nothing is posted without the user
              reading it and pressing the button on GitHub. */}
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '0.5rem' }}>
              {t('settings.getInvolvedTitle')}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <a className="btn btn-secondary" href={bugReportUrl()} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                <Bug size={16} /> {t('settings.reportBug')}
              </a>
              <a className="btn btn-secondary" href={featureRequestUrl()} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                <Lightbulb size={16} /> {t('settings.requestFeature')}
              </a>
              <a className="btn btn-secondary" href={`${REPO_URL}/blob/main/docs/TRANSLATING.md`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                <Languages size={16} /> {t('settings.helpTranslate')}
              </a>
              <a className="btn btn-secondary" href={`${REPO_URL}/issues`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                <MessagesSquare size={16} /> {t('settings.browseIssues')}
              </a>
              <a className="btn btn-secondary" href={`${REPO_URL}/releases`} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                <ScrollText size={16} /> {t('settings.changelog')}
              </a>
              <a className="btn btn-secondary" href={REPO_URL} target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none' }}>
                <GithubIcon size={16} /> {t('settings.source')}
              </a>
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.5rem', lineHeight: 1.4 }}>
              {t('settings.reportNote')}
            </div>
          </div>

          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
            {t('settings.updateChecksNote')}{' '}
            <a href={versionInfo?.releases_url || `${REPO_URL}/releases`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-yellow)' }}>
              thenotoriousJeremy/bindarr
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(Settings);
