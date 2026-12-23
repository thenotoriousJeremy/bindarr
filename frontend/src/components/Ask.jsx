import { useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Modal from './Modal';
import { answer, getQuestion, subscribeQuestion } from '../utils/ask';
import { useT } from '../utils/i18n';

const no = () => answer(false);

function Question({ question }) {
  const { t } = useT();
  const { title, text, name, field } = question;
  const [typed, setTyped] = useState(field?.value || '');
  const ready = field ? field.optional || !!typed.trim() : !name || typed.trim().toLowerCase() === name.trim().toLowerCase();
  return (
    <Modal onClose={no} labelledBy="ask-title" describedBy={text ? 'ask-text' : undefined} overlayClassName="modal-overlay modal-overlay--ask" className="glass-panel ask">
      <form onSubmit={(e) => { e.preventDefault(); if (ready) answer(field ? typed.trim() : true); }}>
        <h2 id="ask-title">{title}</h2>
        {text && <p id="ask-text">{text}</p>}
        {name && (
          <label className="form-group">
            {t('ask.typeName', { name })}
            <input className="input-control" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} data-autofocus />
          </label>
        )}
        {field && (
          <label className="form-group">
            {field.label}
            <input className="input-control" value={typed} onChange={(e) => setTyped(e.target.value)} onFocus={(e) => e.target.select()} maxLength={field.max} autoComplete="off" data-autofocus />
          </label>
        )}
        <div className="ask-foot">
          <button type="button" className="btn btn-secondary" onClick={no} data-autofocus={name || field ? undefined : true}>{question.no || t('common.cancel')}</button>
          <button type="submit" className={`btn ${question.safe ? 'btn-primary' : 'btn-danger'}`} disabled={!ready}>{question.yes}</button>
        </div>
      </form>
    </Modal>
  );
}

// The question that is open (utils/ask.js), over everything else.
export default function Ask() {
  const question = useSyncExternalStore(subscribeQuestion, getQuestion, getQuestion);
  return question && createPortal(<Question key={question.id} question={question} />, document.body);
}
