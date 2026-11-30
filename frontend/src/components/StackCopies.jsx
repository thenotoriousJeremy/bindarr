import { useState } from 'react';
import { Minus, Plus, Pencil, Scissors } from 'lucide-react';
import { useT } from '../utils/i18n';
import { conditionShort, printingLabel } from '../utils/cardOptions';
import { getPrintingBadgeStyle } from '../utils/cardPrinting';
import { groupCopies } from '../utils/stackTiles';
import Price from './Price';

const chip = { fontSize: '0.62rem', fontWeight: 800, padding: '1px 5px', borderRadius: '3px', textTransform: 'uppercase' };

// Where a group of copies is: its container and page/row, or Unsorted.
function placeText(t, copy) {
  if (!copy.location_id) return t('bulk.unassignedPile');
  return [copy.location_name, copy.compartment_display_label].filter(Boolean).join(' · ') || t('inspector.storageContainer');
}

// The copies inside a stack, grouped by everything that tells them apart (finish,
// condition, language, grade, flags, trade and favourite marks, container), each
// group with its count, −/+ to remove or add one like it, Edit for just that
// group, and Split to take some of it off as copies of their own. Below the
// groups, "Split off" works on the whole stack. This is the answer to "only one
// of these four is foil": split off 1, make it foil.
export default function StackCopies({ copies, game, busy, onAdjust, onEditGroup, onSplit }) {
  const { t } = useT();
  const [splitting, setSplitting] = useState(null);
  const [count, setCount] = useState('1');
  const groups = groupCopies(copies);
  const total = groups.reduce((n, g) => n + g.count, 0);

  const startSplit = (key, max) => {
    setSplitting(key);
    setCount(String(Math.min(1, max)));
  };
  const confirmSplit = (ids, max) => {
    const n = Math.max(1, Math.min(max, parseInt(count, 10) || 1));
    setSplitting(null);
    onSplit(ids, n);
  };

  const splitRow = (key, ids, max) => splitting === key && (
    <form onSubmit={(e) => { e.preventDefault(); confirmSplit(ids, max); }}
      style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.35rem', fontSize: '0.75rem' }}>
      <label htmlFor={`split-${key}`} style={{ color: 'var(--text-secondary)' }}>{t('stack.splitHowMany', { max })}</label>
      <input id={`split-${key}`} type="number" min="1" max={max} value={count} autoFocus
        onChange={(e) => setCount(e.target.value)} className="input-control" style={{ width: '64px', padding: '0.2rem 0.4rem', fontSize: '0.75rem' }} />
      <button type="submit" className="btn btn-primary btn-sm">{t('stack.splitAndEdit')}</button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplitting(null)}>{t('common.cancel')}</button>
    </form>
  );

  return (
    <section aria-label={t('stack.title', { count: total })} style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', background: 'var(--surface-1)', border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', padding: '0.75rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>{t('stack.title', { count: total })}</div>
        {groups.length > 0 && (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy || total < 2}
            onClick={() => startSplit('__all', total - 1)} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
            <Scissors size={12} /> {t('stack.splitOff')}
          </button>
        )}
      </div>
      {splitRow('__all', groups.flatMap(g => g.ids), Math.max(1, total - 1))}
      {groups.length === 0 && <div className="spinner" style={{ width: 18, height: 18 }} />}
      {groups.map(group => {
        const s = group.sample;
        const graded = s.grader && s.grader !== 'Raw';
        return (
          <div key={group.key} style={{ borderTop: '1px solid var(--border-glass)', paddingTop: '0.45rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
              <span style={{ ...chip, ...getPrintingBadgeStyle(s.printing) }}>{printingLabel(t, s.printing, game)}</span>
              <span style={{ ...chip, background: graded ? 'rgba(250, 204, 21, 0.9)' : 'var(--surface-3)', color: graded ? '#1a1a1a' : 'var(--text-strong)' }}>
                {graded ? `${s.grader}${s.grade != null ? ` ${s.grade}` : ''}` : conditionShort(t, s.condition)}
              </span>
              {s.language && s.language !== 'English' && <span style={{ ...chip, background: 'var(--surface-3)', color: 'var(--text-strong)' }}>{s.language}</span>}
              {['signed', 'altered', 'misprint', 'proxy'].filter(f => Number(s[f])).map(f => (
                <span key={f} style={{ ...chip, background: 'var(--surface-3)', color: 'var(--text-strong)' }}>{t(`copyFlag.short.${f}`)}</span>
              ))}
              {Number(s.is_trade) === 1 && <span style={{ ...chip, background: 'rgba(74, 222, 128, 0.15)', color: 'var(--type-grass)' }}>{t('inspector.forTrade')}</span>}
              <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', flex: 1, minWidth: '6rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {placeText(t, s)}
              </span>
              <span style={{ fontSize: '0.72rem', color: 'var(--accent-yellow)', fontWeight: 700 }}><Price value={s.price_trend} currency={s.price_currency} /></span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', marginTop: '0.35rem' }}>
              <button type="button" className="btn btn-secondary btn-icon-only" disabled={busy} onClick={() => onAdjust(group, -1)}
                aria-label={t('stack.removeOne')} title={t('stack.removeOne')} style={{ width: 26, height: 26, padding: 0 }}><Minus size={12} /></button>
              <strong style={{ minWidth: '2.2rem', textAlign: 'center', color: 'var(--text-strong)' }}>×{group.count}</strong>
              <button type="button" className="btn btn-secondary btn-icon-only" disabled={busy} onClick={() => onAdjust(group, 1)}
                aria-label={t('stack.addOne')} title={t('stack.addOne')} style={{ width: 26, height: 26, padding: 0 }}><Plus size={12} /></button>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onEditGroup(group)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                <Pencil size={11} /> {t('stack.editGroup', { count: group.count })}
              </button>
              {group.count > 1 && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => startSplit(group.key, group.count - 1)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                  <Scissors size={11} /> {t('stack.split')}
                </button>
              )}
            </div>
            {splitRow(group.key, group.ids, Math.max(1, group.count - 1))}
          </div>
        );
      })}
    </section>
  );
}
