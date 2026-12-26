import { useEffect, useRef, useState } from 'react';
import { Camera, Flashlight, RefreshCw, Search, SlidersHorizontal, SwitchCamera, TriangleAlert, X, Zap } from 'lucide-react';
import AddCardDialog from './AddCardDialog';
import GameChips from './GameChips';
import OpenedCard from './finder/OpenedCard';
import CameraPanel from './scanner/CameraPanel';
import LocalCatalogHint from './scanner/LocalCatalogHint';
import OtherGame from './scanner/OtherGame';
import ScanNote from './scanner/ScanNote';
import WhichCard from './scanner/WhichCard';
import { ScanList, ScanSheet, ScanTray } from './scanner/ScanSession';
import OpenBox from './scanner/OpenBox';
import { Countdown, DetectOutline, ScanState } from './scanner/LiveOverlays';
import { buildFramedCanvas } from './scanner/scanFrame';
import { copyOf, namedCards, takePhoto } from './scanner/scanMatch';
import { sameCard, scanDecision } from './scanner/scanDecision';
import { useCameraStream } from './scanner/useCameraStream';
import { useGuideGesture } from './scanner/useGuideGesture';
import { useScanCue } from './scanner/useScanCue';
import { useScanPipeline } from './scanner/useScanPipeline';
import { useScanSettings } from './scanner/useScanSettings';
import { isDeviceMode } from '../apiBase';
import { failureText } from '../utils/apiError';
import { nextCamera } from '../utils/cameraPick';
import { sendJson } from '../utils/request';
import { switchGame } from '../utils/switchGame';
import { useBackGuard } from '../utils/useBackGuard';
import { useEscape } from '../utils/a11y';
import { usePhone } from '../utils/useMediaQuery';
import { useShownGames } from '../utils/currentGame';
import { useStableHandlers } from '../utils/useStableCallback';
import { keepScreenOn } from '../utils/wakeLock';
import { useT } from '../utils/i18n';

// How many candidates of a scan are looked up to ask about them, and how many are kept for
// when the right card is none of those.
const ASKED = 3;
const KEPT = 8;
// A corner the detector saw longer ago than this may be anywhere by now.
const FRESH_MS = 500;

function BarButton({ Icon, label, short, on, ...button }) {
  const phone = usePhone();
  return (
    <button type="button" aria-pressed={on} aria-label={label} {...button}>
      <Icon size={phone ? 20 : 16} aria-hidden="true" /><span>{phone ? short || label : label}</span>
    </button>
  );
}

// The scanner on the screen: the camera, what it makes of the card in front of it, and the
// cards scanned so far. A card is photographed by itself once it lies still
// (useScanPipeline), and what the scan is sure of goes in by itself; the rest becomes a
// question in the list, and scanning goes on. With "Add by itself" off every card is
// confirmed in the add form.
//
// It is there only while its page is, so the camera never runs behind another one; the page
// keeps what was scanned (add/ScanPage.jsx, `session`). The parts are in ./scanner: the
// camera (useCameraStream), when to take the photo (useScanPipeline), the settings
// (useScanSettings, CameraPanel), the frame to aim with (useGuideGesture, scanFrame), what a
// match means (scanDecision) and the cards behind it (scanMatch).
export default function CameraScanner({ game, pickGame, boxes, session, offline, onLeave, onDone, onChanged, showToast, onShowCopy, onProposeTrade, onViewTrade }) {
  const { t } = useT();
  const phone = usePhone();
  const settings = useScanSettings(game);
  const { autoAdd, scanLang, scanSetParam } = settings;
  const shownGames = useShownGames();
  const guide = useGuideGesture();
  const [flash, signal, rise] = useScanCue();

  const [scanning, setScanning] = useState(true); // paused is a pause: every visit scans
  const [loading, setLoading] = useState(false);
  const [otherGame, setOtherGame] = useState(null); // the one the last card looked like
  const [lastScan, setLastScan] = useState(null);
  // What is open over the camera: the picker { what, typing, question or note }, or the add
  // form { what, card }.
  const [asking, setAsking] = useState(null);
  const [opened, setOpened] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  const [openingBox, setOpeningBox] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const panelButton = useRef(null);
  const closePanel = () => { setPanelOpen(false); panelButton.current?.focus({ preventScroll: true }); };
  useEscape(panelOpen, closePanel);
  useBackGuard(panelOpen && phone, closePanel);

  const scanId = useRef(0);      // the scan whose answer still counts
  const lastPhoto = useRef(null);
  const scratch = useRef(null);  // the canvas a card is cut out on
  const forget = () => { scanId.current += 1; setLoading(false); };
  // Look at what lies there now, scanned before or not.
  const rearm = () => { autoArmed.current = true; capturedQuad.current = null; };

  const camera = useCameraStream({ showToast, t, onBeforeOpen: () => { session.hush(); setLastScan(null); setOtherGame(null); rearm(); } });
  const { cameraActive, cameraLive, cameraErrorKey, hasTorch, isTorchOn, toggleTorch, videoInputs, activeCameraId, switchCamera, cameraLabel, videoRef, startCamera } = camera;

  // The part of the picture the frame is on, turned with it.
  const framed = (video, frame, maxW = 0, target = null, square = false) =>
    buildFramedCanvas(video, frame, { angle: guide.guideAngle, scale: guide.guideScale }, maxW, target, square);
  const captureRef = useRef(null);
  const loadingRef = useRef(false);
  const captureBlockedRef = useRef(false);
  const timerMsRef = useRef(0);
  const onCountRef = useRef(null);
  const {
    detectQuadStore, autoStateStore, detectStatsStore, countStore, detectorDown,
    autoArmed, capturedQuad, lastRawQuad, lastSig, capturedSig, changedFrames, lastCaptureAt, bestFrame,
    autoScanRef, minFillRef, minSteadyRef, showSettingsRef, refreshAutoState,
  } = useScanPipeline({ cameraActive, autoScan: scanning, videoRef, buildFramedCanvas: framed, handleCaptureRef: captureRef, loadingRef, captureBlockedRef, timerMsRef, onCountRef, t });
  loadingRef.current = loading;
  captureBlockedRef.current = offline || !!asking || !!opened || listOpen;
  autoScanRef.current = scanning;
  showSettingsRef.current = panelOpen;
  minFillRef.current = settings.minFill;
  minSteadyRef.current = settings.minSteady;
  timerMsRef.current = autoAdd ? settings.timer * 1000 : 0;
  onCountRef.current = (ms) => rise(settings.timerSound ? ms : 0);
  // Nobody touches the screen while cards are scanned by themselves, so it is kept from going dark.
  useEffect(() => (cameraLive && scanning ? keepScreenOn() : undefined), [cameraLive, scanning]);

  // What a scan came to. The answer may be seconds away, so the box and "Add by itself" are
  // those of then (`newest`, below).
  const found = (card, others) => {
    if (autoAdd) { session.found(card, others); return; }
    session.hush();
    setAsking({ card, what: { cards: [card], ...others } });
  };
  const unsure = (question) => {
    if (autoAdd) { session.unsure(question); return; }
    session.hush();
    setAsking({ what: question });
  };
  const failed = (text) => { session.failed(text); signal('error'); };

  // `seen` is the picture the detector found the card in. Without one it is what the camera
  // shows now.
  const capture = async (seen) => {
    const video = videoRef.current;
    if (loading || offline || !cameraActive || !video) return;
    // The card in front of the camera has been looked at now, by whatever way: it is not
    // scanned again until it is taken away or another lies there.
    autoArmed.current = false;
    lastCaptureAt.current = Date.now();
    capturedQuad.current = lastRawQuad.current;
    capturedSig.current = lastSig.current;
    changedFrames.current = 0;

    const frame = seen || framed(video, document.querySelector('.scan-card-guide'));
    if (!frame) { failed(t('scan.errNoFrame')); return; }
    signal('capture'); // the card can be taken away
    scanId.current += 1;
    const id = scanId.current;
    const late = () => id !== scanId.current;
    setLoading(true);
    setOtherGame(null);
    try {
      const fresh = bestFrame.current && Date.now() - bestFrame.current.at < FRESH_MS;
      const photo = takePhoto(frame, fresh ? lastRawQuad.current : null, settings.uploadWidth, scratch);
      lastPhoto.current = photo;
      const about = { photo, game, lang: scanLang };
      const { data: match } = await sendJson('/api/scan-match', 'POST', { game, others: shownGames, image: photo.image, cropped: photo.cropped, set: scanSetParam, lang: scanLang });
      if (late()) return;
      const candidates = match.candidates || [];
      setLastScan({ picture: match.crop || photo.image, sets: match.scoped && scanSetParam, verified: match.verified, candidates });
      if (match.looksLike) { session.hush(); setOtherGame(match.looksLike); return; }

      const { top, confidentPick, alike } = scanDecision(match);
      if (confidentPick) {
        const [card] = await namedCards([top], about);
        if (late()) return;
        if (sameCard(card, top)) { newest.found(card, { ...about, rest: candidates.slice(1, KEPT) }); return; }
      }
      const cards = await namedCards(candidates.slice(0, ASKED), about);
      if (late()) return;
      if (cards.length) newest.unsure({ ...about, cards, rest: candidates.slice(ASKED, KEPT), alike, unknown: !!match.notInCatalog });
      // Only the ready-made Pokémon catalog: it knows the card, and nothing here its name.
      else newest.failed(t(match.unresolvedPublished ? 'scan.readyMadeUnresolved' : 'scan.notRecognized'));
    } catch (err) {
      if (late()) return;
      const { notBuilt, scanFailed, error } = err.body || {};
      if (scanFailed) console.warn('The scan failed on this phone:', error);
      newest.failed(notBuilt ? t('scan.catalogNotBuilt') : scanFailed ? t('scan.deviceScanFailed') : failureText(t, err, 'scan.failed'));
    } finally {
      if (!late()) setLoading(false);
    }
  };
  captureRef.current = capture;

  // The camera goes on when the game changes, whoever changed it. An answer still on its way
  // is about the last game.
  const startAfresh = () => { forget(); session.hush(); setOtherGame(null); setLastScan(null); rearm(); };
  const pause = () => {
    if (scanning) { autoStateStore.set(null); forget(); } else rearm();
    setScanning(!scanning);
  };
  const lookAgain = () => { rearm(); refreshAutoState(); };
  const newest = useStableHandlers({ found, unsure, failed, startAfresh, startCamera, pause, lookAgain });

  useEffect(() => { newest.startCamera(); }, [newest]);
  const lastGame = useRef(game);
  useEffect(() => {
    if (lastGame.current === game) return;
    lastGame.current = game;
    newest.startAfresh();
  }, [game, newest]);
  // The models of a phone that scans by itself take a good part of its memory.
  useEffect(() => () => { if (isDeviceMode()) import('../device/runtime.js').then(m => m.releaseScanEngine()).catch(() => {}); }, []);

  const flip = () => {
    const id = nextCamera(videoInputs, activeCameraId);
    if (!id) return;
    const i = videoInputs.findIndex(d => d.deviceId === id);
    switchCamera(id);
    showToast(cameraLabel(videoInputs[i], i));
  };

  // The picker: for a question of the list, for "Not this one?" under what was just added,
  // or to look a card up in place of scanning it.
  const choose = (question) => setAsking({ what: question, question: question.id });
  const notThis = (note) => setAsking({ what: { cards: [], ...note.others }, note });
  const typeIt = () => {
    forget();
    setAsking({ typing: true, what: { cards: [], rest: [], photo: session.note?.kind === 'bad' ? lastPhoto.current : null, game, lang: scanLang } });
  };
  const pick = (card) => {
    const { question, note, what } = asking;
    setAsking(null);
    if (question) session.answer(question, card);
    else if (note) session.instead(note, card);
    else if (autoAdd) session.typed(card, what.lang);
    else setAsking({ card, what });
  };
  const leaveOut = asking?.question && (() => { setAsking(null); session.answer(asking.question, null); });
  const backToPicker = () => { const { what } = asking; setAsking({ what, typing: !what.cards.length && !what.rest.length }); };

  const done = () => {
    const left = session.questions.length;
    session.finish();
    if (left) showToast(t('scan.openLeft', { count: left }));
    onDone();
  };

  const state = cameraActive && <ScanState store={autoStateStore} on={scanning} onRearm={newest.lookAgain} onPause={newest.pause} />;
  const list = { session, boxes, offline, onChoose: choose, onOpen: setOpened, onDone: done, onOpenBox: () => setOpeningBox(true) };
  return (
    <section className="scan-page" aria-label={t('addMenu.scan')}>
      <div className="scan-camera">
        {pickGame && <GameChips feature="scan" value={game} onChange={pickGame} />}
        <div className="scan-view">
          {cameraActive ? (
            <>
              <video ref={videoRef} autoPlay playsInline muted className="camera-video" />
              {flash === 'capture' && <div className="scan-flash" />}
              <div className="camera-overlay">
                <div
                  className={`scan-card-guide${flash === 'error' ? ' scan-card-guide--bad' : ''}`}
                  onPointerDown={guide.onGuidePointerDown} onPointerMove={guide.onGuidePointerMove} onPointerUp={guide.onGuidePointerUp} onPointerCancel={guide.onGuidePointerUp}
                  style={{ transform: `translate(${guide.guideOffset.x}px, ${guide.guideOffset.y}px) rotate(${guide.guideAngle}deg) scale(${guide.guideScale})` }}
                >
                  {loading && <div className="scan-line" />}
                  {settings.showDetectOutline && <DetectOutline store={detectQuadStore} />}
                  <Countdown store={countStore} />
                </div>
              </div>
            </>
          ) : (
            <div className="scan-start">
              {cameraErrorKey ? (
                <>
                  <TriangleAlert size={40} aria-hidden="true" />
                  <p role="alert">{t(cameraErrorKey, { origin: window.location.origin, port: window.location.port || '80' })}</p>
                  <button type="button" className="btn btn-primary" onClick={newest.startCamera}><RefreshCw size={16} aria-hidden="true" /> {t('common.retry')}</button>
                </>
              ) : (
                <>
                  <span className="spinner" />
                  <p role="status">{t('scan.opening')}</p>
                </>
              )}
            </div>
          )}

          <div className="scan-top">
            {phone && <button type="button" className="scan-close" onClick={onLeave} aria-label={t('scan.close')}><X size={22} aria-hidden="true" /></button>}
            <div className="scan-says">
              <ScanNote note={session.note} questions={session.questions} values={session.values} offline={offline} phone={phone} onChoose={choose} onAnswer={session.answer} onOther={notThis} />
              {otherGame && <OtherGame game={otherGame} onSwitch={pickGame || switchGame} />}
            </div>
            {!phone && state}
          </div>

          <div className="scan-bottom">
            {phone && state}
            {cameraActive && guide.guideMoved && <button type="button" className="scan-reset" onClick={guide.resetGuide}>{t('scan.resetBox')}</button>}
            <div className="scan-bar">
              {/* No live detector could be loaded, so nothing is ever photographed by itself. */}
              {detectorDown && cameraActive && <BarButton Icon={Camera} label={t('scan.manualCapture')} title={t('scan.manualCaptureHint')} disabled={loading || offline} onClick={() => capture()} />}
              {hasTorch && cameraActive && <BarButton Icon={Flashlight} label={t('scan.light')} on={isTorchOn} onClick={toggleTorch} />}
              <BarButton Icon={Zap} label={t('scan.byItself')} short={t('scan.byItself')} title={t('scan.byItselfHint')} on={autoAdd} onClick={() => settings.setAutoAdd(!autoAdd)} />
              <BarButton Icon={Search} label={t('scan.typeIt')} short={t('common.search')} onClick={typeIt} />
              {videoInputs.length > 1 && cameraActive && <BarButton Icon={SwitchCamera} label={t('scan.switchCamera')} short={t('scan.flip')} onClick={flip} />}
              <BarButton ref={panelButton} Icon={SlidersHorizontal} label={t('scan.camera')} aria-expanded={panelOpen} onClick={() => (panelOpen ? closePanel() : setPanelOpen(true))} />
            </div>
          </div>
        </div>
        {!phone && <p className="add-hint">{t(autoAdd ? 'scan.how' : 'scan.howAsk')}</p>}
        {!phone && settings.showLocalHint && <LocalCatalogHint onDismiss={settings.dismissLocalHint} />}
      </div>

      {phone && <ScanTray session={session} how={t(autoAdd ? 'scan.how' : 'scan.howAsk')} offline={offline} onOpen={() => setListOpen(true)} onDone={done} onOpenBox={list.onOpenBox} />}
      {panelOpen
        ? <CameraPanel game={game} settings={settings} camera={camera} stats={scanning ? detectStatsStore : null} lastScan={lastScan} onClose={closePanel} />
        : !phone && <section className="glass-panel add-panel scan-session"><ScanList {...list} /></section>}

      {listOpen && phone && <ScanSheet {...list} onClose={() => setListOpen(false)} />}
      {openingBox && <OpenBox game={game} onClose={() => setOpeningBox(false)} showToast={showToast} />}
      {asking && !asking.card && <WhichCard what={asking.what} typing={asking.typing} onPick={pick} onNone={leaveOut} onClose={() => setAsking(null)} />}
      {asking?.card && <AddCardDialog card={asking.card} start={copyOf(asking.card, asking.what.lang)} box={session.box} onWrong={backToPicker} onClose={() => setAsking(null)} onAdded={session.took} onUndone={session.untook} showToast={showToast} />}
      <OpenedCard
        what={opened && { entries: opened.ids }} onClose={() => setOpened(null)} showToast={showToast}
        onChanged={() => { session.reread(opened); onChanged(); }} onShowCopy={onShowCopy} onProposeTrade={onProposeTrade} onViewTrade={onViewTrade}
      />
    </section>
  );
}
