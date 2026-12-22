import { useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../Modal';
import { useT } from '../../utils/i18n';
import { lastFilingChoice, rememberFilingChoice } from '../../utils/filingChoice';
import './PageMenu.css';
import './SortChoice.css';

// Filing the Unsorted cards into the open container: says how many and where,
// and asks how. It is also the confirmation filing all of them needs.
export default function FileCardsDialog({ count, target, onGuided, onAll, onClose }) {
  const { t } = useT();
  const [how, setHow] = useState(lastFilingChoice);
  const submit = (e) => {
    e.preventDefault();
    rememberFilingChoice(how);
    onClose();
    (how === 'all' ? onAll : onGuided)();
  };
  const option = (value, title, hint) => (
    <label className={`sort-choice-option${how === value ? ' is-checked' : ''}`}>
      <input type="radio" name="filingChoice" checked={how === value} onChange={() => setHow(value)} data-autofocus={how === value || undefined} />
      <span>
        <strong>{title}</strong>
        <span className="sort-choice-hint">{hint}</span>
      </span>
    </label>
  );
  return createPortal(
    <Modal onClose={onClose} labelledBy="file-cards-title" className="glass-panel page-dialog">
      <form onSubmit={submit} className="page-dialog-form">
        <h3 id="file-cards-title">{t('loc.fileCards')}</h3>
        <p className="file-cards-summary">{t('loc.fileCardsSummary', { count, name: target.name })}</p>
        {target.locked ? <p className="file-cards-summary" role="alert">{t('loc.fileCardsLocked')}</p> : (
          <fieldset className="sort-choice">
            <legend>{t('loc.fileHow')}</legend>
            {option('guided', t('loc.fileGuided'), t('loc.fileGuidedHint'))}
            {option('all', t('loc.fileAll'), t('loc.fileAllHint'))}
          </fieldset>
        )}
        <div className="page-dialog-buttons">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={!!target.locked}>{t('loc.fileCards')}</button>
        </div>
      </form>
    </Modal>,
    document.body,
  );
}
