import { useEffect, useState } from 'react';
import { ArrowUpRight, Bug, ChevronRight, Download, Gift, Keyboard, Languages, RefreshCw, Sparkles } from 'lucide-react';
import LegalLinks from '../LegalLinks';
import RiotNotice from '../RiotNotice';
import { isNative } from '../../apiBase';
import { isGameEnabled } from '../../utils/games';
import { LOCALES, useT } from '../../utils/i18n';
import { REPO_URL, issueUrl } from '../../utils/repo';
import { copyText } from '../../utils/clipboard';
import { fetchJson } from '../../utils/request';
import { usePhone } from '../../utils/useMediaQuery';
import { newsWaiting } from '../../utils/whatsNew';

const DEMO = !!import.meta.env.VITE_DEMO;
// The build's own, so it is known with the server down too.
const APP_VERSION = import.meta.env.VITE_APP_VERSION || null;

// A row that leads on: to another page of the dialog, or to GitHub.
function Row({ Icon, label, hint, side, href, onClick }) {
  const inside = (
    <>
      <Icon size={18} aria-hidden="true" />
      <span className="account-row-name">{label}{hint && <small>{hint}</small>}</span>
      {side && <span className="account-row-note">{side}</span>}
      {href ? <ArrowUpRight size={18} aria-hidden="true" /> : <ChevronRight size={18} aria-hidden="true" />}
    </>
  );
  return href
    ? <a className="account-row" href={href} target="_blank" rel="noopener noreferrer">{inside}</a>
    : <button type="button" className="account-row" onClick={onClick}>{inside}</button>;
}

// Which version this is and, asked for, whether there is a newer one. The server's is
// told apart from the app's: an app newer than its server is a half-finished update, and
// what then goes wrong looks like faults of the app.
function useVersion(showToast) {
  const { t } = useT();
  const [server, setServer] = useState(null);
  const [reachable, setReachable] = useState(true);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    fetchJson('/api/settings/version').then(({ data }) => setServer(data)).catch(() => setReachable(false));
  }, []);

  const check = async () => {
    setChecking(true);
    try {
      const { data } = await fetchJson('/api/settings/version?check=1');
      setServer(data);
      setReachable(true);
      showToast(data.check_failed ? t('settings.updateGithubFailed') : data.update_available ? t('settings.updateAvailable', { version: data.latest }) : t('settings.updateRunningLatest'));
    } catch (err) {
      console.error(err);
      setReachable(false);
      showToast(t('common.errBackend'));
    } finally {
      setChecking(false);
    }
  };

  const version = APP_VERSION || server?.version || null;
  return {
    version, server, checking, check,
    serverVersion: server?.version || (reachable ? 'unknown' : 'unreachable'),
    behind: APP_VERSION && server?.version && APP_VERSION !== server.version ? server.version : null,
    says: DEMO ? t('settings.updateDemo')
      : !reachable ? t('common.errBackend')
        : server?.check_failed ? t('settings.updateGithubFailed')
          : server?.update_available ? t('settings.updateAvailable', { version: server.latest })
            : server?.latest ? t('settings.updateRunningLatest') : t('settings.updateOnDemand'),
  };
}

// A report with what it otherwise takes three questions to find out: the surroundings,
// nothing of the collection. GitHub shows it, and the person sends it there.
const bugReport = ({ version, serverVersion }) => issueUrl({
  labels: 'bug',
  title: '[Bug] ',
  body: [
    '### What happened?', '', '',
    '### What did you expect?', '', '',
    '### Steps to reproduce', '1. ', '2. ', '',
    '### Environment',
    `- Bindarr (app): ${version || 'unknown'}`,
    `- Bindarr (server): ${serverVersion}`,
    `- Platform: ${navigator.platform || 'unknown'}`,
    `- Browser: ${navigator.userAgent}`,
    `- Screen: ${window.screen?.width}x${window.screen?.height}`,
    '',
    '<!-- Screenshots help. Leave out anything private. -->',
  ].join('\n'),
});

export default function About({ onPage, showToast }) {
  const { t } = useT();
  const phone = usePhone();
  const about = useVersion(showToast);
  const { version, server, serverVersion } = about;

  const copyDetails = () => {
    const text = `Bindarr app v${version || 'unknown'} | server v${serverVersion} | ${navigator.platform || 'unknown'} | ${navigator.userAgent}`;
    copyText(text).then(ok => (ok ? showToast(t('lists.copied')) : showToast(t('lists.errCopy'), { error: true })));
  };

  return (
    <>
      <div className="help-rows">
        {!phone && <Row Icon={Keyboard} label={t('help.shortcuts')} side={<kbd>?</kbd>} onClick={() => onPage('keys')} />}
        <Row Icon={Gift} label={t('news.title')} hint={t('news.hint')} side={newsWaiting() && <i className="news-dot" aria-label={t('news.dot')} role="img" />} onClick={() => onPage('news')} />
        <Row Icon={Bug} label={t('help.wrong')} hint={t('help.wrongHint')} href={bugReport(about)} />
        <Row Icon={Sparkles} label={t('help.idea')} hint={t('help.ideaHint')} href={`${REPO_URL}/issues?q=${encodeURIComponent('is:issue label:enhancement')}`} />
        <Row Icon={Languages} label={t('settings.helpTranslate')} hint={t('help.languages', { count: LOCALES.length })} href={`${REPO_URL}/blob/main/docs/TRANSLATING.md`} />
      </div>
      <div className="help-version">
        <div>
          <b>{version ? `Bindarr ${version}` : t('settings.versionUnknown')}</b>
          {!isNative && <small>{about.says}</small>}
          {about.behind && <small className="help-behind">{t('settings.versionSkew', { version: about.behind })}</small>}
        </div>
        {/* The phone apps are updated by the store they came from, and a store takes no
            app that offers its own. */}
        {isNative ? null : server?.update_available ? (
          <a className="btn btn-primary" href={server.release_url} target="_blank" rel="noopener noreferrer"><Download size={16} aria-hidden="true" /> {t('settings.getVersion', { version: server.latest })}</a>
        ) : (
          // The demo's answers are made up: it would say "the latest" without having looked.
          <button type="button" className="btn btn-secondary" onClick={about.check} disabled={about.checking || DEMO}>
            <RefreshCw size={16} className={about.checking ? 'spin-animation' : ''} aria-hidden="true" /> {t(about.checking ? 'settings.checking' : 'settings.checkForUpdates')}
          </button>
        )}
      </div>
      <p className="help-links">
        <button type="button" className="finder-link" onClick={copyDetails} title={t('settings.copyVersionHint')}>{t('help.copyDetails')}</button>
        <a className="finder-link" href={isNative ? `${REPO_URL}/blob/main/CHANGELOG.md` : server?.releases_url || `${REPO_URL}/releases`} target="_blank" rel="noopener noreferrer">{t('settings.changelog')}</a>
        <a className="finder-link" href={REPO_URL} target="_blank" rel="noopener noreferrer">{t('settings.source')}</a>
        <LegalLinks contact />
      </p>
      {/* Riot requires this notice wherever Riftbound content is enabled. */}
      {isGameEnabled('riftbound') && <RiotNotice style={{ margin: 0, fontSize: '0.75rem' }} />}
    </>
  );
}
