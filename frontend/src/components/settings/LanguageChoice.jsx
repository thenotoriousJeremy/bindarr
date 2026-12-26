import { Languages } from 'lucide-react';
import { LOCALES, localeName, useT } from '../../utils/i18n';
import { REPO_URL } from '../../utils/repo';

// Interface language. The picker only appears once a second locale file
// exists to switch to — dropping one into src/locales is what makes it
// appear — but the call for translators shows either way, since with
// English alone there is nothing else to advertise it.
// This is not the card language: that is picked per card on entry.
export default function LanguageChoice() {
  const { locale, setLocale, t } = useT();
  return (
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
          {t('prefs.translateCta')}{' · '}
          <a
            href={`${REPO_URL}/blob/main/docs/TRANSLATING.md`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: 'var(--accent-yellow)', fontWeight: 600 }}
          >
            {t('settings.helpTranslate')}
          </a>
        </span>
      </div>
    </div>
  );
}
