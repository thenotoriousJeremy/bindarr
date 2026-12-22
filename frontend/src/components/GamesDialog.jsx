import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Modal from './Modal';
import GameChoices from './GameChoices';
import { isDeviceMode } from '../apiBase';
import { useT } from '../utils/i18n';

// "Which games do you collect?", from the menu at the top (GameMenu.jsx).
export default function GamesDialog({ onClose, ...choices }) {
  const { t } = useT();
  return createPortal(
    <Modal onClose={onClose} labelledBy="games-dialog-title" className="add-card-dialog games-dialog">
      <div className="add-sheet-head">
        <h2 id="games-dialog-title">{t('game.which')}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <p>{t('game.whichHint')}{!isDeviceMode() && ` ${t('game.whichSaved')}`}</p>
      <GameChoices {...choices} />
      <p>{t('game.whichKept')}</p>
      <button type="button" className="btn btn-primary" onClick={onClose}>{t('game.done')}</button>
    </Modal>,
    document.body
  );
}
