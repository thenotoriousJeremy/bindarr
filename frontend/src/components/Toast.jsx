import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from '../utils/i18n';
import { normalizeToast, toastTime } from '../utils/toast';

// One message, for as long as it takes to read or to use its button (toastTime). The
// clock stands still while it is pointed at or has the focus, and starts again after.
function Message({ toast, onDismiss }) {
  const { t } = useT();
  const [held, setHeld] = useState(false);
  const time = toastTime(toast);
  const { id, onAction, error } = toast;
  useEffect(() => {
    if (held || !time || !onDismiss) return undefined;
    const timer = setTimeout(() => onDismiss(id), time);
    return () => clearTimeout(timer);
  }, [held, time, id, onDismiss]);
  const close = () => onDismiss?.(id);
  return (
    <div
      className={['toast', onAction && 'toast-action', error && 'toast-error'].filter(Boolean).join(' ')}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHeld(true); }}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span>{toast.message}{toast.kept && <small>{t('waiting.savedHere')}</small>}</span>
      {onAction && (
        <button type="button" className="toast-action-btn" onClick={() => { close(); onAction(); }}>
          {toast.actionLabel || t('toast.undo')}
        </button>
      )}
      {error && <button type="button" className="toast-close" onClick={close} aria-label={t('common.close')}><X size={18} aria-hidden="true" /></button>}
    </div>
  );
}

// The toast, drawn the same way over the login screen and over the app
// (App.jsx). The status region stays mounted and only its content changes:
// screen readers often skip a live region that appears together with its text.
export default function Toast({ toast, onDismiss }) {
  const shown = normalizeToast(toast);
  return (
    <div className="toast-region" role="status">
      {shown && <Message key={shown.id ?? shown.message} toast={shown} onDismiss={onDismiss} />}
    </div>
  );
}
