import { useEffect, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import LocalCatalogHint from './LocalCatalogHint';
import PanelSlider from './PanelSlider';
import SetFilter from './SetFilter';
import { AutoTuningPanel } from './LiveOverlays';
import { SCAN_MATCH_MIN_INLIERS, SCAN_MATCH_MIN_SCORE } from './scanConstants';
import { displayName, getLanguagesForGame, langInText, langLabel, langName } from '../../utils/languages';
import { useT } from '../../utils/i18n';

function Switch({ label, hint, on, onChange }) {
  return (
    <label className="scan-switch">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <span className="switch-control">
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
        <span className={`switch-slider${on ? ' active' : ''}`}><span className="switch-knob" /></span>
      </span>
    </label>
  );
}

// Why the last scan came to what it did: the picture that was looked at, and what it was
// closest to. For working out a wrong match.
function LastScan({ scan }) {
  const { t } = useT();
  const { picture, sets, verified, candidates } = scan;
  return (
    <div className="scan-last">
      <img src={picture} alt={t('scan.hashedCrop')} />
      <div>
        <b>{sets ? t('scan.debugScoped', { sets }) : t('scan.debugGlobal')}</b>
        <small>{t('scan.debugTopMatchesInliers')}</small>
        {!candidates.length && <span>{t('scan.noCandidates')}</span>}
        {candidates.slice(0, 3).map((c, i) => {
          const good = verified ? c.inliers >= SCAN_MATCH_MIN_INLIERS : c.score >= SCAN_MATCH_MIN_SCORE;
          return (
            <span key={i}>
              <b className={good ? 'scan-ok' : 'scan-low'}>{verified ? c.inliers : c.score?.toFixed(2)}</b> {c.card ? displayName(c.card) : c.name} ({c.set} #{c.number})
            </span>
          );
        })}
      </div>
    </div>
  );
}

// How the scanner looks and what at: which camera, zoom and brightness, how closely, the
// sets and the language of the cards, and what helps where it keeps missing them.
// `settings` is useScanSettings's, `camera` useCameraStream's, `stats` what the detector
// measures (null while it is paused), `lastScan` what LastScan shows.
export default function CameraPanel({ game, settings, camera, stats, lastScan, onClose }) {
  const { t, locale } = useT();
  const closeRef = useRef(null);
  useEffect(() => { closeRef.current?.focus({ preventScroll: true }); }, []);
  const [setsOpen, setSetsOpen] = useState(false);
  const { videoInputs, activeCameraId, switchCamera, cameraLabel, zoomCaps, zoom, changeZoom, exposureCaps, exposure, changeExposure } = camera;
  const { careful, setCareful, scanLang, setScanLang, scanBuiltLangs, scanSetCodes, selectedSetCount } = settings;
  const noCatalog = (name) => scanBuiltLangs.length > 0 && !scanBuiltLangs.includes(name);
  // A phone tells its zoom as a ratio, a webcam in steps of its own.
  const ratio = zoomCaps && zoomCaps.min > 0 && zoomCaps.min <= 1;
  return (
    <section className="glass-panel add-panel camera-panel" aria-labelledby="camera-panel">
      <div className="add-panel-head">
        <h3 id="camera-panel">{t('scan.camera')}</h3>
        <button ref={closeRef} type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>

      {(videoInputs.length > 1 || zoomCaps) && (
        <div className="scan-group">
          {/* A phone's lenses are cameras of their own, and the browser may open the wrong one. */}
          {videoInputs.length > 1 && (
            <label className="add-field">
              <span>{t('scan.camera')}</span>
              <select className="select-control" value={activeCameraId} onChange={(e) => switchCamera(e.target.value)}>
                {!videoInputs.some(d => d.deviceId === activeCameraId) && <option value={activeCameraId} />}
                {videoInputs.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{cameraLabel(d, i)}</option>)}
              </select>
            </label>
          )}
          {zoomCaps && <PanelSlider id="scan-zoom" label={t('scan.zoom')} says={ratio && `${Number(zoom).toFixed(1)}×`} min={zoomCaps.min} max={zoomCaps.max} step={zoomCaps.step} value={zoom} onChange={changeZoom} />}
        </div>
      )}
      {exposureCaps && (
        <div className="scan-group">
          <PanelSlider
            id="scan-brightness" label={t('scan.brightness')} min={exposureCaps.min} max={exposureCaps.max} step={exposureCaps.step} value={exposure ?? exposureCaps.now} onChange={changeExposure}
            says={exposure == null ? t('scan.automatic') : <button type="button" className="finder-link" onClick={() => changeExposure(null)}>{t('scan.backToAuto')}</button>}
          />
        </div>
      )}
      <div className="scan-group scan-line-up" role="group" aria-labelledby="scan-careful">
        <b id="scan-careful">{t('scan.howClose')}</b>
        <span>
          <button type="button" className="finder-chip" aria-pressed={!careful} onClick={() => setCareful(false)}>{t('scan.quick')}</button>
          <button type="button" className="finder-chip" aria-pressed={careful} onClick={() => setCareful(true)}>{t('scan.careful')}</button>
        </span>
      </div>
      <div className="scan-group">
        <div className="scan-two">
          <div className="add-field">
            <span id="scan-sets">{t('nav.sets')}</span>
            <button type="button" className="select-control" aria-labelledby="scan-sets scan-sets-now" aria-expanded={setsOpen} onClick={() => setSetsOpen(open => !open)}>
              <span id="scan-sets-now">{scanSetCodes.length ? t('scan.nSets', { count: selectedSetCount || scanSetCodes.length }) : t('sets.allSets')}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          </div>
          <label className="add-field">
            <span>{t('scan.cardLanguage')}</span>
            <select className="select-control" value={scanLang} onChange={(e) => setScanLang(e.target.value)}>
              {/* A language without a catalog of its own can still be scanned, by the picture. */}
              {getLanguagesForGame(game).map(l => <option key={l.code} value={l.code}>{langLabel(l.code)}{noCatalog(l.name) && ` (${t('scan.langNoCatalogTag')})`}</option>)}
            </select>
          </label>
        </div>
        {setsOpen && <SetFilter game={game} settings={settings} />}
        {noCatalog(langName(scanLang)) && (
          <p className={game === 'pokemon' ? 'scan-warning' : undefined}>{t(game === 'pokemon' ? 'scan.langNoCatalogPokemon' : 'scan.langNoCatalogMtg', { lang: langInText(scanLang) })}</p>
        )}
      </div>
      <div className="scan-group">
        <Switch label={t('scan.byItself')} hint={t('scan.byItselfHint')} on={settings.autoAdd} onChange={settings.setAutoAdd} />
        {settings.autoAdd && (
          <PanelSlider
            id="scan-timer" label={t('scan.timer')} min="0" max="5" step="0.25" value={settings.timer} onChange={settings.setTimer}
            says={settings.timer ? new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', unitDisplay: 'short' }).format(settings.timer) : t('common.off')}
          />
        )}
        {settings.autoAdd && settings.timer > 0 && <Switch label={t('scan.timerSound')} on={settings.timerSound} onChange={settings.setTimerSound} />}
      </div>
      <div className="scan-group"><Switch label={t('scan.outline')} on={settings.showDetectOutline} onChange={settings.setShowDetectOutline} /></div>
      {settings.showLocalHint && <div className="scan-group scan-only-phone"><LocalCatalogHint onDismiss={settings.dismissLocalHint} /></div>}
      <details className="scan-group add-more">
        <summary>{t('scan.tuning')}</summary>
        {stats && <AutoTuningPanel store={stats} minFill={settings.minFill} setMinFill={settings.setMinFill} minSteady={settings.minSteady} setMinSteady={settings.setMinSteady} />}
        <Switch label={t('scan.debugPanel')} hint={t('scan.debugPanelHint')} on={settings.showDebug} onChange={settings.setShowDebug} />
        {settings.showDebug && lastScan && <LastScan scan={lastScan} />}
      </details>
    </section>
  );
}
