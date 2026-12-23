import { useMemo, useState } from 'react';
import { useT } from '../../utils/i18n';
import { isBinderType } from '../../utils/cardOptions';
import { boxCopies, showable } from '../../utils/friendsView';
import ContainerPages from '../ContainerPages';
import CardGrid from './CardGrid';

// A container as it is laid out, or just its cards, which is where they can be chosen for a
// trade. `box` and `cards` as a post or a friend's shelf has them (backend friends/cards.js).
export default function FriendBox({ box, cards, ...grid }) {
  const { t } = useT();
  const [asCards, setAsCards] = useState(false);
  const binder = isBinderType(box.type);
  const pages = useMemo(() => box.pages.map(({ i, label, capacity }) => ({
    id: i, idx: i, capacity, label, display_label: label || t(binder ? 'loc.pageName' : 'friends.boxRow', { number: i }),
  })), [box, binder, t]);
  const copies = useMemo(() => boxCopies(showable(cards)), [cards]);
  return (
    <div className="friend-box">
      <div className="friend-buttons" role="group" aria-label={t('friends.boxView')}>
        {[[false, binder ? 'friends.asPages' : 'friends.asRows'], [true, 'friends.asCards']].map(([value, label]) => (
          <button key={label} type="button" className={`btn ${asCards === value ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={asCards === value} onClick={() => setAsCards(value)}>
            {t(label)}
          </button>
        ))}
      </div>
      {asCards ? <CardGrid cards={cards} {...grid} /> : (
        <ContainerPages
          location={{ type: box.type, allow_stacking: box.stacking, page_columns: box.columns || null, sort_order: 'custom' }}
          compartments={pages} cards={copies}
        />
      )}
    </div>
  );
}
