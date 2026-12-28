import { useEffect, useRef, useState } from 'react';
import { CURRENCIES, getCurrency, setCurrency } from '../../utils/formatPrice';
import { saveUiPrefs, storedPrefs } from '../../utils/uiPrefs';
import { useT } from '../../utils/i18n';
import { apiErrorText } from '../../utils/apiError';
import { collectionOf } from '../../utils/sharedCollection';
import ValuationSettings from '../ValuationSettings';

// Which currency prices are shown in, and how copies are valued.
export default function PricesSection({ user, onUpdateUser, showToast, onChanged }) {
  const { t } = useT();
  const [currency, setCurrencyState] = useState(() => getCurrency());
  // The newest stored user, for a save that answers after another change.
  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);
  // It is already in this browser, so a failed save keeps it here and only says so.
  const saveToAccount = (...keys) => {
    saveUiPrefs(user, storedPrefs(keys))
      .then(ui_prefs => { if (ui_prefs) onUpdateUser({ ...userRef.current, ui_prefs }); })
      .catch(err => showToast(apiErrorText(t, err.body, 'common.errSave'), { error: true }));
  };

  return (
    <>
      <div className="glass-panel look-panel">
        <h3>{t('panel.prices')}</h3>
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
      </div>
      {/* What the cards are worth is their owner's to say. */}
      {!collectionOf(user) && <ValuationSettings user={user} onUpdateUser={onUpdateUser} showToast={showToast} onChanged={onChanged} />}
    </>
  );
}
