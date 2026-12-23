import { Minus, Plus } from 'lucide-react';
import { reaches } from '../../utils/copyForm';
import { useT } from '../../utils/i18n';

// "You have 4. Change: just this one / some / these 3 / all 4". `pool` is how many there
// are of the kind that was pressed, `all` of the card; `value` is { how, n }.
export default function WhichCopies({ label, pool, all, value, onChange }) {
  const { t } = useT();
  const ways = reaches(pool, all);
  if (!ways.length) return null;
  const names = {
    one: t('panel.justOne'), some: t('panel.some'), these: t('panel.these', { count: pool }),
    all: all === 2 ? t('panel.both') : t('panel.all', { count: all }),
  };
  const n = Math.max(2, Math.min(pool - 1, value.n || 2));
  return (
    <div className="which-copies" role="group" aria-label={label}>
      <span>{label}</span>
      {ways.map(how => (
        <button key={how} type="button" className="finder-chip" aria-pressed={value.how === how} onClick={() => onChange({ how, n })}>{names[how]}</button>
      ))}
      {value.how === 'some' && (
        <span className="count-stepper">
          <button type="button" disabled={n <= 2} onClick={() => onChange({ how: 'some', n: n - 1 })} aria-label={t('stack.selectFewer')}><Minus size={16} aria-hidden="true" /></button>
          <b>{n}</b>
          <button type="button" disabled={n >= pool - 1} onClick={() => onChange({ how: 'some', n: n + 1 })} aria-label={t('stack.selectMore')}><Plus size={16} aria-hidden="true" /></button>
        </span>
      )}
    </div>
  );
}
