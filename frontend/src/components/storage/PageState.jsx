import { Filter, Lock } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { ruleCount } from '../../utils/pageActions';
import './PageMenu.css';

// How many pockets of a page are empty, and what is set on it, readable without opening its menu.
export default function PageState({ compartment, containerLocked }) {
  const { t } = useT();
  const rules = ruleCount(compartment);
  const locked = compartment.locked || containerLocked;
  const rulesLabel = t('page.hasRules', { count: rules });
  return (
    <>
      {compartment.empty > 0 && <span className="page-fill">{t('places.emptyPockets', { count: compartment.empty })}</span>}
      {rules > 0 && <span className="page-state" role="img" aria-label={rulesLabel} title={rulesLabel}><Filter size={13} /></span>}
      {locked && <span className="page-state is-locked" role="img" aria-label={t('compartment.locked')} title={t('compartment.locked')}><Lock size={13} /></span>}
    </>
  );
}
