import { useState } from 'react';
import { OPTIONAL_TABS, hiddenTabs, toggleTab } from '../utils/navTabs';
import { NAV_TAB_META } from '../utils/navTabMeta';
import { apiErrorText } from '../utils/apiError';
import { saveUiPrefs } from '../utils/uiPrefs';
import { useT } from '../utils/i18n';
import { showsTab } from '../utils/friendsStatus';
import { useFriendsStatus } from '../utils/useFriendsStatus';

// Which tabs the menu has (utils/navTabs.js), kept on the account, so it is the same on
// every device. Not offered by a server too old to keep it.
export default function NavTabsSettings({ user, onUpdateUser, showToast }) {
  const { t } = useT();
  const [saving, setSaving] = useState(false);
  const { mode } = useFriendsStatus();   // a server without Friends has no tab to offer
  if (user?.ui_prefs === undefined) return null;
  const hidden = hiddenTabs(user);

  const toggle = async (tab) => {
    setSaving(true);
    try {
      const ui_prefs = await saveUiPrefs(user, { hidden_tabs: toggleTab(user, tab) });
      if (ui_prefs) onUpdateUser({ ...user, ui_prefs });
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'prefs.errSave'), { error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset className="form-group tabs-choice" disabled={saving}>
      <legend>{t('navTabs.title')}</legend>
      <p>{t('navTabs.hint')}</p>
      {OPTIONAL_TABS.filter(tab => showsTab(mode, tab)).map(tab => (
        <label key={tab}>
          <input type="checkbox" checked={!hidden.includes(tab)} onChange={() => toggle(tab)} />
          {t(NAV_TAB_META[tab][0])}
        </label>
      ))}
    </fieldset>
  );
}
