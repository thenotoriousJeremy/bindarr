import { useEffect, useState } from 'react';
import { sendJson } from '../../utils/request';
import FollowCard from './FollowCard';

// "Follow Jeremy", offered once: it counts as offered the moment it is on the screen, stays
// for as long as this page does, and never comes up again after that.
export default function FollowOffer({ follow, onChanged, showToast }) {
  const [offer, setOffer] = useState(!!follow && !follow.offered && !follow.following);
  useEffect(() => {
    if (offer) sendJson('/api/friends/follow/offered', 'POST').catch(() => { /* offered again next time */ });
  }, [offer]);
  if (!offer || !follow || follow.following) return null;
  return <FollowCard follow={follow} onChanged={onChanged} onDismiss={() => setOffer(false)} showToast={showToast} />;
}
