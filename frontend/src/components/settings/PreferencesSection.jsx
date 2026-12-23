import { useState, useEffect, useRef } from 'react';
import { SlidersHorizontal, Languages } from 'lucide-react';
import { CURRENCIES, getCurrency, setCurrency } from '../../utils/formatPrice';
import { saveUiPrefs, storedPrefs } from '../../utils/uiPrefs';
import { LOCALES, localeName, useT } from '../../utils/i18n';
import { apiErrorText } from '../../utils/apiError';
import { REPO_URL } from '../../utils/repo';
import GameChoices from '../GameChoices';
import NavTabsSettings from '../NavTabsSettings';

// Language, nav bar, theme, currency and games, one block each below. theme belongs to
// Settings, because the share links carry it too.
export default function PreferencesSection({ user, onUpdateUser, showToast, deviceMode, theme, setTheme }) {
  const { locale, setLocale, t } = useT();
  const [currency, setCurrencyState] = useState(() => getCurrency());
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

  return (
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

      {/* Navigation bar */}
      <NavTabsSettings user={user} onUpdateUser={onUpdateUser} showToast={showToast} />

      {/* Theme */}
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

      {/* Currency */}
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

      {/* The games. Which of them the app opens in is not asked: the one used last. */}
      <div className="form-group" style={{ marginBottom: 0 }}>
        <label>{t('game.which')}</label>
        <GameChoices user={user} onUpdateUser={onUpdateUser} showToast={showToast} />
        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
          {t('game.whichKept')}
        </div>
      </div>
    </div>
  );
}
