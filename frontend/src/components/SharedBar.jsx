import { Undo2, Users } from 'lucide-react';
import { useT } from '../utils/i18n';

// On every page of somebody else's collection: whose it is, and the way back.
export default function SharedBar({ owner, onLeave }) {
  const { t } = useT();
  return (
    <div className="offline-bar shared-bar" role="note">
      <Users size={18} aria-hidden="true" />
      <span><b>{t('shared.of', { name: owner.username })}</b></span>
      <button type="button" onClick={onLeave}><Undo2 size={16} aria-hidden="true" /> {t('shared.back')}</button>
    </div>
  );
}
