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
  return (
    <div role="group" aria-label={t('sale.pricing')} className="sale-mode">
      {MODES.map(([mode, key]) => <button key={mode} type="button" className="finder-chip" aria-pressed={value === mode} disabled={disabled} onClick={() => onChange(mode)}>{t(key)}</button>)}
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
