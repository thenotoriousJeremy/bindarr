import { ChevronLeft } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { useBackGuard } from '../../utils/useBackGuard';
import Feed from './Feed';
import { Avatar } from './parts';

// A person and their posts, for the two who have no shelf to look at: oneself, and somebody
// who is only followed (a friend's page is FriendPage.jsx). `who` is whose posts, as Feed has
// it, and `children` the buttons beside the name.
export default function ProfilePage({ name, picture, who, active, onClose, feed, showToast, children }) {
  const { t } = useT();
  useBackGuard(who !== 'mine', onClose);   // one's own page has an address, which does that
  return (
    <>
      <header className="friend-page-head">
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.back')}><ChevronLeft size={18} /></button>
        <Avatar name={name} picture={picture} large />
        <h2>{name}</h2>
        {children}
      </header>
      <Feed {...feed} active={active} who={who} only showToast={showToast} />
    </>
  );
}
