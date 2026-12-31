import { useState } from 'react';
import { ArrowRight, ArrowUpDown } from 'lucide-react';
import GameChips from '../GameChips';
import UnpublishedSetsNotice from '../UnpublishedSetsNotice';
import { gameLabel } from '../../utils/games';
import { getLanguagesForGame, langLabel } from '../../utils/languages';
import { SET_SORTS, collecting, emptySetsKey, picturesOf, setsShown } from '../../utils/setList';
import { useCardArtIndex } from '../../utils/cardArt';
import { formatCount } from '../../utils/translate';
import { useApi } from '../../utils/useApi';
import { useMissingValue } from '../../utils/useMissingValue';
import { useSetList } from '../../utils/useSetList';
import { useShownTrigger } from '../../utils/useShownTrigger';
import { useT } from '../../utils/i18n';

// The first of a set's pictures that loads, or its code where none does.
function SetSymbol({ set }) {
  const [failed, setFailed] = useState([]);
  const src = set.symbols.find(url => !failed.includes(url));
  return <span className={src && set.cards.includes(src) ? 'sets-picture' : 'sets-picture sets-symbol'}>{src ? <img key={src} src={src} alt="" loading="lazy" onError={() => setFailed([...failed, src])} /> : (set.code || set.name || '').slice(0, 4)}</span>;
}

const FIRST = 60;
const MORE = 120;

// One of the sets being collected: three of its cards, how far along it is, and what the
// rest would come to where that is known.
function Collecting({ set, onOpen }) {
  const { t } = useT();
  const about = useMissingValue()(set);
  const pictures = picturesOf(set, useCardArtIndex());
  return (
    <li className="glass-panel sets-big">
      <button type="button" className="sets-fan" onClick={() => onOpen(set)} aria-label={set.name}>
        {pictures.map(src => <img key={src} src={src} alt="" loading="lazy" />)}
      </button>
      <h3>
        <button type="button" onClick={() => onOpen(set)}>{set.name}</button>
        <span>{t('home.ofSet', { owned: formatCount(set.owned), total: formatCount(set.total) })}</span>
      </h3>
      <p>{[set.series, set.year].filter(Boolean).join(' · ')}</p>
      <span className="home-bar" aria-hidden="true"><i style={{ width: `${set.percent}%` }} /></span>
      <div>
        <button type="button" className="finder-link" onClick={() => onOpen(set, 'missing')}>
          {t('deck.status.short', { count: set.total - set.owned })}{about && ` · ${about}`} <ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

// Every set of the game, the ones furthest along on top. `onOpen(set, show)` opens one.
export default function SetsOverview({ active, game, onGame, statsTrigger, onOpen }) {
  const { t } = useT();
  const [lang, setLang] = useState('en');
  const [typed, setTyped] = useState('');
  const [sort, setSort] = useState('newest');
  const [startedOnly, setStartedOnly] = useState(false);
  const [most, setMost] = useState(FIRST);
  const { sets, loading, pending, error, refetch } = useSetList(game, lang, { active });
  const art = useCardArtIndex();
  const started = useApi(`/api/set-completion/started?game=${game}`, null, { deps: [useShownTrigger(statsTrigger, active)] });
  const mine = started.data?.sets?.[0]?.game === game || !started.data?.sets?.length ? started.data?.sets || [] : [];

  const big = collecting(mine, sets);
  const list = setsShown({ mine, sets, typed, sort, startedOnly });
  const change = (fn) => (value) => { fn(value); setMost(FIRST); };
  // Waited for: the sets started go above the list, and would push it down on arriving.
  const startedAsked = !!(started.data || started.error);
  const waiting = !error && !pending && (!startedAsked || (loading && !list.length)) && !typed && !startedOnly;
  const emptyKey = emptySetsKey({ mine, sets, typed, startedOnly });

  return (
    <div className="sets-page">
      {onGame && <GameChips value={game} onChange={onGame} />}
      <div className="cards-head">
        <div className="cards-title">
          <h2>{t('nav.sets')}</h2>
          <p>{mine.length > 0 ? t('sets.started', { count: mine.length }) : '\u00a0'}</p>
        </div>
        <div className="cards-tools">
          <input type="search" className="input-control sets-search" value={typed} onChange={(e) => change(setTyped)(e.target.value)} placeholder={t('sets.pickPlaceholder')} aria-label={t('sets.pickPlaceholder')} />
          {game === 'pokemon' && (
            <select className="select-control" value={lang} onChange={(e) => change(setLang)(e.target.value)} aria-label={t('scan.cardLanguage')}>
              {getLanguagesForGame('pokemon').map(l => <option key={l.code} value={l.code}>{langLabel(l.code)}</option>)}
            </select>
          )}
          <label className="find-sort">
            <ArrowUpDown size={16} aria-hidden="true" />
            <select className="select-control" value={sort} onChange={(e) => change(setSort)(e.target.value)} aria-label={t('find.sort')}>
              {SET_SORTS.map(key => <option key={key} value={key}>{t(`sets.sort.${key}`)}</option>)}
            </select>
          </label>
          <button type="button" className="finder-chip" aria-pressed={startedOnly} onClick={() => change(setStartedOnly)(!startedOnly)}>{t('sets.startedOnly')}</button>
        </div>
      </div>

      {!waiting && big.length > 0 && !typed && <ul className="sets-collecting">{big.map(set => <Collecting key={set.id} set={set} onOpen={onOpen} />)}</ul>}

      <UnpublishedSetsNotice game={game} lang={lang} />
      {!waiting && <h3 className="sets-all">{t(startedOnly ? 'sets.yourSets' : 'sets.allSets')}</h3>}
      {error && <p className="home-note">{t('sets.errList')} <button type="button" className="finder-link" onClick={refetch}>{t('common.retry')}</button></p>}
      {pending && <p className="home-note" role="status">{t('sets.listPending', { game: gameLabel(game) })}</p>}
      {waiting && <div key="wait" className="spinner" />}
      {!waiting && !loading && !error && !pending && !list.length && (
        <p className="home-note">
          {t(emptyKey, { game: gameLabel(game) })}
          {emptyKey === 'sets.noList' && <> <button type="button" className="finder-link" onClick={refetch}>{t('common.retry')}</button></>}
        </p>
      )}
      <ul className="sets-list">
        {!waiting && list.slice(0, most).map(set => (
          <li key={`${set.id}|${set.lang || ''}`}>
            <button type="button" className="glass-panel" onClick={() => onOpen({ ...set, lang: set.lang || lang })}>
              {picturesOf(set, art).length ? <span className="sets-picture"><img src={picturesOf(set, art)[0]} alt="" loading="lazy" /></span> : <SetSymbol set={set} />}
              <span>
                <b>{set.name}</b>
                <small>{set.owned > 0 && set.total > 0 ? t('home.ofSet', { owned: formatCount(set.owned), total: formatCount(set.total) }) : [set.total > 0 && t('cards.nCards', { count: set.total }), !set.total && set.year].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!waiting && list.length > most && <button type="button" className="btn btn-secondary sets-more" onClick={() => setMost(most + MORE)}>{t('sets.more', { count: list.length - most })}</button>}
    </div>
  );
}
