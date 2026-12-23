import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, Search, X } from 'lucide-react';
import Modal from '../Modal';
import LangFallbackNote from './LangFallbackNote';
import { RowBody } from '../finder/FinderRow';
import { findCards, namedCards, whichTitle } from './scanMatch';
import { cardRow } from '../../utils/finder';
import { displayName } from '../../utils/languages';
import { failureText } from '../../utils/apiError';
import { formatCount } from '../../utils/translate';
import { LatestRequest, isAbortError } from '../../utils/request';
import { usePhone } from '../../utils/useMediaQuery';
import { useT } from '../../utils/i18n';

// "Which card is it?": the photo, the cards closest to it, and a field that finds any other
// by its name or number. `what` is { cards, rest, photo, game, lang, unknown }: `cards` are
// looked up already, `rest` are further candidates of the scan, looked up as this opens, and
// `photo` is null where nothing was photographed. With `typing` it opens in the field.
//
// onPick(card) is the answer; onNone, where the question can be left out, that it is none.
export default function WhichCard({ what, typing = false, onPick, onNone, onClose }) {
  const { t } = useT();
  const phone = usePhone();
  const titleId = useId();
  const { game, lang, photo, rest } = what;

  const [closest, setClosest] = useState(what.cards);
  const [looking, setLooking] = useState(rest.length > 0);
  useEffect(() => {
    if (!rest.length) return undefined;
    let gone = false;
    namedCards(rest, { game, lang }).catch(() => []).then(more => {
      if (gone) return;
      setClosest(cards => [...cards, ...more.filter(card => !cards.some(c => c.id === card.id))]);
      setLooking(false);
    });
    return () => { gone = true; };
  }, [rest, game, lang]);

  // What was looked for: { title, cards } or { error }, or null before.
  const [line, setLine] = useState('');
  const [found, setFound] = useState(null);
  const [asking, setAsking] = useState(false);
  const requests = useRef(null);
  if (!requests.current) requests.current = new LatestRequest();
  useEffect(() => { const all = requests.current; return () => all.cancel(); }, []);
  const ask = async (by, title) => {
    const { signal, isLatest } = requests.current.begin();
    setAsking(true);
    try {
      const cards = await findCards({ game, lang, photo, signal, ...by });
      if (isLatest()) setFound({ title, cards });
    } catch (err) {
      if (isAbortError(err) || !isLatest()) return;
      setFound({ error: failureText(t, err, 'finder.noAnswer') });
    }
    setAsking(false);
  };
  const look = (e) => { e.preventDefault(); if (line.trim()) ask({ q: line.trim() }, t('finder.group.cards')); };
  const clear = () => { requests.current.cancel(); setAsking(false); setLine(''); setFound(null); };

  // Asked for by the English name where the card has one: what its printings share.
  const [first] = closest;
  const list = (cards) => (
    <ul className="which-list">
      {cards.map(card => (
        <li key={card.id} className="finder-row">
          <RowBody row={cardRow({ card })} words={[]} game={game} chips={[]} phone={phone} />
          <button type="button" className="count-add" onClick={() => onPick(card)} aria-label={t('scan.itsThisCard', { name: displayName(card), from: `${card.set_name} #${card.number}` })}>
            <Check size={16} aria-hidden="true" /> <span>{t('scan.itsThis')}</span>
          </button>
          <LangFallbackNote card={card} />
        </li>
      ))}
    </ul>
  );

  return createPortal(
    <Modal onClose={onClose} labelledBy={titleId} overlayClassName="modal-overlay modal-overlay--sheet" className="which-card">
      <div className="add-sheet-head">
        <h2 id={titleId}>{whichTitle(t, what.cards)}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <form className="finder-box" onSubmit={look} role="search">
        <Search size={18} className="finder-glass" aria-hidden="true" />
        <input className="finder-input" type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false} autoFocus={typing} value={line} onChange={(e) => setLine(e.target.value)} placeholder={t('scan.typeHint')} aria-label={t('scan.typeHint')} />
        {asking && <span className="spinner finder-spinner" />}
        {line && <button type="button" className="finder-tool" onClick={clear} aria-label={t('finder.clear')}><X size={18} aria-hidden="true" /></button>}
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('scan.backToCamera')} title={t('scan.backToCamera')}><Camera size={18} aria-hidden="true" /></button>
      </form>

      <div className="which-body">
        {found && (
          <section>
            {found.error ? <p className="finder-note finder-note--bad" role="alert">{found.error}</p> : (
              <>
                <div className="finder-head"><span><b>{found.title}</b> {formatCount(found.cards.length)}</span></div>
                {found.cards.length ? list(found.cards) : <p className="finder-note">{t('scan.noneFound')}</p>}
              </>
            )}
          </section>
        )}
        {(photo || closest.length > 0) && (
          <section className="which-closest">
            {photo && <img src={photo.image} alt={t('scan.yourPhoto')} className={photo.cropped ? 'which-cut' : undefined} />}
            <div className="which-about">
              <div className="finder-head"><b>{t('scan.closest')}</b></div>
              {what.unknown && <p className="finder-note">{t('scan.unknown')}</p>}
              {!closest.length && !looking && <p className="finder-note">{t('scan.nothingClose')}</p>}
            </div>
            <div className="which-cards">
              {closest.length > 0 && list(closest)}
              {looking && <p className="finder-note"><span className="spinner finder-spinner" /> {t('scan.lookingUp')}</p>}
              {first && !found && <button type="button" className="finder-link" disabled={asking} onClick={() => ask({ name: first.name }, t('scan.printingsOf', { name: displayName(first) }))}>{t('scan.everyPrinting', { name: displayName(first) })}</button>}
            </div>
          </section>
        )}
      </div>
      {onNone && <button type="button" className="finder-link which-none" onClick={onNone}>{t('run.noneOfThem')}</button>}
    </Modal>, document.body);
}
