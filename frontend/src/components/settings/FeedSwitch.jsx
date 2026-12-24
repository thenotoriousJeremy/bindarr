import { useState } from 'react';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { friendsStatus } from '../../utils/friendsStatus';
import { useFriendsStatus } from '../../utils/useFriendsStatus';
import { useT } from '../../utils/i18n';
import SettingsSwitch from './SettingsSwitch';

// The feed, all of it: off, nothing is posted, friends get no answer and there is no tab.
// The checkbox above it only moves the tab to the account menu.
export default function FeedSwitch({ showToast }) {
  const { t } = useT();
  const { mode, closed } = useFriendsStatus();
  const [saving, setSaving] = useState(false);
  if (!mode || mode === 'off') return null;

  const change = async (on) => {
    setSaving(true);
    try {
      await sendJson('/api/friends/profile', 'PUT', on ? { closed: false } : { enabled: false });
      await friendsStatus.check();
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'common.errSave'), { error: true });
    } finally {
      setSaving(false);
    }
  };
  return <SettingsSwitch label={t('nav.friends')} hint={t('friends.feedHint')} checked={!closed} onChange={change} disabled={saving} />;
}
