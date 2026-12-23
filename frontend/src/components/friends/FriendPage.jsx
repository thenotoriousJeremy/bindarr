import { useState } from 'react';
import { ArrowLeftRight, Box, ChevronLeft } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { containerTypeKey } from '../../utils/cardOptions';
import { useBackGuard } from '../../utils/useBackGuard';
import Feed from './Feed';
import { ShelfBox, ShelfCards, ShelfState } from './Shelf';
import { Avatar } from './parts';
import { usePicks } from './usePicks';
import { useShelf } from './useShelf';

// The containers a friend shows.
function Boxes({ boxes, onOpen }) {
  const { t } = useT();
  return (
    <ul className="friend-rows">
      {boxes.map((box) => {
        const type = containerTypeKey(box.type);
        return (
          <li key={box.id}>
            <button type="button" className="friend-row" onClick={() => onOpen(box.id)}>
              <Box size={20} aria-hidden="true" />
              <span className="friend-row-who">
                <span className="friend-row-name">{box.name}</span>
                <span className="friend-row-status">{type ? t(`container.type.${type}`) : box.type} · {t('friends.inAll', { count: box.count })}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// A friend, opened from their name: what they posted, and what of their collection they let
// friends look at (backend/src/friends/shelf.js). Cards can be chosen anywhere on it for a
// trade. `start` is where to begin: { tab, box }.
export default function FriendPage({ friend, start, active, onClose, onTrade, showToast, feed }) {
  const { t } = useT();
  const [tab, setTab] = useState(start?.tab || 'posts');
  const [box, setBox] = useState(start?.box || null);
  const { picks, keys, toggle } = usePicks();
  const { shown, error, refetch } = useShelf(friend.id, { view: 'shelves' }, { active });
  useBackGuard(true, onClose);

  const opens = shown?.opens || [];
  const boxes = shown?.boxes || [];
  const tabs = ['posts',
    ...(opens.includes('collection') ? ['collection'] : []), ...(opens.includes('collection') || opens.includes('trade') ? ['trade'] : []),
    ...(boxes.length || box ? ['storage'] : []), ...(opens.includes('wishlist') ? ['wishlist'] : [])];
  // One that was closed while it was open here.
  const on = tabs.includes(tab) ? tab : 'posts';
  const grid = { picked: keys, onPick: toggle, showToast };
  const known = shown && (!shown.waiting || shown.opens);
  const ask = (
    <button type="button" className="btn btn-primary" onClick={() => onTrade(friend, picks)}>
      <ArrowLeftRight size={16} aria-hidden="true" /> {picks.length ? t('friends.trade.askFor', { count: picks.length }) : t('friends.trade.ask')}
    </button>
  );

  return (
    <>
      <header className="friend-page-head">
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.back')}><ChevronLeft size={18} /></button>
        <Avatar name={friend.name} picture={friend.picture} large />
        <h2>{friend.name}</h2>
        {!picks.length && ask}
      </header>
      {tabs.length > 1 && (
        <div className="sub-nav-tabs" role="group" aria-label={friend.name}>
          {tabs.map(key => (
            <button key={key} type="button" aria-pressed={on === key} className={`sub-nav-tab${on === key ? ' active' : ''}`} onClick={() => { setTab(key); setBox(null); }}>
              {t(`friends.shelf.${key}`)}
            </button>
          ))}
        </div>
      )}
      {known && tabs.length === 1 && <p className="friend-hint">{t('friends.opensNothing', { name: friend.name })}</p>}
      {on === 'posts' && !known && <ShelfState friend={friend} shown={shown} error={error} refetch={refetch} showToast={showToast} />}

      {on === 'posts' && <Feed {...feed} active={active} who={friend.id} only showToast={showToast} />}
      {['collection', 'trade', 'wishlist'].includes(on) && <ShelfCards key={on} friend={friend} of={on} active={active} {...grid} {...(on === 'wishlist' ? { onPick: undefined } : {})} />}
      {on === 'storage' && (box
        ? <ShelfBox key={box} friend={friend} id={box} active={active} onBack={() => setBox(null)} {...grid} />
        : <Boxes boxes={boxes} onOpen={setBox} />)}
      {/* In reach wherever in a long list the next card is chosen. */}
      {picks.length > 0 && <div className="friend-buttons friend-picked">{ask}</div>}
    </>
  );
}
