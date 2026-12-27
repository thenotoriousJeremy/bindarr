import { useId } from 'react';
import { Minus, Plus } from 'lucide-react';
import Price from './Price';
import { getPrintings, hasFinishes, printingLabel } from '../utils/cardOptions';
import { MAX_COPIES, finishPrice, setFinishCount, stepFinishCount } from '../utils/addFlow';
import { displayName } from '../utils/languages';
import { useT } from '../utils/i18n';

const STEP = {
  width: '26px', height: '26px', padding: 0, flexShrink: 0,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
};

// How many copies of each finish one add makes: a −/+ stepper per finish the
// card's game comes in (getPrintings), so "two normal and a reverse holo" is one
// add instead of three trips through the form. The parent owns `counts`
// ({ [printing]: copies }, utils/addFlow.js); a finish left at 0 is not added.
// `card`, when given, shows a finish's own market price beside its stepper where
// one is known.
//
// Each finish is a small tile, its name on a line of its own so "Reverse Holofoil"
// is not cut short, and the stepper under it; a finish being added is outlined. In a game
// with one finish it is a plain count.
export default function FinishQuantities({ game, counts, onChange, card = null }) {
  const { t } = useT();
  const labelId = useId();
  const several = hasFinishes(game);
  return (
    <div className="form-group" style={{ marginBottom: 0 }}>
      <span id={labelId} style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        {t(several ? 'addFlow.copiesPerFinish' : 'card.quantity')}
      </span>
      <div role="group" aria-labelledby={labelId}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 150px), 1fr))', gap: '0.4rem' }}>
        {getPrintings(game).map(({ value }) => {
          const n = (counts && counts[value]) || 0;
          const name = printingLabel(t, value, game);
          const price = card ? finishPrice(card, value) : null;
          const [fewer, more, count] = several ? [t('addFlow.fewerOf', { finish: name }), t('addFlow.moreOf', { finish: name }), t('addFlow.copiesOf', { finish: name })]
            : [t('addFlow.removeOne', { name: displayName(card) }), t('addFlow.addOnePlain', { name: displayName(card) }), t('card.quantity')];
          return (
            <div key={value} style={{
              display: 'flex', flexDirection: 'column', gap: '0.25rem', minWidth: 0,
              padding: '0.35rem 0.45rem', borderRadius: 'var(--radius-sm)',
              border: `1px solid ${n > 0 ? 'var(--accent-blue)' : 'var(--border-glass)'}`,
              background: n > 0 ? 'var(--surface-1)' : 'transparent',
            }}>
              {name && <div title={name} style={{ fontSize: '0.75rem', fontWeight: 700, color: n > 0 ? 'var(--text-strong)' : 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {name}
              </div>}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: '0.65rem', color: 'var(--text-muted)', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                  {price != null && <Price value={price} currency={card.price_currency} />}
                </span>
                <button type="button" className="btn btn-secondary" style={STEP} disabled={n === 0}
                  aria-label={fewer} title={fewer}
                  onClick={() => onChange(stepFinishCount(counts, value, -1))}>
                  <Minus size={13} />
                </button>
                <input type="number" inputMode="numeric" min="0" max={MAX_COPIES} className="input-control"
                  value={n} aria-label={count}
                  onChange={(e) => onChange(setFinishCount(counts, value, e.target.value))}
                  onFocus={(e) => e.target.select()}
                  style={{ width: '2.6rem', padding: '0.2rem', textAlign: 'center', fontWeight: 700, fontSize: '0.85rem' }} />
                <button type="button" className="btn btn-secondary" style={STEP} disabled={n >= MAX_COPIES}
                  aria-label={more} title={more}
                  onClick={() => onChange(stepFinishCount(counts, value, 1))}>
                  <Plus size={13} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
