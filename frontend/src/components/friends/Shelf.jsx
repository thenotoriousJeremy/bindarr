import { useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { gameOptions } from '../../utils/games';
import CardGrid from './CardGrid';
import FriendBox from './FriendBox';
import { useShelf } from './useShelf';

// Why there is nothing to see yet: the friend's Bindarr is being asked, does not answer, or
// can only call here itself.
export function ShelfState({ friend, shown, error, refetch, showToast }) {
  const { t } = useT();
  if (error) {
    return (
      <p role="alert" className="friend-problem">
        {apiErrorText(t, error.body, 'friends.errLoad')} <button type="button" className="btn btn-secondary" onClick={refetch}>{t('friends.retry')}</button>
      </p>
    );
  }
  if (!shown || (shown.waiting && shown.callable && !shown.problem)) {
    return (
      <div className="friend-empty" role="status">
        <div className="spinner" />
        {shown && <p>{t('friends.asking', { name: friend.name })}</p>}
      </div>
    );
  }
  const again = async () => {
    try { await sendJson(`/api/friends/people/${friend.id}/call`, 'POST'); } catch (err) { showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true }); }
    refetch();
  };
  return (
    <div className="friend-empty" role="status">
      <p>{t(shown.callable ? 'friends.notReached' : 'friends.waitsForCall', { name: friend.name })}</p>
      {shown.callable && <button type="button" className="btn btn-secondary" onClick={again}>{t('friends.retry')}</button>}
    </div>
  );
}

// One page of cards, and the one after it once it is asked for.
function CardPage({ friend, ask, active, grid, empty }) {
  const { t } = useT();
  const { shown, error, refetch } = useShelf(friend?.id, ask, { active });
  const [more, setMore] = useState(false);
  if (shown?.refused) return <p className="friend-empty">{t('friends.notOpen', { name: friend?.name })}</p>;
  if (!shown || (shown.waiting && !shown.cards?.length && shown.next === undefined)) {
    return <ShelfState friend={friend} shown={shown} error={error} refetch={refetch} showToast={grid.showToast} />;
  }
  return (
    <>
      {shown.total > 0 && <p className="friend-hint">{t('friends.inAll', { count: shown.total })}</p>}
      {!shown.cards.length && !ask.from && <p className="friend-empty">{t(empty)}</p>}
      <CardGrid cards={shown.cards} {...grid} />
      {shown.next && !more && <button type="button" className="btn btn-secondary friend-older" onClick={() => setMore(true)}>{t('transfer.loadMore')}</button>}
      {shown.next && more && <CardPage friend={friend} ask={{ ...ask, from: shown.next }} active={active} grid={grid} empty={empty} />}
    </>
  );
}

// The cards of a collection, of what is for trade in it, or of a wishlist, with a search.
// `friend` is null for one's own.
export function ShelfCards({ friend, of, active = true, ...grid }) {
  const { t } = useT();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [game, setGame] = useState('');
  const [sort, setSort] = useState('new');
  // Each search can be a question to somebody else's server, so not one for every letter.
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 500);
    return () => clearTimeout(timer);
  }, [typed]);
  const ask = { view: 'cards', of, q, game, sort };
  return (
    <>
      <div className="friend-inline">
        <input type="search" className="input-control" value={typed} maxLength={80} placeholder={t('friends.search')} aria-label={t('friends.search')} onChange={(e) => setTyped(e.target.value)} />
        <select className="select-control" value={game} aria-label={t('friends.game')} onChange={(e) => setGame(e.target.value)}>
          <option value="">{t('friends.allGames')}</option>
          {gameOptions().map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select className="select-control" value={sort} aria-label={t('friends.sort')} onChange={(e) => setSort(e.target.value)}>
          <option value="new">{t('friends.sortNew')}</option>
          <option value="name">{t('friends.sortName')}</option>
        </select>
      </div>
      <CardPage key={`${of} ${q} ${game} ${sort}`} friend={friend} ask={ask} active={active} grid={grid} empty={q || game ? 'friends.nothingFound' : 'friends.nothingThere'} />
    </>
  );
}

// One container of a friend's, all of it.
export function ShelfBox({ friend, id, active = true, onBack, ...grid }) {
  const { t } = useT();
  const { shown, error, refetch } = useShelf(friend.id, { view: 'box', box: id }, { active, whole: true });
  const { box } = shown || {};
  return (
    <>
      <div className="friend-inline">
        <button type="button" className="btn btn-secondary" onClick={onBack}><ChevronLeft size={16} aria-hidden="true" /> {t('friends.allBoxes')}</button>
        {box && <h3>{box.name}</h3>}
      </div>
      {shown?.refused ? <p className="friend-empty">{t('friends.boxNotOpen')}</p>
        : !box ? <ShelfState friend={friend} shown={shown} error={error} refetch={refetch} showToast={grid.showToast} />
          : (
            <>
              {shown.missing && <p className="friend-hint" role="status">{t('friends.moreComing')}</p>}
              <FriendBox box={box} cards={shown.cards} {...grid} />
            </>
          )}
    </>
  );
}
