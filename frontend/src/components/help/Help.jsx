import { X } from 'lucide-react';
import Modal from '../Modal';
import About from './About';
import Shortcuts from './Shortcuts';
import WhatsNew from './WhatsNew';
import { useT } from '../../utils/i18n';

const PAGES = { help: ['help.title', About], keys: ['help.shortcuts', Shortcuts], news: ['news.title', WhatsNew] };

// Help, and what it leads to, in one dialog. `page` is one of PAGES.
export default function Help({ page, onPage, onClose, ...rest }) {
  const { t } = useT();
  const [title, Page] = PAGES[page];
  return (
    <Modal onClose={onClose} labelledBy="help-title" overlayClassName="modal-overlay modal-overlay--sheet" className="add-card-dialog help-dialog">
      <div className="add-sheet-head">
        <h2 id="help-title">{t(title)}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <Page onPage={onPage} onClose={onClose} {...rest} />
    </Modal>
  );
}
