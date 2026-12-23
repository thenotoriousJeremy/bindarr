import { useState } from 'react';
import { Check } from 'lucide-react';
import CardImage from '../CardImage';
import { displayName } from '../../utils/languages';
import { formatCount } from '../../utils/translate';
import { lineOf, standing } from '../../utils/collectionImport';
import { useT } from '../../utils/i18n';

const AT_ONCE = 100;

function Ask({ ask, answer, onYes, onOther, disabled }) {
  const { t } = useT();
  const { card, sure, out } = standing(ask, answer);
  const line = lineOf(ask) || t('importer.rowLabel', { row: String(ask.rows[0]) });
  return (
    <li className={out ? 'is-out' : undefined}>
      <span className="import-line">{line}</span>
      <span className="import-copies">{formatCount(ask.quantity)}</span>
      <span className="import-off">{t(`importer.off.${ask.off}`)}</span>
      <span className="import-guess">
        {card && <CardImage card={card} alt="" loading="lazy" />}
        {card && <span><b>{displayName(card)}</b><small>{[card.set_name || card.set_id, card.number && `#${card.number}`].filter(Boolean).join(' · ')}</small></span>}
      </span>
      <span className="import-answer">
        {out && <small>{t('importer.staysOut')}</small>}
        <span>
          {card && (
            <button type="button" className="finder-chip" aria-pressed={sure} disabled={disabled} onClick={() => onYes(ask, card, sure)} aria-label={t('importer.yesTo', { name: displayName(card), line })}>
              <Check size={16} aria-hidden="true" /> {t('importer.yes')}
            </button>
          )}
          <button type="button" className="finder-chip" disabled={disabled} onClick={() => onOther(ask)} aria-label={t('importer.anotherFor', { line })}>{t(card ? 'importer.another' : 'importer.findIt')}</button>
        </span>
      </span>
    </li>
  );
}

// Lines of a list that name no one card for certain, each with the card it could be and
// what is off about it. `answers` are the page's (utils/collectionImport.js standing).
export default function ImportAsks({ asks, answers, label, guess = 'importer.col.guess', onYes, onOther, disabled }) {
  const { t } = useT();
  const [shown, setShown] = useState(AT_ONCE);
  return (
    <>
      <div className="import-head" aria-hidden="true">
        {['importer.col.line', 'importer.col.copies', 'importer.col.off', guess, 'importer.col.answer'].map(key => <span key={key}>{t(key)}</span>)}
      </div>
      <ul className="import-asks" aria-label={label}>
        {asks.slice(0, shown).map(ask => <Ask key={ask.key} ask={ask} answer={answers[ask.key]} onYes={onYes} onOther={onOther} disabled={disabled} />)}
      </ul>
      {asks.length > shown && <button type="button" className="finder-link import-more" onClick={() => setShown(shown + AT_ONCE)}>{t('importer.showMore', { count: Math.min(AT_ONCE, asks.length - shown) })}</button>}
    </>
  );
}
