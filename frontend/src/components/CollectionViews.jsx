import { Layers, ListChecks } from 'lucide-react';
import { useT } from '../utils/i18n';

// The two halves of Cards: the ones you own and your lists. Each is a page of its own
// under the hood (its own address, kept mounted once visited), so this only switches
// between them; App.jsx shows it above whichever one is open.
const VIEWS = [
  ['collection', 'nav.cards', Layers],
  ['lists', 'nav.lists', ListChecks],
];

export default function CollectionViews({ active, onSelect }) {
  const { t } = useT();
  return (
    <nav className="sub-nav-tabs collection-views" aria-label={t('nav.cards')}>
      {VIEWS.map(([view, label, Icon]) => (
        <button
          key={view}
          type="button"
          className={`sub-nav-tab ${active === view ? 'active' : ''}`}
          aria-current={active === view ? 'page' : undefined}
          onClick={() => onSelect(view)}
        >
          <Icon size={15} aria-hidden="true" />
          <span>{t(label)}</span>
        </button>
      ))}
    </nav>
  );
}
