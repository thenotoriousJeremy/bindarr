import { X } from 'lucide-react';
import Modal from '../Modal';
import { useT } from '../../utils/i18n';

// The deck screens' dialogs: a heading with a close button, what is in it, and
// `foot` for the buttons under a line.
export default function DeckDialog({ title, onClose, dirty, wide = false, foot, children }) {
  const { t } = useT();
  return (
    <Modal onClose={onClose} label={title} dirty={dirty} closeOnBackdrop={false} className={`glass-panel deck-dialog${wide ? ' deck-dialog--wide' : ''}`}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')}><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="deck-dialog-body">{children}</div>
      {foot && <footer>{foot}</footer>}
    </Modal>
  );
}
