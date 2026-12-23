import { useEffect, useState, useSyncExternalStore } from 'react';
import { ArrowRightLeft, ChevronRight, CloudOff, CloudUpload, Heart, Layers, Pencil, Plus, RefreshCw, Trash2, Undo2, X } from 'lucide-react';
import Modal from './Modal';
import { apiErrorText } from '../utils/apiError';
import { showToast } from '../utils/toast';
import { useApi } from '../utils/useApi';
import { useStableCallback } from '../utils/useStableCallback';
import { useT } from '../utils/i18n';
import { displayName } from '../utils/languages';
import { waiting } from '../utils/waiting';

// How often the server is asked for again while something waits.
const TRY_EVERY = 20 * 1000;

const ICONS = { add: Plus, more: Plus, edit: Pencil, deck: Layers, want: Heart, unwant: Heart, list: Heart, delete: Trash2, move: ArrowRightLeft, add_to_deck: Layers };
const kindOf = (one) => (one.do === 'bulk' && ICONS[one.action] ? one.action : one.do === 'bulk' ? 'edit' : one.do);

// "2 minutes ago", in the interface language.
function ago(at, lang) {
  const minutes = Math.round((Date.now() - at) / 60000);
  const said = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  if (minutes < 60) return said.format(-minutes, 'minute');
  return minutes < 60 * 24 ? said.format(-Math.round(minutes / 60), 'hour') : said.format(-Math.round(minutes / 1440), 'day');
}

function useWaiting() {
  useSyncExternalStore(waiting.subscribe, waiting.getVersion, waiting.getVersion);
  return waiting.items();
}

function What({ one, places, decks, sending, onTakeBack }) {
  const { t, locale } = useT();
  const kind = kindOf(one);
  const Icon = ICONS[kind];
  const names = [...new Set((one.rows || []).map(row => displayName(row)))];
  const count = one.makes?.length || one.count || one.ids?.length || one.cards?.length || 1;
  const name = names.length === 1 && (one.rows.length >= count || one.makes || !one.ids) ? names[0] : t('waiting.cards', { count });
  const place = kind === 'move' && (one.value == null ? t('loc.paneUnsorted') : (places || []).find(x => x.id === Number(one.value))?.name || t('waiting.container'));
  const deckId = kind === 'deck' ? one.deck : Number(one.value);
  const deck = (decks || []).find(x => x.id === deckId)?.name || t('waiting.deck');
  const said = {
    add: () => t('waiting.added', { name, count }),
    more: () => t('waiting.added', { name, count }),
    delete: () => t('waiting.removed', { name }),
    move: () => t('waiting.moved', { name, place }),
    edit: () => t('waiting.changed', { name }),
    add_to_deck: () => t('waiting.inDeck', { name, deck }),
    deck: () => (one.quantity ? t('waiting.deckCount', { name, deck, count: one.quantity }) : t('waiting.outOfDeck', { name, deck })),
    want: () => t('waiting.wanted', { name }),
    unwant: () => t('waiting.unwanted', { name }),
    list: () => t('waiting.listed', { name }),
  }[kind]();
  const { refused } = one;
  const why = refused && ({
    partly: () => t('waiting.partly', { count: refused.missed, of: refused.of }),
    change_unsure: () => t('waiting.unsure'),
    not_made: () => t('waiting.notMade'),
    already: () => t('waiting.already'),
  }[refused.code] || (() => apiErrorText(t, refused, 'waiting.refused')))();
  const card = names.length === 1 && one.rows[0];
  return (
    <li className={refused ? 'waiting-row is-refused' : 'waiting-row'}>
      <Icon size={20} aria-hidden="true" />
      <span>
        <b>{said}</b>
        <small>{why || [card && `${card.set_name || ''} #${card.number}`.trim(), ago(one.at, locale)].filter(Boolean).join(', ')}</small>
      </span>
      <button
        type="button" className="btn btn-secondary btn-icon" disabled={sending} onClick={() => onTakeBack(one)}
        aria-label={t(refused ? 'waiting.dismiss' : 'waiting.takeBack', { what: said })} title={t(refused ? 'common.close' : 'waiting.takeBackShort')}
      >
        {refused ? <X size={18} aria-hidden="true" /> : <Undo2 size={18} aria-hidden="true" />}
      </button>
    </li>
  );
}

function WaitingList({ items, offline, onClose, onChanged }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const { data: places } = useApi('/api/locations');
  const { data: decks } = useApi('/api/decks');
  const tryNow = async () => {
    setBusy(true);
    const { sent, waiting: left } = await waiting.flush({ again: true });
    setBusy(false);
    if (!sent && left) showToast(t('waiting.stillOffline'), { error: true });
  };
  const takeBack = (one) => { if (waiting.takeBack(one.key)) onChanged(); };
  const refused = items.filter(one => one.refused);
  const rest = items.filter(one => !one.refused);
  const list = (some) => (
    <ul className="waiting-list">
      {some.map(one => <What key={one.key} one={one} places={places} decks={decks} sending={one.key === waiting.sendingKey()} onTakeBack={takeBack} />)}
    </ul>
  );
  return (
    <Modal onClose={onClose} labelledBy="waiting-title" className="glass-panel waiting-sheet">
      <div className="waiting-head">
        <h2 id="waiting-title">{t('waiting.title')}</h2>
        <button type="button" className="btn btn-secondary btn-icon" onClick={onClose} aria-label={t('common.close')}><X size={18} aria-hidden="true" /></button>
      </div>
      {refused.length > 0 && <><h3>{t('waiting.refusedTitle')}</h3>{list(refused)}</>}
      {rest.length > 0 && <>{refused.length > 0 && <h3>{t('waiting.restTitle')}</h3>}{list(rest)}</>}
      {!items.length && <p>{t('waiting.none')}</p>}
      {items.length > 0 && <button type="button" className="btn btn-primary" data-autofocus disabled={busy} onClick={tryNow}><RefreshCw size={16} aria-hidden="true" /> {t('waiting.tryNow')}</button>}
      {offline && <p className="waiting-note">{t('waiting.needsConnection')}</p>}
    </Modal>
  );
}

// Says that there is no connection, and what is waiting for one: every change made
// meanwhile, each of which can be taken back. Sends them as soon as the server answers.
export default function OfflineBar({ offline, onChanged }) {
  const { t } = useT();
  const items = useWaiting();
  const [open, setOpen] = useState(false);
  const refused = items.filter(one => one.refused).length;
  const left = items.length - refused;

  useEffect(() => waiting.onFlushed(({ sent, refused: no }) => {
    if (no) showToast(t('waiting.someRefused', { count: no }), { error: true, onAction: () => setOpen(true), actionLabel: t('waiting.look') });
    else if (sent) showToast(t('waiting.sent', { count: sent }));
    onChanged();
  }), [t, onChanged]);

  // As the page opens, as the connection is back, as the page is looked at again, and
  // every so often: a server that was down says nothing when it is up.
  const toSend = waiting.left();
  const send = useStableCallback(() => { if (toSend && navigator.onLine !== false) waiting.flush(); });
  useEffect(() => { if (!offline) send(); }, [offline, send]);
  useEffect(() => {
    if (!toSend) return undefined;
    const seen = () => { if (!document.hidden) send(); };
    const timer = setInterval(seen, TRY_EVERY);
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('online', send);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', seen); window.removeEventListener('online', send); };
  }, [toSend, send]);

  const Icon = offline ? CloudOff : CloudUpload;
  return (
    <>
      {(offline || items.length > 0) && (
        <div className="offline-bar">
          <Icon size={18} aria-hidden="true" />
          <span role="status">
            {offline
              ? <><b>{t('offline.title')}</b> <span className="offline-long">{t('offline.goOn')}</span><span className="offline-short">{t('offline.goOnShort')}</span></>
              : left ? t('waiting.sending', { count: left }) : t('waiting.someRefused', { count: refused })}
          </span>
          {items.length > 0 && (
            <button type="button" onClick={() => setOpen(true)}>
              {left ? t('waiting.count', { count: left }) : t('waiting.look')} <ChevronRight size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {open && <WaitingList items={items} offline={offline} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </>
  );
}
