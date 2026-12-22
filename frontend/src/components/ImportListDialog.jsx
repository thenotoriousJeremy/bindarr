import { useId, useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import Modal from './Modal';
import { formatOfText, importFormatFor, readFileText } from '../utils/collectionImport';
import { currentGame } from '../utils/currentGame';
import { useT } from '../utils/i18n';

// Where a list of cards comes from: a file, or text pasted here. `onRead` gets it as
// ImportPreviewModal takes it ({ name, format, data, game }), which shows what it holds
// before anything is imported. A list that names no game is of the one being looked at.
export default function ImportListDialog({ onRead, onClose, showToast }) {
  const { t } = useT();
  const titleId = useId();
  const fileInput = useRef(null);
  // A Magic list, as the apps write one.
  const example = currentGame() === 'mtg' ? '\n1 Sol Ring (C21) 263\n4 Lightning Bolt (2X2) 117' : '';
  const [text, setText] = useState('');

  const readFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    try {
      onRead({ name: file.name, format: importFormatFor(file.name), data: await readFileText(file), game: currentGame() });
    } catch {
      showToast(t('settings.errReadFile'));
    }
  };

  return (
    <Modal onClose={onClose} labelledBy={titleId} dirty={!!text.trim()} overlayClassName="modal-overlay modal-overlay--sheet" className="add-card-dialog">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
        <h3 id={titleId} style={{ color: 'var(--text-strong)', fontSize: '1.25rem', margin: 0 }}>{t('importList.title')}</h3>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')} style={{ borderRadius: '50%', flexShrink: 0 }}><X size={18} /></button>
      </div>
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', margin: 0 }}>{t('addCards.importFileHint')}</p>
      <button type="button" className="btn btn-secondary" style={{ alignSelf: 'flex-start' }} onClick={() => fileInput.current.click()}>
        <Upload size={16} aria-hidden="true" /> <span>{t('importList.chooseFile')}</span>
      </button>
      <input ref={fileInput} type="file" accept=".csv,.txt" onChange={readFile} hidden />
      <textarea
        className="input-control" rows={8} value={text} onChange={(e) => setText(e.target.value)}
        aria-label={t('importList.paste')} placeholder={t('importList.paste') + example}
        style={{ width: '100%', resize: 'vertical', fontFamily: 'inherit' }}
      />
      <button type="button" className="btn btn-primary" style={{ alignSelf: 'flex-end' }} disabled={!text.trim()}
        onClick={() => onRead({ name: t('importList.pasted'), format: formatOfText(text), data: text, game: currentGame() })}>
        {t('importList.next')}
      </button>
    </Modal>
  );
}
