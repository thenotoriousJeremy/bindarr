import { useState, useEffect, useRef, lazy, Suspense, memo } from 'react';
import { useT } from '../utils/i18n';
import { useShownGames } from '../utils/currentGame';
import { fetchJson } from '../utils/request';
import { isDeviceMode } from '../apiBase';
import InstanceSettings from './InstanceSettings';
import NotificationSettings from './NotificationSettings';
import DeviceSection from './settings/DeviceSection';
import SharingSection from './settings/SharingSection';
import PasswordSection from './settings/PasswordSection';
import KeysSection from './settings/KeysSection';
import BackupSection from './settings/BackupSection';
import LookSection from './settings/LookSection';
import GamesSection from './settings/GamesSection';
import PricesSection from './settings/PricesSection';
import SectionNav from './settings/SectionNav';
import { sectionIds } from './settings/sections';
import { useSectionNav } from './settings/useSectionNav';
import './settings/settings.css';

// Device mode only; a server-mode build never loads the download manager.
const DeviceScanSetup = lazy(() => import('./DeviceScanSetup'));

// The page shell: one file per section in ./settings, and here only what more
// than one of them reads.
// onDataChanged: an import, restore or precon import wrote cards, so the other
// open tabs (and useApi's cache) must refetch.
function Settings({ active = true, statsTrigger, user, onUpdateUser, showToast, onLeaveDevice, onDataChanged }) {
  const { t } = useT();
  const dataChanged = () => { if (onDataChanged) onDataChanged(); };
  // Device mode (no server): sharing, passwords and the read-only API key all
  // exist for other people or other machines, so their panels are left out.
  const deviceMode = isDeviceMode();

  // Sharing and the API key both write links to this server.
  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  // Picked in Games and in Prices. Other sections read them while drawing, so a change has to
  // redraw the page.
  useShownGames();

  useEffect(() => {
    fetchJson('/api/settings')
      .then(({ data }) => {
        if (data) setPublicBaseUrl(data.public_base_url || '');
      })
      .catch(() => {});
  }, []);

  const origin = publicBaseUrl || `${window.location.protocol}//${window.location.host}`;

  const pageRef = useRef(null);
  const ids = sectionIds(deviceMode);
  const { present, current, goTo } = useSectionNav({ rootRef: pageRef, ids, active });

  // Drawn in the order sectionIds gives.
  const sections = {
    look: <LookSection user={user} onUpdateUser={onUpdateUser} showToast={showToast} />,
    games: <GamesSection user={user} onUpdateUser={onUpdateUser} showToast={showToast} />,
    prices: <PricesSection user={user} onUpdateUser={onUpdateUser} showToast={showToast} onChanged={dataChanged} />,
    sharing: <SharingSection active={active} statsTrigger={statsTrigger} user={user} onUpdateUser={onUpdateUser} showToast={showToast} origin={origin} />,
    backup: <BackupSection showToast={showToast} onDataChanged={onDataChanged} />,
    // Sent by a server; a phone-only install has none to send them.
    notifications: <NotificationSettings isAdmin={user?.role === 'admin'} showToast={showToast} />,
    password: <PasswordSection user={user} onUpdateUser={onUpdateUser} showToast={showToast} />,
    keys: <KeysSection user={user} onUpdateUser={onUpdateUser} showToast={showToast} deviceMode={deviceMode} origin={origin} />,
    device: <DeviceSection onLeaveDevice={onLeaveDevice} />,
    scanning: (
      <Suspense fallback={null}>
        <DeviceScanSetup showToast={showToast} />
      </Suspense>
    ),
    data: <InstanceSettings showToast={showToast} deviceMode />,
  };

  return (
    <div ref={pageRef} className="settings-page" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <h2>{t('settings.title')}</h2>

      <div className="settings-layout">
        <SectionNav sections={present} current={current} onJump={goTo} />
        <div className="settings-grid">
          {ids.map(id => <div key={id} data-section={id} className="settings-section">{sections[id]}</div>)}
        </div>
      </div>
    </div>
  );
}

export default memo(Settings);
