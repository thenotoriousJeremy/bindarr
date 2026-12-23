import { ChevronDown } from 'lucide-react';
import { useT } from '../../utils/i18n';

// The top of whatever the Cards page shows: its name, what it comes to, and what can be
// done with it. Where the left column has no room, the name opens it (`onPick`).
export default function CardsHead({ title, about, onPick, children }) {
  const { t } = useT();
  return (
    <div className="cards-head">
      <div className="cards-title">
        <h2>
          {onPick
            ? <button type="button" onClick={onPick} aria-haspopup="dialog" title={t('cards.show')}><span>{title}</span> <ChevronDown size={20} aria-hidden="true" /></button>
            : title}
        </h2>
        {about && <p>{about}</p>}
      </div>
      <div className="cards-tools">{children}</div>
    </div>
  );
}
