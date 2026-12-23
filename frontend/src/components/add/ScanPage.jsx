import { Suspense, lazy, memo, useEffect, useState } from 'react';
import DemoNotice from './DemoNotice';
import CameraScanner from '../CameraScanner';
import { useScanSession } from './useScanSession';
import { isDeviceMode } from '../../apiBase';
import { takesGame } from '../../utils/games';
import { useApi } from '../../utils/useApi';
import { useOneGame } from '../../utils/currentGame';
import { useOpeningUnit } from '../../utils/openingUnit';

// Only a phone without a server needs it: it downloads what the phone scans with.
const DeviceScanSetup = lazy(() => import('../DeviceScanSetup'));
const DEMO = !!import.meta.env.VITE_DEMO;

// "Scan with the camera". The page stays and keeps what was scanned, also when the game
// changes; the scanner is only there while the page is shown, and with it the camera.
// onLeave closes it on a phone, where it fills the screen, and onDone leads to the cards.
function ScanPage({ active = true, offline = false, onChanged, onLeave, onDone, showToast, onShowCopy, onProposeTrade, onViewTrade }) {
  const [game, pickGame] = useOneGame('scan');
  // Opening a box of one game starts the scanner in it.
  const unit = useOpeningUnit();
  useEffect(() => { if (unit) pickGame?.(unit.game); }, [unit]); // eslint-disable-line react-hooks/exhaustive-deps
  // The boxes are read again each time the page is come back to.
  const [visit, setVisit] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) { setWasActive(active); if (active) setVisit(n => n + 1); }
  const { data: locations } = useApi(DEMO ? null : '/api/locations', null, { deps: [visit] });
  const boxes = (Array.isArray(locations) ? locations : []).filter(l => takesGame(l, game));
  const session = useScanSession({ active, boxes, onChanged, showToast });

  if (DEMO) return <DemoNotice />;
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
