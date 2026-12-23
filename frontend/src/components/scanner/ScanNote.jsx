import { CircleAlert, CircleCheck } from 'lucide-react';
import CardImage from '../CardImage';
import LangFallbackNote from './LangFallbackNote';
import { whichTitle } from './scanMatch';
import { displayName } from '../../utils/languages';
import { placeText } from '../../utils/finder';
import { useT } from '../../utils/i18n';

// One thing the scanner asks about (utils/scanSession.js), with its answers. The same over
// the camera and in the list. onChoose(question) opens the picker, onAnswer(id, card)
// answers it.
export function ScanQuestion({ question, onChoose, onAnswer, disabled }) {
  const { t } = useT();
  const { id, kind, times, card } = question;
  const which = kind === 'which';
  const cards = which ? question.cards : [card];
  const title = which ? whichTitle(t, cards) : displayName(card);
  let about = question.text;
  if (which && question.unknown) about = t('scan.maybeNone');
  else if (which) about = question.alike > 1 ? t('scan.lookAlike', { count: question.alike }) : t('scan.closestIs', { name: displayName(cards[0]) });
  if (which && times > 1) about = t('scan.scannedTimes', { what: about, count: times });
  if (kind === 'again') about = t('scan.again');
  return (
    <div className="scan-question" role="group" aria-label={title}>
      <span className="scan-pics">{cards.slice(0, 2).map(one => <CardImage key={one.id} card={one} alt="" />)}</span>
      <p><b>{title}</b><small>{about}</small></p>
      <span className="scan-answers">
        {which && <button type="button" className="count-add" disabled={disabled} onClick={() => onChoose(question)}>{t('scan.choose')}</button>}
        {kind === 'again' && <button type="button" className="count-add" disabled={disabled} onClick={() => onAnswer(id, card)}>{t('scan.addMore', { count: times })}</button>}
        {kind === 'failed' && <button type="button" className="count-add" disabled={disabled} onClick={() => onAnswer(id, card)}>{t('finder.retry')}</button>}
        {!which && <button type="button" className="finder-link" onClick={() => onAnswer(id, null)}>{t(kind === 'again' ? 'scan.sameOne' : 'scan.leaveOut')}</button>}
      </span>
    </div>
  );
}

// What became of the last scan, over the camera. `values` says where a copy went once that
// is known. onOther(note) is "Not this one?".
export default function ScanNote({ note, questions, values, offline, phone, onChoose, onAnswer, onOther }) {
  const { t } = useT();
  const question = note?.kind === 'ask' && questions.find(q => q.id === note.id);
  const { kind, card, ids, trouble, others } = note || {};
  const place = kind === 'added' && values.get(ids.at(-1))?.place;
  const name = card && displayName(card);
  let body = null;
  if (offline) {
    body = <div className="scan-said"><CircleAlert size={20} aria-hidden="true" /><p>{t('scan.offline')}</p></div>;
  } else if (question) {
    body = <ScanQuestion question={question} onChoose={onChoose} onAnswer={onAnswer} />;
  } else if (kind === 'bad') {
    body = <div className="scan-said scan-said--bad"><CircleAlert size={20} aria-hidden="true" /><p>{note.text}</p></div>;
  } else if (card) {
    const from = [card.set_name, card.number && `#${card.number}`].filter(Boolean).join(' ');
    body = (
      <div className="scan-said">
        {kind === 'added' ? <CircleCheck size={20} className="scan-ok" aria-hidden="true" /> : <span className="spinner finder-spinner" />}
        <p>
          <b>{phone && kind === 'added' && !trouble ? t('scan.addedName', { name }) : name}</b>
          {trouble ? ` ${trouble}` : !phone && <small>{kind === 'added' ? t('scan.addedFrom', { from }) : from}</small>}
          {place && <small>{placeText(t, place)}</small>}
          <LangFallbackNote card={card} />
        </p>
        {kind === 'added' && others?.rest.length > 0 && <button type="button" className="finder-link" onClick={() => onOther(note)}>{t('scan.notThisOne')}</button>}
      </div>
    );
  }
  // It is there before it says anything, or a screen reader would not read the first note.
  return <div className="scan-note" role="status">{body}</div>;
}
