import { Minus, Plus } from 'lucide-react';
import { displayName } from '../../utils/languages';
import { isSlab } from './useCardActions';
import { useT } from '../../utils/i18n';

// A card's count with − and + around it, or "+ Add" while there is none. `row` is one
// of the search's (utils/finder.js) and `actions` useCardActions'. A slab has neither:
// then the count alone is shown. Without a connection only a card the user has can be
// counted, which is all there is to find then.
export default function CountOrAdd({ row, actions, offline = false, tabIndex }) {
  const { t } = useT();
  const count = actions.countOf(row);
  const name = displayName(row.card);
  // Never opens the row or tile it sits on.
  const press = (fn) => (e) => { e.stopPropagation(); fn(row); };
  const keys = (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); };
  if (isSlab(row) || (offline && row.kind !== 'own')) return count > 0 ? <span className="count-only">×{count}</span> : null;
  if (count > 0 || row.kind === 'own') {
    return (
      <span className="count-stepper">
        <button type="button" tabIndex={tabIndex} disabled={count === 0} onClick={press(actions.remove)} onKeyDown={keys} aria-label={t('addFlow.removeOne', { name })}><Minus size={16} aria-hidden="true" /></button>
        <b>{count}</b>
        <button type="button" tabIndex={tabIndex} onClick={press(actions.add)} onKeyDown={keys} aria-label={t('finder.addOneMore', { name })}><Plus size={16} aria-hidden="true" /></button>
      </span>
    );
  }
  return (
    <button type="button" tabIndex={tabIndex} className="count-add" onClick={press(actions.add)} onKeyDown={keys} aria-label={t('finder.addCard', { name })}>
      <Plus size={16} aria-hidden="true" /> <span>{t('common.add')}</span>
    </button>
  );
}
