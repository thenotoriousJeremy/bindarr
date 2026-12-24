import { useState } from 'react';
import { Plus } from 'lucide-react';
import CardImage from '../CardImage';
import Price from '../Price';
import { GRADES, printingLabel } from '../../utils/cardOptions';
import { displayName, getLanguagesForGame, langLabel, setReference } from '../../utils/languages';
import { finishPrice, finishesOf, usualFinish } from '../../utils/addFlow';
import { gradeWords, labelFinish, labelText, slabName } from '../../utils/slab';
import { fillParts, formatCount } from '../../utils/translate';
import { resolveCardPrice } from '../../utils/resolveCardPrice';
import { loadStoredUser } from '../../utils/storedUser';
import { usePrinting } from '../../utils/usePrinting';
import { useT } from '../../utils/i18n';

// The slab as it lies there: the case, its label, the card.
function Slab({ card, grader, grade, words, number }) {
  return (
    <div className="slab" aria-hidden="true">
      <div className="slab-label">
        <span>
          <small>{setReference(card)}</small>
          <b>{displayName(card)}</b>
          {number && <small>{number}</small>}
        </span>
        <span>
          <strong>{grade || grader}</strong>
          <small>{grade ? grader : words}</small>
        </span>
      </div>
      <CardImage card={card} alt="" />
    </div>
  );
}

const NO_GRADE = 'none';

// One slab, before it goes in: what it is, what is to be said about the copy, and the
// button that adds it. `cert` is what the grader said of it, or null where the card was
// picked by hand; then the grade is asked for. `number` is what stands on the label.
// onAdd(card, copy, box) adds it, and onWrong picks another card. One the user has already
// (`held`) is only shown.
export default function SlabCard({ card, cert, grader, number, language: start, held = false, boxes, box, onBox, problem, busy, disabled, onAdd, onWrong }) {
  const { t } = useT();
  const { shown, language, changeLanguage } = usePrinting(card, start);
  const [asked, setAsked] = useState('');
  const [picked, setPicked] = useState(null);
  const [paid, setPaid] = useState('');
  const finish = picked || labelFinish(cert, shown);
  // A cert without a grade is of a card that has none. By hand that has to be said, or a
  // grade is soon forgotten.
  const grade = cert ? (cert.grade ?? '') : asked === NO_GRADE ? '' : asked;
  const words = cert ? gradeWords(cert.grade_label) : '';
  // The price of another finish would mislead: a first edition is worth many times the rest.
  const value = finishPrice(shown, finish) || (finish === usualFinish(shown, card.game) ? resolveCardPrice(shown, finish) : 0);
  const languages = getLanguagesForGame(card.game);
  const today = loadStoredUser()?.default_price_paid !== false;

  const add = (e) => {
    e.preventDefault();
    onAdd(shown, {
      printing: finish, condition: 'Near Mint', language, grader, grade: grade === '' ? null : Number(grade), cert_number: number || null,
      // Left out when blank, so that the owner's default applies.
      ...(paid.trim() ? { purchase_price: parseFloat(paid) } : {}),
    }, box);
  };

  return (
    <div className="slab-look">
      <Slab card={shown} grader={grader} grade={grade} words={words} number={number} />
      <form className="slab-form" onSubmit={add}>
        <div>
          <h3>{displayName(shown)}</h3>
          <p className="slab-from">{[shown.set_name, shown.number && `#${shown.number}`, printingLabel(t, finish, card.game)].filter(Boolean).join(' · ')}</p>
          {!held && <button type="button" className="finder-link" onClick={onWrong}>{t('scan.notThisOne')}</button>}
        </div>
        {cert && (
          <div>
            <p><b>{[slabName(grader, grade), words].filter(Boolean).join(' · ')}</b></p>
            <p className="slab-says">{labelText(cert)}</p>
            {cert.population > 0 && grade !== '' && (
              <p className="slab-says">{t(cert.population_higher > 0 ? 'slab.population' : 'slab.populationTop', { count: cert.population, higher: formatCount(cert.population_higher || 0) })}</p>
            )}
          </div>
        )}
        {value > 0 && <p className="slab-worth">{fillParts(t('slab.ungraded'), { price: <b key="price"><Price value={value} currency={shown.price_currency} /></b> })}</p>}

        {!held && <div className="add-fields">
          {!cert && (
            <label className="add-field">
              <span>{t('card.grade')}</span>
              <select className="select-control" required value={asked} onChange={(e) => setAsked(e.target.value)}>
                <option value="" disabled>{t('slab.pickGrade')}</option>
                {GRADES.map(g => <option key={g} value={g}>{g}</option>)}
                <option value={NO_GRADE}>{t('card.gradeNone')}</option>
              </select>
            </label>
          )}
          <label className="add-field">
            <span>{t('find.col.finish')}</span>
            <select className="select-control" value={finish} onChange={(e) => setPicked(e.target.value)}>
              {finishesOf(card.game).map(p => <option key={p} value={p}>{printingLabel(t, p, card.game)}</option>)}
            </select>
          </label>
          {languages.length > 1 && (
            <label className="add-field">
              <span>{t('card.language')}</span>
              <select className="select-control" value={language} onChange={(e) => changeLanguage(e.target.value)}>
                {languages.map(l => <option key={l.code} value={l.name}>{langLabel(l.code)}</option>)}
              </select>
            </label>
          )}
          <label className="add-field">
            <span>{t('card.purchasePrice')}</span>
            <input className="input-control" type="number" inputMode="decimal" min="0" step="0.01" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder={today ? t('addFlow.paidDefault') : '0.00'} />
          </label>
          <label className="add-field">
            <span>{t('add.where')}</span>
            <select className="select-control" value={box ? box.id : ''} onChange={(e) => onBox(e.target.value)}>
              <option value="">{t('cards.unsorted')}</option>
              {boxes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        </div>}
        {problem && <p className="finder-note finder-note--bad" role="alert">{problem}</p>}
        {!held && (
          <button type="submit" className="btn btn-primary" disabled={busy || disabled}>
            {busy ? <span className="spinner finder-spinner" /> : <Plus size={18} aria-hidden="true" />} {t('common.add')}
          </button>
        )}
      </form>
    </div>
  );
}
