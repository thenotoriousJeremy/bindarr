import { useState } from 'react';
import { failureText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { useApi } from '../../utils/useApi';

// What is in one pack, by the hero, villain or aspect the cards belong to. Read once it is
// opened: somebody adding a shelf of them has no need of every list.
export default function PackCards({ pack }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { data, error, refetch } = useApi(open ? `/api/packs/cards?id=${encodeURIComponent(pack.id)}` : null);
  const groups = new Map();
  for (const card of data?.cards || []) {
    if (!groups.has(card.group)) groups.set(card.group, []);
    groups.get(card.group).push(card);
  }
  return (
    <details className="add-more precon-cards" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{pack.name}</summary>
      {error && <p className="add-hint" role="alert">{failureText(t, error, 'packs.errCards')} <button type="button" className="finder-link" onClick={refetch}>{t('common.retry')}</button></p>}
      {open && !data && !error && <p className="add-hint add-waiting" role="status"><span className="spinner finder-spinner" /> {t('common.loading')}</p>}
      {[...groups].map(([name, cards]) => (
        <div key={name || ''}>
          {name && <h4>{name}</h4>}
          <ul>
            {cards.map(card => <li key={card.id}><span>{card.copies}</span> <span>{card.name}</span> <small>#{card.number}</small></li>)}
          </ul>
        </div>
      ))}
    </details>
  );
}
