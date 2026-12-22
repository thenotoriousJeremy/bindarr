import { useState, useEffect, useRef } from 'react';
import { SlidersHorizontal, Layers, Languages } from 'lucide-react';
import { GAMES, enabledGames, setGameEnabled, gameOptions, defaultGame } from '../../utils/games';
import { CURRENCIES, getCurrency, setCurrency } from '../../utils/formatPrice';
import { saveUiPrefs, storedPrefs } from '../../utils/uiPrefs';
import { LOCALES, localeName, useT } from '../../utils/i18n';
import { apiErrorText } from '../../utils/apiError';
import { REPO_URL } from '../../utils/repo';
import NavTabsSettings from '../NavTabsSettings';

// Language, nav bar, theme, currency and games, one block each below. theme and
// shownGames belong to Settings, because other sections are drawn from them too.
export default function PreferencesSection({ user, onUpdateUser, showToast, deviceMode, theme, setTheme, shownGames, setShownGames }) {
  const { locale, setLocale, t } = useT();
  const [currency, setCurrencyState] = useState(() => getCurrency());
  const [defaultGameValue, setDefaultGameValue] = useState(() => defaultGame());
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

      {/* Default game */}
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
  );
}
