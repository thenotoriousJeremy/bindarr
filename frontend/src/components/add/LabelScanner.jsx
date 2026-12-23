import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Modal from '../Modal';
import { useCameraStream } from '../scanner/useCameraStream';
import { readCode } from '../../utils/slab';
import { useStableCallback } from '../../utils/useStableCallback';
import { useT } from '../../utils/i18n';

const EVERY_MS = 200;
const nothing = () => {};

// Reads the code on a slab's label with the camera, and hands on what it says:
// onRead({ grader, number }), the grader null for a code that is only a number. It takes
// a browser that can read codes by itself (canReadLabels below, in SlabPage.jsx).
export default function LabelScanner({ onRead, onClose, showToast }) {
  const { t } = useT();
  const titleId = useId();
  const { videoRef, startCamera, cameraActive, cameraErrorKey } = useCameraStream({ showToast, t, onBeforeOpen: nothing });
  const [strange, setStrange] = useState(false);
  const read = useStableCallback(onRead);
  const start = useStableCallback(startCamera);
  useEffect(() => { start(); }, [start]);

  const done = useRef(false);
  useEffect(() => {
    if (!cameraActive) return undefined;
    done.current = false;
    let timer = null;
    let detector = null;
    const look = async () => {
      try {
        if (!detector) detector = new window.BarcodeDetector();
        const video = videoRef.current;
        const codes = video?.readyState >= 2 ? await detector.detect(video) : [];
        if (done.current) return;
        const label = codes.map(code => readCode(code.rawValue)).find(Boolean);
        if (label) { done.current = true; read(label); return; }
        setStrange(codes.length > 0);
      } catch { /* a frame it could not read; the next one is on its way */ }
      if (!done.current) timer = setTimeout(look, EVERY_MS);
    };
    look();
    return () => { done.current = true; clearTimeout(timer); };
  }, [cameraActive, videoRef, read]);

  return createPortal(
    <Modal onClose={onClose} labelledBy={titleId} overlayClassName="modal-overlay modal-overlay--sheet" className="which-card label-scanner">
      <div className="add-sheet-head">
        <h2 id={titleId}>{t('slab.scan')}</h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      {cameraErrorKey
        ? <p className="finder-note finder-note--bad" role="alert">{t(cameraErrorKey, { origin: window.location.origin, port: window.location.port || '80' })}</p>
        : <video ref={videoRef} autoPlay playsInline muted />}
      {!cameraErrorKey && <p className="finder-note" role="status">{t(strange ? 'slab.strangeCode' : 'slab.aim')}</p>}
    </Modal>, document.body);
}
