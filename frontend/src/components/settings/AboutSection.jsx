import { useState, useEffect } from 'react';
import { Clipboard, RefreshCw, Download, Info, Bug, Lightbulb, MessagesSquare, ScrollText, Languages } from 'lucide-react';
import GithubIcon from '../GithubIcon';
import RiotNotice from '../RiotNotice';
import { useT } from '../../utils/i18n';
import { isGameEnabled } from '../../utils/games';
import { REPO_URL } from '../../utils/repo';
import { fetchJson } from '../../utils/request';

// Version, update check and the links to GitHub.
export default function AboutSection({ showToast }) {
  const { t } = useT();
  const [versionInfo, setVersionInfo] = useState(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [backendReachable, setBackendReachable] = useState(true);

  // The build stamps its own version in, so Settings can always state what it
  // is even with the backend down. The call below only adds the SERVER's
  // version (to catch a stale backend behind a fresh frontend) and powers the
  // update check — it is never what makes the version appear.
  const appVersion = import.meta.env.VITE_APP_VERSION || null;
  const isDemo = !!import.meta.env.VITE_DEMO;

  useEffect(() => {
    fetchJson('/api/settings/version')
      .then(({ data }) => { setVersionInfo(data); setBackendReachable(true); })
      .catch(() => setBackendReachable(false));
  }, []);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const { data } = await fetchJson('/api/settings/version?check=1');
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

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <Info size={20} style={{ color: 'var(--accent-yellow)' }} />
        <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('settings.aboutTitle')}</h3>
      </div>
      {/* Riot requires this notice wherever Riftbound content is enabled. */}
      {isGameEnabled('riftbound') && <RiotNotice style={{ margin: 0, fontSize: '0.75rem' }} />}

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
              style={{ padding: '0.15rem 0.45rem', fontSize: '0.75rem' }}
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
  );
}
