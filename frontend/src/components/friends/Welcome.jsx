import { useT } from '../../utils/i18n';
import FollowOffer from './FollowOffer';
import PeopleHere from './PeopleHere';

// The feed of somebody without friends: what there is to do about it. Bindarr opens on this
// page, so it must never be an empty one. "Add a friend" is right above it, on every view.
export default function Welcome({ data, refetch, onAdded, showToast }) {
  const { t } = useT();
  return (
    <section className="friend-panel">
      <div>
        <h2>{t('friends.welcome')}</h2>
        <p className="friend-hint">{t('friends.noFriends')}</p>
      </div>
      {/* First, since it is only here once and the list can be long. */}
      <FollowOffer follow={data.follow} onChanged={refetch} showToast={showToast} />
      <PeopleHere friends={data.friends} onAdded={onAdded} showToast={showToast} />
    </section>
  );
}
