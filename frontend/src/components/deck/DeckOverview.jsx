import { useState } from 'react';
import { Copy, Package, Plus, Search, Swords } from 'lucide-react';
import EmptyState from '../EmptyState';
import DeckTile from './DeckTile';
import { useT } from '../../utils/i18n';
import { useCurrentGame, useIsShown } from '../../utils/currentGame';
import { gameLabel, offersPrecons } from '../../utils/games';
import { DECK_SORTS, decksShown } from '../../utils/deckView';

const SORT_LABELS = { created_desc: 'deck.sortNewest', created_asc: 'deck.sortOldest', name_asc: 'deck.sortName', cards_desc: 'deck.sortMostCards' };
const STATUSES = ['all', 'ready', 'short', 'unfinished', 'rules', 'out'];
const DEMO = !!import.meta.env?.VITE_DEMO;

// Every deck, and the ways to start one. Finding and sorting (`find`, kept by
// DeckBuilder) stays folded away until asked for.
export default function DeckOverview({ decks, loading, loadFailed, onRetry, busy, find, setFind, onNew, onPaste, onReadyMade, onOpen, onReturn, onWant }) {
  const { t } = useT();
  const app = useCurrentGame(); // '' in All games
  const isShown = useIsShown();
  const [finding, setFinding] = useState(false);
  const [typed, setTyped] = [find.term, (term) => setFind({ ...find, term })];
  const mine = decks.filter(d => isShown(d.game || 'pokemon'));
  const list = decksShown(mine, find);
  const readyMade = offersPrecons(app) && !DEMO;
  const open = finding || !!find.term || find.status !== 'all';

  return (
    <div className="decks-page">
      <div className="cards-head">
        <div className="cards-title">
          <h2>{t('nav.decks')}</h2>
          {mine.length > 0 && <p>{t('deck.count', { count: mine.length })}</p>}
        </div>
        <div className="cards-tools">
          {mine.length > 1 && (
            <button type="button" className="finder-chip" aria-pressed={open} aria-label={t('deck.findSort')} onClick={() => { setFinding(!open); if (open) setFind({ ...find, term: '', status: 'all' }); }}>
              <Search size={15} aria-hidden="true" /> <span className="decks-wide">{t('deck.findSort')}</span>
            </button>
          )}
          <button type="button" className="finder-chip decks-wide" onClick={onPaste}><Copy size={15} aria-hidden="true" /> {t('deck.pasteList')}</button>
          {readyMade && <button type="button" className="finder-chip decks-wide" onClick={onReadyMade}><Package size={15} aria-hidden="true" /> {t('deck.readyMade')}</button>}
          <button type="button" className="btn btn-primary" onClick={onNew}><Plus size={16} aria-hidden="true" /> {t('deck.newDeck')}</button>
        </div>
      </div>

      {open && (
        <div className="decks-find">
          <input type="search" className="input-control" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('deck.filterPlaceholder')} aria-label={t('deck.filterPlaceholder')} />
          <select className="select-control" value={find.status} onChange={(e) => setFind({ ...find, status: e.target.value })} aria-label={t('deck.allStatuses')}>
            {STATUSES.map(s => <option key={s} value={s}>{s === 'all' ? t('deck.allStatuses') : t(`deck.filter.${s}`)}</option>)}
          </select>
          <select className="select-control" value={find.sort} onChange={(e) => setFind({ ...find, sort: e.target.value })} aria-label={t('collection.sortBy')}>
            {DECK_SORTS.map(s => <option key={s} value={s}>{t(SORT_LABELS[s])}</option>)}
          </select>
        </div>
      )}

      {loading && !decks.length ? (
        <div className="spinner" style={{ margin: '3rem auto' }} />
      ) : loadFailed && !decks.length ? (
        <EmptyState icon={Swords} title={t('deck.errLoadDecks')}>
          <button type="button" className="btn btn-primary" onClick={onRetry}>{t('dash.retry')}</button>
        </EmptyState>
      ) : !mine.length ? (
        <EmptyState icon={Swords} title={app ? t('deck.emptyTitleGame', { game: gameLabel(app, true) }) : t('deck.emptyTitle')} body={t('deck.emptyBody')}>
          <button type="button" className="btn btn-primary" onClick={onNew}><Plus size={16} aria-hidden="true" /> {t('deck.newDeck')}</button>
          <button type="button" className="btn btn-secondary" onClick={onPaste}>{t('deck.pasteList')}</button>
        </EmptyState>
      ) : !list.length ? (
        <EmptyState icon={Search} title={t('deck.noMatches')} body={t('deck.noMatchesTry')}>
          <button type="button" className="btn btn-secondary" onClick={() => setFind({ ...find, term: '', status: 'all' })}>{t('deck.clearFilters')}</button>
        </EmptyState>
      ) : (
        <ul className="deck-tiles">
          {list.map(deck => <DeckTile key={deck.id} deck={deck} showGame={!app} busy={busy} onOpen={onOpen} onReturn={onReturn} onWant={onWant} />)}
        </ul>
      )}
    </div>
  );
}
