import { useId } from 'react';
import { useT } from '../utils/i18n';
import { priceText } from '../utils/formatPrice';
import { saleTotals, signedAmount } from '../utils/sale';

// What the two places that record a sale share (SellCopiesDialog, and the Sale type
// of the outside-deals form in transfers/TransferComposer): how it was priced, and
// what it adds up to. Amounts are what the owner types, in their display currency.

const MODES = [['total', 'sale.pricingTotal'], ['each', 'sale.pricingEach']];

// One total split across the copies, or a price for each.
export function SalePricingMode({ value, onChange, disabled = false }) {
  const { t } = useT();
  const name = useId();
  return (
    <div role="radiogroup" aria-label={t('sale.pricing')} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 1rem' }}>
      {MODES.map(([mode, key]) => (
        <label key={mode} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', margin: 0, cursor: disabled ? 'default' : 'pointer', fontSize: '0.85rem', color: 'var(--text-primary)', textTransform: 'none', letterSpacing: 'normal', fontWeight: 500 }}>
          <input type="radio" name={name} value={mode} checked={value === mode} disabled={disabled}
            onChange={() => onChange(mode)} style={{ accentColor: 'var(--accent-red)' }} />
          {t(key)}
        </label>
      ))}
    </div>
  );
}

// Proceeds, cost and gain (utils/sale saleTotals: `lines` of { price, cost, copies },
// or `total` for a sale priced by one), and how many copies count in full because
// no price was paid for them.
export function SaleSummary({ lines, total = null }) {
  const { t } = useT();
  const totals = saleTotals(lines, total);
  const money = (n) => priceText(n);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', fontSize: '0.82rem' }}>
      <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>
        {t('sale.summary', {
          proceeds: money(totals.proceeds),
          cost: money(totals.cost),
          gain: signedAmount(totals.gain, money),
        })}
      </span>
      {totals.unknownCost > 0 && (
        <span style={{ color: 'var(--text-muted)' }}>{t('sale.noCostNote', { count: totals.unknownCost })}</span>
      )}
    </div>
  );
}
