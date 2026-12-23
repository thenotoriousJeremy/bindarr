import { useRef } from 'react';
import { ArrowRight, Inbox, Lock, Plus, Upload } from 'lucide-react';
import CardImage from '../CardImage';
import PlaceIcon from './PlaceIcon';
import { useWorth } from './useWorth';
import { gameLabel, takesGame } from '../../utils/games';
import { useCurrentGame } from '../../utils/currentGame';
import { sendJson } from '../../utils/request';
import { routePath } from '../../utils/routes';
import { fillPercent, kindText, placeColor, sortText } from '../../utils/storagePlaces';
import { formatCount } from '../../utils/translate';
import { useApi } from '../../utils/useApi';
import { usePhone } from '../../utils/useMediaQuery';
import { useT } from '../../utils/i18n';

// Working out where thousands of cards go is for when it is asked for, not for a line of text.
const PLANNED = 1000;

// The cards that are in no container, and the way to put them away.
function Loose({ cards, onPutAway, onOpen }) {
  const { t } = useT();
  const phone = usePhone();
  const ids = cards.map(c => c.entry_id);
  const { data } = useApi(ids.length <= PLANNED ? `put-away:${ids.join()}` : null,
    async ({ signal }) => (await sendJson('/api/locations/put-away', 'POST', { entry_ids: ids }, { signal })).data);
  const choose = data ? data.cards.length - data.obvious : 0;
  const about = data && [data.obvious > 0 && t('places.obvious', { count: data.obvious }), choose > 0 && !(phone && data.obvious) && t('places.choose', { count: choose })].filter(Boolean).join(' ');
  const title = t('home.loose', { count: ids.length });
  if (phone) {
    return (
      <div className="places-loose">
        <button type="button" className="btn btn-primary places-loose-go" onClick={onPutAway}>
          <Inbox size={24} aria-hidden="true" /><span><b>{title}</b>{about && <small>{about}</small>}</span><ArrowRight size={20} aria-hidden="true" />
        </button>
        <button type="button" className="finder-link" onClick={onOpen}>{t('places.lookThrough')}</button>
      </div>
    );
  }
  return (
    <section className="glass-panel places-loose">
      <span className="places-loose-icon"><Inbox size={24} aria-hidden="true" /></span>
      <div><b>{title}</b>{about && <span>{about}</span>}<button type="button" className="finder-link" onClick={onOpen}>{t('places.lookThrough')}</button></div>
      <div className="places-loose-cards" aria-hidden="true">{cards.slice(0, 6).map(card => <CardImage key={card.entry_id} card={card} alt="" loading="lazy" />)}</div>
      <button type="button" className="btn btn-primary" onClick={onPutAway}>{t('cards.putAway')} <ArrowRight size={18} aria-hidden="true" /></button>
    </section>
  );
}

// Every binder and box, how full each is and what is in it: what /storage shows.
export default function StorageOverview({ locations, loose, onOpen, onOpenLoose, onPutAway, onNew, onImport }) {
  const { t } = useT();
  const phone = usePhone();
  const game = useCurrentGame();
  const worth = useWorth();
  const file = useRef(null);
  const here = locations.filter(l => takesGame(l, game));
  const elsewhere = locations.filter(l => !takesGame(l, game));

  // Two lines under the bar: what it is, and how it is kept or, with several games, which.
  const about = (location) => {
    const held = Object.entries(location.games || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (location.type === 'Deck Box' && location.total_cards > 0) return [kindText(t, location), t('places.deckLives')];
    if (held.length > 1) {
      const first = held.find(([g]) => g === game) || held[0];
      const others = held.reduce((n, [g, count]) => n + (g === first[0] ? 0 : count), 0);
      return [kindText(t, location), t('places.mixed', { count: formatCount(first[1]), game: gameLabel(first[0], true), others: formatCount(others) })];
    }
    return [kindText(t, location), sortText(t, location)];
  };
  const place = (location) => {
    const percent = fillPercent(location);
    const count = t('page.fill', { count: formatCount(location.total_cards || 0), capacity: formatCount(location.total_capacity || 0) });
    const lock = !!location.locked && <Lock size={14} role="img" aria-label={t('compartment.locked')} />;
    const bar = <span className="home-bar" role="img" aria-label={`${percent}%`}><i className={percent >= 100 ? 'is-full' : undefined} style={{ width: `${percent}%` }} /></span>;
    const link = { href: routePath('storage', location.id), onClick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onOpen(location.id); } };
    const color = { background: placeColor(location, locations) };
    const of = !takesGame(location, game) && gameLabel(location.game, true);
    if (phone) {
      return (
        <li key={location.id}>
          <a {...link} className="place-row">
            <span className="place-icon" style={color}><PlaceIcon type={location.type} size={22} /></span>
            <span><span><b>{location.name} {lock}</b><span>{of || count}</span></span>{bar}</span>
          </a>
        </li>
      );
    }
    const [kind, how] = about(location);
    return (
      <li key={location.id}>
        <a {...link} className="glass-panel place-tile">
          <span className="place-head" style={color}><b>{location.name}</b><PlaceIcon type={location.type} /></span>
          <span className="place-body">
            <span><b>{count} {lock}</b><span>{worth(location)}</span></span>
            {bar}
            <span>{of ? `${kind}, ${of}` : kind}{how && <><br />{how}</>}</span>
          </span>
        </a>
      </li>
    );
  };
  const list = (rows) => <ul className={phone ? 'glass-panel place-rows' : 'place-tiles'}>{rows.map(place)}</ul>;
  const upload = <input ref={file} type="file" accept=".txt,text/plain" onChange={onImport} hidden />;

  return (
    <div className="places">
      <div className="cards-head">
        <div className="cards-title"><h2>{t('nav.storage')}</h2><p>{t('places.count', { count: here.length })}</p></div>
        <div className="cards-tools">
          {!phone && <button type="button" className="finder-chip" onClick={() => file.current.click()}><Upload size={16} aria-hidden="true" /> {t('places.import')}</button>}
          <button type="button" className="btn btn-secondary" onClick={onNew}><Plus size={18} aria-hidden="true" /> {t(phone ? 'places.newShort' : 'places.new')}</button>
        </div>
      </div>
      {upload}
      {loose.length > 0 && <Loose cards={loose} onPutAway={onPutAway} onOpen={onOpenLoose} />}
      {here.length > 0 ? list(here) : (
        <div className="find-empty">
          <p>{game && locations.length ? t('loc.noneForGame', { game: gameLabel(game, true) }) : t('loc.none')}</p>
          <button type="button" className="btn btn-primary" onClick={onNew}><Plus size={16} aria-hidden="true" /> {t('places.new')}</button>
        </div>
      )}
      {elsewhere.length > 0 && <><h3 className="places-others">{t('loc.otherGames')}</h3>{list(elsewhere)}</>}
      {phone && <button type="button" className="finder-link places-import" onClick={() => file.current.click()}><Upload size={16} aria-hidden="true" /> {t('places.import')}</button>}
    </div>
  );
}
