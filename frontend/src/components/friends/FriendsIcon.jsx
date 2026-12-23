import { Users } from 'lucide-react';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import './friendsIcon.css';

// How much is waiting under Friends, on the icon that leads there: new posts, new reactions
// to one's own, requests to answer, and posts of one's own to approve. It reads the number
// itself, so nothing around it (the whole app, for the tab bar) is drawn again when that
// changes.
export function FriendsCount({ children }) {
  const { count } = useFriendsStatus();
  return (
    <span className="friends-count">
      {children}
      {count > 0 && <span className="friends-count-number" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </span>
  );
}

export default function FriendsIcon(props) {
  return <FriendsCount><Users {...props} /></FriendsCount>;
}
