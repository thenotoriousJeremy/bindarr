import { useRef } from 'react';
import { SortBuilder } from '../SortFilterBuilder';
import { useT } from '../../utils/i18n';
import './SortChoice.css';

const BY_NAME = [{ id: '1', by: 'name', dir: 'asc' }];

// How a binder arranges itself: keep pockets (no sort rules, stored as 'custom')
// or sort by rules. The choice is read off the rules, so the two cannot disagree.
export default function SortChoice({ value, onChange }) {
  const { t } = useT();
  const sorting = value.length > 0;
  // The rules last used, so trying the other choice does not lose them.
  const rules = useRef(BY_NAME);
  if (sorting) rules.current = value;
  const option = (checked, pick, title, hint) => (
    <label className={`sort-choice-option${checked ? ' is-checked' : ''}`}>
      <input type="radio" name="sortChoice" checked={checked} onChange={pick} />
      <span>
        <strong>{title}</strong>
        <span className="sort-choice-hint">{hint}</span>
      </span>
    </label>
  );
  return (
    <fieldset className="sort-choice">
      <legend>{t('loc.pocketChoice')}</legend>
      {option(!sorting, () => onChange([]), t('places.sort.none'), t('loc.keepPocketsHint'))}
      {option(sorting, () => onChange(rules.current), t('loc.sortAutomatically'), t('loc.sortAutomaticallyHint'))}
      {sorting && <SortBuilder value={value} onChange={onChange} />}
    </fieldset>
  );
}
