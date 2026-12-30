import { useState, useEffect, useLayoutEffect, useRef, Suspense } from 'react';
import LegalLinks from './LegalLinks';
import { User, Lock, ArrowRight, Eye, EyeOff, Server, Shield, Smartphone, KeyRound } from 'lucide-react';
import { isNative, canRunOnDevice, getServerUrl, setServerUrl, setDeviceMode } from '../apiBase';
import { useT } from '../utils/i18n';
import { apiErrorText } from '../utils/apiError';
import { getOrCreateVerifier, challengeFor } from '../utils/nativeOidc';
import Logo from './Logo';
import { oidcErrorKey } from '../utils/oidcErrors';
import { lazyWithReload } from '../utils/lazyWithReload';
import { useStableCallback } from '../utils/useStableCallback';

const FriendLinkNotice = lazyWithReload(() => import('./friends/FriendLinkNotice'));

// Must match OWNER_USERNAME in backend/src/routes/auth.js — the bootstrap route
// ignores whatever username is posted and always creates `admin`.
const OWNER_USERNAME = 'admin';

// SSO error codes in ?oidc_error= map to messages in utils/oidcErrors.js.

// The setup code the server asks for (backend routes/auth.js "Claiming a fresh
// install"), refused with one of these codes.
const SETUP_CODE_ERRORS = {
  setup_code_required: 'login.setupCodeMissing',
  setup_code_invalid: 'login.setupCodeInvalid',
};

// [major, minor] of a version string, or null.
function minorVersion(version) {
  const m = /^v?(\d+)\.(\d+)/.exec(String(version || ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

// Whether a server is older than this app, by major.minor. A server that does not
// say (null) predates the release that started saying, so it is older too.
function serverIsOlder(serverVersion, appVersion) {
  const app = minorVersion(appVersion);
  if (!app) return false;
  const server = minorVersion(serverVersion);
  if (!server) return true;
  return server[0] < app[0] || (server[0] === app[0] && server[1] < app[1]);
}

// Set while the page is loaded again to open the demo or the collection on the device.
const OPEN_NEXT_KEY = 'bindarr_open_next';

const APP_VERSION = import.meta.env.VITE_APP_VERSION || '';

function Login({ onLoginSuccess }) {
  const { t } = useT();
  // The app either signs in to a server or runs Bindarr on the phone itself
  // (device mode, see apiBase.js). The web build is always served by a server.
  const [target, setTarget] = useState('server');
  const [isRegister, setIsRegister] = useState(false);
  // Native app connects to the user's own self-hosted instance; web is same-origin.
  const [server, setServer] = useState(getServerUrl());
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // A string, or { key } for a message worded at render time (the SSO return's
  // code is read before the locale has necessarily loaded).
  const [error, setError] = useState(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const oidcErr = params.get('oidc_error');
      if (oidcErr) {
        // Clean URL parameter without reloading
        window.history.replaceState({}, document.title, window.location.pathname);
        return { key: oidcErrorKey(oidcErr) };
      }
    } catch { /* ignore */ }
    return '';
  });
  const [loading, setLoading] = useState(false);
  // Whether open self-registration is allowed (invite-only by default). Drives
  // whether the Sign Up option is shown at all.
  const [registrationEnabled, setRegistrationEnabled] = useState(false);
  // A server with no accounts at all: the form creates the owner account instead
  // of signing in, so nobody has to dig a generated password out of the logs.
  const [setupRequired, setSetupRequired] = useState(false);
  // ...and, unless this browser is on the server's own machine, asks for the
  // one-time setup code the server printed to its log.
  const [setupCodeRequired, setSetupCodeRequired] = useState(false);
  const [setupCode, setSetupCode] = useState('');
  // Native only: the server is older than this app (its version, or '' when it is
  // too old to say), so some of the app's features will not work against it.
  const [olderServer, setOlderServer] = useState(null);
  // OIDC / SSO status
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [oidcProviderName, setOidcProviderName] = useState('Single Sign-On');
  // Native only: the S256 challenge for this device's pending SSO verifier. The
  // login opens in the system browser and comes back through bindarr://oidc,
  // where App.jsx redeems the one-time code with the verifier (utils/nativeOidc).
  const [oidcChallenge, setOidcChallenge] = useState('');

  // Being on this screen means nothing is signed in, so no backend is chosen yet.
  // Declared first so it runs before the config fetch below: a device mode left
  // selected by an earlier session would otherwise answer that fetch, and the
  // server login after it, from the on-device database.
  // Unless this page was loaded again to open one (openDevice below): then it goes on.
  // Before the screen is drawn, not after: "Try the demo" pressed in between was undone.
  const goingOn = useRef(false);
  const chooseNothing = useStableCallback(() => {
    if (goingOn.current) return;
    setDeviceMode(false);
    const next = sessionStorage.getItem(OPEN_NEXT_KEY);
    sessionStorage.removeItem(OPEN_NEXT_KEY);
    if (!next || !canRunOnDevice) return;
    goingOn.current = true;
    openDevice({ demo: next === 'demo' });
  });
  useLayoutEffect(() => { chooseNothing(); }, [chooseNothing]);

  useEffect(() => {
    if (!isNative || !oidcEnabled) return;
    let cancelled = false;
    challengeFor(getOrCreateVerifier())
      .then(c => { if (!cancelled) setOidcChallenge(c); })
      .catch(err => console.error('Could not prepare SSO challenge:', err));
    return () => { cancelled = true; };
  }, [oidcEnabled]);

  // Web: same-origin, and the callback lands back on this page. Native: the
  // user's own server, flagged so its callback returns to the app instead.
  const oidcHref = !isNative ? '/api/auth/oidc/login'
    : server && oidcChallenge
      ? `${server.replace(/\/+$/, '')}/api/auth/oidc/login?client=native&challenge=${oidcChallenge}`
      : undefined;

  useEffect(() => {
    if (isNative && !server) return; // wait until user sets their server URL
    let cancelled = false, tries = 0;
    // Cold start on native: the WebView renders before the CapacitorHttp bridge /
    // network is ready, so this fetch can fail and the Sign Up button would stay
    // hidden forever. Retry on failure (a real 200 {registrationEnabled:false}
    // stops immediately) and refetch on resume so the button self-heals.
    const load = () => {
      fetch('/api/auth/config')
        .then(res => res.ok ? res.json() : Promise.reject(new Error('config unreachable')))
        .then(data => {
          if (cancelled) return;
          setRegistrationEnabled(!!data.registrationEnabled);
          setSetupRequired(!!data.setupRequired);
          setSetupCodeRequired(!!data.setupCodeRequired);
          // Store apps update themselves and self-hosted servers do not: say so
          // here rather than let the app meet 404s later. Not a block — most of
          // the app still works against an older server.
          setOlderServer(isNative && serverIsOlder(data.version, APP_VERSION) ? (data.version || '') : null);
          setOidcEnabled(!!data.oidcEnabled);
          if (data.oidcProviderName) setOidcProviderName(data.oidcProviderName);
          // The owner account's name is the server's to decide, not the
          // visitor's — see the bootstrap route. Shown read-only rather than
          // hidden, because it is the name they will log in with next time.
          if (data.setupRequired) setUsername(OWNER_USERNAME);
        })
        .catch(() => { if (!cancelled && tries++ < 5) setTimeout(load, 1500); });
    };
    // Debounce so a freshly-typed server address is checked once it settles,
    // not against every half-typed URL keystroke.
    const debounce = setTimeout(load, server ? 400 : 0);
    const onVis = () => { if (document.visibilityState === 'visible') { tries = 0; load(); } };
    document.addEventListener('visibilitychange', onVis);
    return () => { cancelled = true; clearTimeout(debounce); document.removeEventListener('visibilitychange', onVis); };
  }, [server]);

  // Creating an account (first-run owner, or self-registration) asks for the
  // password twice and validates it; signing in does neither.
  const creating = isRegister || setupRequired;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    // Browser password managers parse the form when the submit lands, and they
    // need to find an <input type="password"> to offer to save anything. Someone
    // who left "show password" on would otherwise submit a plain text field and
    // never get the save prompt — so the reveal always closes on submit.
    setShowPassword(false);

    if (isNative && !server) {
      setError(t('login.errServerFirst'));
      return;
    }

    setLoading(true);

    if (creating) {
      if (username.length < 3) {
        setError(t('login.errUsernameShort', { count: 3 }));
        setLoading(false);
        return;
      }
      if (password.length < 8) {
        setError(t('login.errPasswordShort', { count: 8 }));
        setLoading(false);
        return;
      }
      if (password !== confirmPassword) {
        setError(t('login.errPasswordMismatch'));
        setLoading(false);
        return;
      }
    }
    if (setupRequired && setupCodeRequired && !setupCode.trim()) {
      setError(t('login.setupCodeMissing'));
      setLoading(false);
      return;
    }

    const endpoint = setupRequired ? '/api/auth/bootstrap'
      : isRegister ? '/api/auth/register'
        : '/api/auth/login';

    try {
      // What the browser says when this fails, or when a proxy answers with its own page,
      // means nothing to anyone, so both are put in words here.
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(setupRequired && setupCodeRequired ? { username, password, setup_code: setupCode } : { username, password })
      }).catch((err) => { console.error(err); throw new Error(t('common.errBackend')); });

      const data = await response.json().catch(() => null);
      if (!data) throw new Error(t('login.errBadAnswer', { status: response.status }));
      if (!response.ok) {
        // The server can only tell now, from what the browser sends with this request.
        if (SETUP_CODE_ERRORS[data?.code]) setSetupCodeRequired(true);
        throw new Error(SETUP_CODE_ERRORS[data?.code] ? t(SETUP_CODE_ERRORS[data.code]) : apiErrorText(t, data, 'login.errFailed'));
      }

      onLoginSuccess(data.token, data.user);
    } catch (err) {
      console.error(err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Device mode has no account to sign in to: opening the on-device database
  // creates the phone's owner and session on first run and finds them after.
  const openDevice = async ({ demo = false } = {}) => {
    setError('');
    setLoading(true);
    setDeviceMode(true, { demo });
    try {
      const { startDevice, needsReload } = await import('../device/runtime.js');
      if (needsReload()) {
        // This page has the other database open: the next one goes on from here.
        sessionStorage.setItem(OPEN_NEXT_KEY, demo ? 'demo' : 'device');
        window.location.reload();
        return;
      }
      const { token } = await startDevice();
      const response = await fetch('/api/auth/me');
      const data = await response.json();
      if (!response.ok || !data.user) throw new Error(data.error || response.statusText);
      onLoginSuccess(token, data.user);
    } catch (err) {
      console.error('Device mode failed to start:', err);
      setDeviceMode(false);
      setError(t('login.errDevice', { message: err.message || String(err) }));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: '100vh',
      boxSizing: 'border-box',
      padding: 'calc(1rem + max(env(safe-area-inset-top, 0px), var(--sat, 0px))) 1rem calc(1rem + max(env(safe-area-inset-bottom, 0px), var(--sab, 0px))) 1rem'
    }}>
      <div className="glass-panel" style={{
        maxWidth: '420px',
        width: '100%',
        padding: '2.5rem 2rem',
        boxShadow: 'var(--shadow-glow)'
      }}>
        {/* Logo/Icon */}
        <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
          <div style={{ width: '84px', height: '84px', margin: '0 auto 1rem auto' }}>
            <Logo />
          </div>
          <h2 style={{ fontSize: '1.8rem', color: 'var(--text-strong)' }}>
            Bindarr
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.25rem' }}>
            {t(target === 'device' ? 'login.taglineDevice' : setupRequired ? 'login.setupTagline' : isRegister ? 'login.taglineRegister' : 'login.taglineLogin')}
          </p>
        </div>

        {canRunOnDevice && (
          <div className="sub-nav-tabs" role="tablist" aria-label={t('login.targetLabel')} style={{ marginBottom: '1.5rem' }}>
            <button
              type="button"
              role="tab"
              aria-selected={target === 'server'}
              className={`sub-nav-tab ${target === 'server' ? 'active' : ''}`}
              onClick={() => { setTarget('server'); setError(''); }}
              disabled={loading}
            >
              <Server size={16} />
              <span>{t('login.targetServer')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={target === 'device'}
              className={`sub-nav-tab ${target === 'device' ? 'active' : ''}`}
              onClick={() => { setTarget('device'); setError(''); }}
              disabled={loading}
            >
              <Smartphone size={16} />
              <span>{t('login.targetDevice')}</span>
            </button>
          </div>
        )}

        {/^#bindarr1\./.test(window.location.hash) && <Suspense fallback={null}><FriendLinkNotice /></Suspense>}

        {target === 'server' && setupRequired && (
          <div style={{
            padding: '0.75rem 1rem',
            marginBottom: '1.5rem',
            borderLeft: '3px solid var(--accent-blue)',
            background: 'var(--surface-1)',
            borderRadius: 'var(--radius-sm)',
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
            lineHeight: 1.5
          }}>
            {t('login.setupNote')}
          </div>
        )}

        {target === 'server' && olderServer !== null && (
          <div role="status" style={{
            padding: '0.75rem 1rem',
            marginBottom: '1.5rem',
            borderLeft: '3px solid var(--text-muted)',
            background: 'var(--surface-1)',
            borderRadius: 'var(--radius-sm)',
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
            lineHeight: 1.5
          }}>
            {olderServer
              ? t('login.serverOlder', { server: olderServer, app: APP_VERSION })
              : t('login.serverOlderUnknown', { app: APP_VERSION })}
          </div>
        )}

        {error && (
          <div role="alert" className="glass-panel" style={{
            padding: '0.75rem 1rem',
            borderLeft: '3px solid var(--accent-red)',
            backgroundColor: 'rgba(239, 68, 68, 0.1)',
            color: 'var(--accent-red)',
            fontSize: '0.85rem',
            marginBottom: '1.5rem',
            borderRadius: 'var(--radius-sm)'
          }}>
            {typeof error === 'string' ? error : t(error.key)}
          </div>
        )}

        {target === 'server' && oidcEnabled && !setupRequired && !isRegister && (
          <div style={{ marginBottom: '1.25rem' }}>
            <a
              href={oidcHref}
              aria-disabled={!oidcHref}
              className="btn"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.6rem',
                padding: '0.75rem 1rem',
                width: '100%',
                boxSizing: 'border-box',
                backgroundColor: 'var(--surface-2)',
                border: '1px solid rgba(255, 255, 255, 0.15)',
                color: 'var(--text-strong)',
                fontSize: '0.95rem',
                fontWeight: 600,
                borderRadius: 'var(--radius-sm)',
                textDecoration: 'none',
                transition: 'all 0.2s ease',
                cursor: 'pointer'
              }}
            >
              <Shield size={18} style={{ color: 'var(--accent-blue)' }} />
              <span>{t('login.oidcLogin', { provider: oidcProviderName })}</span>
            </a>

            <div style={{ display: 'flex', alignItems: 'center', margin: '1.25rem 0 0.25rem 0', gap: '0.75rem' }}>
              <div style={{ flex: 1, height: '1px', background: 'var(--surface-2)' }} />
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                {t('help.or')}
              </span>
              <div style={{ flex: 1, height: '1px', background: 'var(--surface-2)' }} />
            </div>
          </div>
        )}

        {target === 'device' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              <li>{t('login.deviceStays')}</li>
              <li>{t('login.deviceOnline')}</li>
              <li>{t('settings.deviceLimits')}</li>
            </ul>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => openDevice()}
              disabled={loading}
              style={{
                padding: '0.75rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                fontSize: '1rem',
                fontWeight: 700,
                boxShadow: 'var(--shadow-accent)'
              }}
            >
              {loading ? (
                <div className="spinner" style={{ width: '16px', height: '16px', margin: 0, borderWidth: '2px' }}></div>
              ) : (
                <>
                  <span>{t('login.deviceStart')}</span>
                  <ArrowRight size={16} />
                </>
              )}
            </button>
            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)', textAlign: 'center', lineHeight: 1.4 }}>
              {t('login.deviceSwitchLater')}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {isNative && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="login-server" style={{ fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('login.serverUrl')}</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="login-server"
                    type="url"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    className="input-control"
                    style={{ width: '100%', paddingLeft: '2.5rem' }}
                    placeholder="https://your-server.example.com"
                    value={server}
                    onChange={(e) => { setServer(e.target.value); setServerUrl(e.target.value); }}
                    required
                    disabled={loading}
                  />
                  <Server size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                </div>
              </div>
            )}

            {setupRequired && setupCodeRequired && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="login-setup-code" style={{ fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('login.setupCode')}</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="login-setup-code"
                    type="text"
                    name="setup-code"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    className="input-control"
                    style={{ width: '100%', paddingLeft: '2.5rem', fontFamily: 'monospace', letterSpacing: '0.08em' }}
                    placeholder="XXXX-XXXX-XXXX"
                    value={setupCode}
                    onChange={(e) => setSetupCode(e.target.value)}
                    required
                    readOnly={loading}
                    aria-describedby="login-setup-code-hint"
                  />
                  <KeyRound size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                </div>
                <div id="login-setup-code-hint" style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.35rem', lineHeight: 1.45 }}>
                  {t('login.setupCodeHint')}
                </div>
              </div>
            )}

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="login-username" style={{ fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('login.username')}</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="login-username"
                  type="text"
                  name="username"
                  autoComplete="username"
                  className="input-control"
                  style={{ width: '100%', paddingLeft: '2.5rem' }}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  // readOnly, never disabled: a disabled field is dropped from the
                  // form, so a password manager inspecting it mid-submit sees no
                  // username to save. Read-only still blocks typing.
                  readOnly={setupRequired || loading}
                />
                <User size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label htmlFor="login-password" style={{ fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('login.password')}</label>
              <div style={{ position: 'relative' }}>
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  autoComplete={creating ? 'new-password' : 'current-password'}
                  className="input-control"
                  style={{ width: '100%', paddingLeft: '2.5rem', paddingRight: '2.5rem' }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  readOnly={loading}
                />
                <Lock size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={t(showPassword ? 'login.hidePassword' : 'login.showPassword')}
                  style={{
                    position: 'absolute',
                    right: '0.75rem',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: '8px',
                    display: 'flex',
                    alignItems: 'center'
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {creating && (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor="login-confirm-password" style={{ fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('login.confirmPassword')}</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="login-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    name="confirm-password"
                    autoComplete="new-password"
                    className="input-control"
                    style={{ width: '100%', paddingLeft: '2.5rem' }}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    readOnly={loading}
                  />
                  <Lock size={16} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                </div>
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              style={{
                padding: '0.75rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                fontSize: '1rem',
                fontWeight: 700,
                boxShadow: 'var(--shadow-accent)'
              }}
              disabled={loading}
            >
              {loading ? (
                <div className="spinner" style={{ width: '16px', height: '16px', margin: 0, borderWidth: '2px' }}></div>
              ) : (
                <>
                  <span>{t(creating ? 'login.setupSubmit' : 'login.login')}</span>
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>
        )}

        {target === 'server' && registrationEnabled && !setupRequired && (
          <div style={{ textAlign: 'center', marginTop: '1.5rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            {t(isRegister ? 'login.haveAccount' : 'login.noAccount')}{' '}
            <button
              onClick={() => {
                setIsRegister(!isRegister);
                setError('');
                setPassword('');
                setConfirmPassword('');
              }}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--accent-blue)',
                fontWeight: 600,
                cursor: 'pointer',
                textDecoration: 'underline',
                padding: '0 2px'
              }}
              disabled={loading}
            >
              {t(isRegister ? 'login.login' : 'login.signUp')}
            </button>
          </div>
        )}

        {canRunOnDevice && (
          <p className="login-demo">
            <button type="button" onClick={() => openDevice({ demo: true })} disabled={loading}>{t('login.demoStart')}</button>
          </p>
        )}
        <p className="login-legal"><LegalLinks className="" contact /></p>
      </div>
    </div>
  );
}

export default Login;
