import { useT } from '../../utils/i18n';
import FollowCard from './FollowCard';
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
      <PeopleHere friends={data.friends} onAdded={onAdded} showToast={showToast} />
      {!data.follow?.following && <FollowCard follow={data.follow} onChanged={refetch} showToast={showToast} />}
    </section>
  );
}
