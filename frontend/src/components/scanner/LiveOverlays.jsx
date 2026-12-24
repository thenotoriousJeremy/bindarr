import { memo } from 'react';
import { Pause, Play } from 'lucide-react';
import PanelSlider from './PanelSlider';
import { STEADY_DRIFT } from '../../utils/autoCapture';
import { useT } from '../../utils/i18n';
import { useLiveValue } from './useLiveValue';
import { CROP_PAD } from './scanConstants';

// What changes on the scanner on every detection, each subscribed to its own
// live value from useScanPipeline. They are the only components a detection tick renders.

// The outline of the card the detector sees, the one a scan works from. No outline: it sees
// none, which is worth knowing before the photo is taken.
//
// It is drawn in the guide box, so it moves and turns with that, and it reaches past it by
// the margin the photo has (CROP_PAD), for its corners are those of the photo.
export const DetectOutline = memo(function DetectOutline({ store }) {
  const detectQuad = useLiveValue(store);
  if (!(detectQuad?.detected && detectQuad.quad)) return null;
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{
        position: 'absolute',
        left: `${-CROP_PAD * 100}%`,
        top: `${-CROP_PAD * 100}%`,
        width: `${(1 + 2 * CROP_PAD) * 100}%`,
        height: `${(1 + 2 * CROP_PAD) * 100}%`,
        pointerEvents: 'none',
        overflow: 'visible',
      }}
    >
      <polygon
        points={detectQuad.quad.map(p => `${p.x * 100},${p.y * 100}`).join(' ')}
        fill="rgba(74,222,128,0.12)"
        stroke="rgb(74,222,128)"
        strokeWidth="4"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});

// The timer before the photo: the seconds left, in a ring that runs empty.
export const Countdown = memo(function Countdown({ store }) {
  const count = useLiveValue(store);
  if (!count) return null;
  return (
    <div className="scan-count" aria-hidden="true">
      <svg key={count.from} viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="45" pathLength="1" style={{ animationDuration: `${count.ms}ms` }} />
      </svg>
      <b>{count.seconds || ''}</b>
    </div>
  );
});

// What the scanner is waiting for, and the button that pauses it (`on` is whether it scans).
// "Next card" is a button as well: a card laid on the last one so fast that nothing was seen
// of the change is only looked at when asked to.
export const ScanState = memo(function ScanState({ store, on, onRearm, onPause }) {
  const { t } = useT();
  const state = useLiveValue(store);
  const text = (
    <>
      <i style={{ background: (on && state?.color) || 'rgba(255, 255, 255, 0.55)' }} />
      {on ? state?.label || t('scan.autoScanning') : t('scan.scanningOff')}
    </>
  );
  return (
    <div className="scan-state">
      {on && state?.status === 'lift' ? <button type="button" onClick={onRearm} title={t('scan.autoRearm')}>{text}</button> : <span>{text}</span>}
      <button type="button" className="scan-pause" onClick={onPause} aria-label={t(on ? 'scan.pause' : 'scan.resume')} title={t(on ? 'scan.pause' : 'scan.resume')}>
        {on ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
      </button>
    </div>
  );
});

// What has to be measured before the photo is taken by itself, each beside what is measured
// now: a card that is never taken shows why.
export const AutoTuningPanel = memo(function AutoTuningPanel({ store, minFill, setMinFill, minSteady, setMinSteady }) {
  const { t } = useT();
  const stats = useLiveValue(store);
  const card = stats && !stats.none ? stats : null;
  const ok = (good) => (good ? 'scan-ok' : 'scan-low');
  return (
    <div className="scan-tuning">
      <PanelSlider
        id="scan-min-fill" label={t('scan.autoFillGate')} min="0.2" max="0.9" step="0.01" value={minFill} onChange={setMinFill}
        says={<><b className={ok(card && card.fill >= minFill)}>{card ? card.fill.toFixed(2) : '—'}</b> / {minFill.toFixed(2)}</>}
      />
      <PanelSlider
        id="scan-min-steady" label={t('scan.autoSteadyGate')} min="1" max="10" step="1" value={minSteady} onChange={setMinSteady}
        says={<><b className={ok(stats && stats.steady >= minSteady)}>{stats ? stats.steady : '—'}</b> / {minSteady}</>}
      />
      <p>
        {t('scan.autoDrift')} {stats?.drift != null ? stats.drift.toFixed(3) : '—'} / {STEADY_DRIFT}, {t('scan.autoCorners')} {stats?.corners != null ? stats.corners.toFixed(3) : '—'}
        {stats?.engine && `, ${stats.engine}`}{stats?.ms != null && ` ${stats.ms} ms`}{stats?.runMs != null && ` (${stats.runMs})`}
      </p>
    </div>
  );
});
