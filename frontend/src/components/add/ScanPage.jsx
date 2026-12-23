import { Suspense, lazy, memo, useState } from 'react';
import { Camera } from 'lucide-react';
import CameraScanner from '../CameraScanner';
import { useScanSession } from './useScanSession';
import { isDeviceMode } from '../../apiBase';
import { takesGame } from '../../utils/games';
import { useApi } from '../../utils/useApi';
import { useOneGame } from '../../utils/currentGame';
import { useT } from '../../utils/i18n';

// Only a phone without a server needs it: it downloads what the phone scans with.
const DeviceScanSetup = lazy(() => import('../DeviceScanSetup'));
const DEMO = !!import.meta.env.VITE_DEMO;

// "Scan with the camera". The page stays and keeps what was scanned, also when the game
// changes; the scanner is only there while the page is shown, and with it the camera.
// onLeave closes it on a phone, where it fills the screen, and onDone leads to the cards.
function ScanPage({ active = true, offline = false, onChanged, onLeave, onDone, showToast, onShowCopy, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const [game, pickGame] = useOneGame();
  // The boxes are read again each time the page is come back to.
  const [visit, setVisit] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) { setWasActive(active); if (active) setVisit(n => n + 1); }
  const { data: locations } = useApi(DEMO ? null : '/api/locations', null, { deps: [visit] });
  const boxes = (Array.isArray(locations) ? locations : []).filter(l => takesGame(l, game));
  const session = useScanSession({ active, boxes, onChanged, showToast });

  if (DEMO) {
    return (
      <div className="glass-panel" style={{ maxWidth: '520px', margin: '2rem auto', padding: '2rem', textAlign: 'center' }}>
        <Camera size={40} style={{ color: 'var(--accent-yellow)', marginBottom: '1rem' }} />
        <h2 style={{ fontSize: '1.2rem', color: 'var(--text-strong)', marginBottom: '0.75rem' }}>{t('demo.unavailableTitle')}</h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.5 }}>{t('demo.unavailableBody')}</p>
      </div>
    );
  }
  if (!active) return null;
  const scanner = (
    <CameraScanner
      game={game} pickGame={pickGame} boxes={boxes} session={session} offline={offline} onLeave={onLeave} onDone={onDone} onChanged={onChanged}
      showToast={showToast} onShowCopy={onShowCopy} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade}
    />
  );
  return isDeviceMode() ? <Suspense fallback={null}><DeviceScanSetup gate showToast={showToast}>{scanner}</DeviceScanSetup></Suspense> : scanner;
}

// App draws on every toast, and what it passes here stays the same.
export default memo(ScanPage);
