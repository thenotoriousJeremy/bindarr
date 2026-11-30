import { useId, useState } from 'react';
import { Scale, RotateCcw } from 'lucide-react';
import { useT } from '../utils/i18n';
import { apiErrorText } from '../utils/apiError';
import { sendJson } from '../utils/request';
import { conditionLabel } from '../utils/cardOptions';
import {
  DISCOUNTED_CONDITIONS, DEFAULT_PERCENT_BOXES, boxesChanged, percentBoxes, sharesFromBoxes, valuationSettings,
} from '../utils/valuation';

// Settings' Valuation section: how the account values its copies (shared/
// copyAttributes.mjs). By condition, a played copy is worth a share of the Near
// Mint price every card site quotes, shown here as how much less it is worth; and
// a copy added without a price paid can be given that day's value. Saved on the
// account (PUT /api/auth/settings), so every total on every device follows.
//
// onChanged: the values every other screen shows have moved, so they refetch.
export default function ValuationSettings({ user, onUpdateUser, showToast, onChanged }) {
  const { t } = useT();
  const id = useId();
  const saved = valuationSettings(user);
  const [boxes, setBoxes] = useState(() => percentBoxes(saved.factors));
  const [saving, setSaving] = useState(false);
  // The boxes follow a save made elsewhere (another device, the reset) until
  // someone types in them.
  const savedKey = JSON.stringify(saved.factors);
  const [shownKey, setShownKey] = useState(savedKey);
  if (shownKey !== savedKey) {
    setShownKey(savedKey);
    setBoxes(percentBoxes(saved.factors));
  }

  const save = async (changes) => {
    setSaving(true);
    try {
      const { data } = await sendJson('/api/auth/settings', 'PUT', changes);
      if (data?.user) onUpdateUser(data.user);
      showToast(t('valuation.saved'));
      onChanged?.();
      return true;
    } catch (err) {
      showToast(apiErrorText(t, err?.body, 'valuation.errSave'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveShares = () => {
    const shares = sharesFromBoxes(boxes);
    if (!shares) {
      showToast(t('valuation.errPercent'));
      return;
    }
    save({ condition_factors: shares });
  };

  // Stored as nothing, which reads as the defaults. The boxes are put back here too:
  // when the saved shares were the defaults already, the answer changes nothing
  // that would redraw them.
  const reset = async () => {
    if (await save({ condition_factors: null })) setBoxes(DEFAULT_PERCENT_BOXES);
  };

  const changed = boxesChanged(boxes, saved.factors);
  const atDefaults = !boxesChanged(DEFAULT_PERCENT_BOXES, saved.factors) && !changed;

  return (
    <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', borderBottom: '1px solid var(--border-glass)', paddingBottom: '0.75rem' }}>
        <Scale size={20} style={{ color: 'var(--accent-yellow)' }} />
        <h3 style={{ color: 'var(--text-strong)', fontSize: '1.1rem' }}>{t('valuation.title')}</h3>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        <Switch
          label={t('valuation.byCondition')}
          hint={t('valuation.byConditionHint')}
          checked={saved.byCondition}
          disabled={saving}
          onChange={(checked) => save({ value_by_condition: checked })}
        />

        <form
          onSubmit={(event) => { event.preventDefault(); if (changed && !saving) saveShares(); }}
          aria-label={t('valuation.percentOff')}
          style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', opacity: saved.byCondition ? 1 : 0.6 }}
        >
          <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('valuation.percentOff')}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.5rem' }}>
            {DISCOUNTED_CONDITIONS.map((condition) => {
              const inputId = `${id}-${condition.replace(/\s+/g, '-').toLowerCase()}`;
              return (
                <div key={condition} style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <label htmlFor={inputId} style={{ fontSize: '0.78rem', color: 'var(--text-primary)', margin: 0 }}>{conditionLabel(t, condition)}</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                    <input
                      id={inputId}
                      className="input-control"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max="100"
                      step="1"
                      value={boxes[condition]}
                      disabled={saving || !saved.byCondition}
                      aria-label={t('valuation.percentFor', { condition: conditionLabel(t, condition) })}
                      onChange={(event) => setBoxes(current => ({ ...current, [condition]: event.target.value }))}
                      style={{ width: '5rem', padding: '0.4rem 0.5rem' }}
                    />
                    <span aria-hidden="true" style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>%</span>
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            <button type="submit" className="btn btn-primary" disabled={saving || !changed || !saved.byCondition}
              style={{ fontSize: '0.8rem', padding: '0.4rem 0.9rem' }}>
              {t('valuation.save')}
            </button>
            <button type="button" className="btn btn-secondary" disabled={saving || atDefaults || !saved.byCondition}
              onClick={reset}
              style={{ fontSize: '0.8rem', padding: '0.4rem 0.9rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <RotateCcw size={13} /> {t('valuation.reset')}
            </button>
          </div>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('valuation.sharesHint')}</div>
        </form>

        <Switch
          label={t('valuation.defaultPricePaid')}
          hint={t('valuation.defaultPricePaidHint')}
          checked={saved.defaultPricePaid}
          disabled={saving}
          onChange={(checked) => save({ default_price_paid: checked })}
        />
      </div>
    </div>
  );
}

// One on/off setting with its line of help, drawn as Settings draws its others
// (.switch-control in index.css).
function Switch({ label, hint, checked, onChange, disabled }) {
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
