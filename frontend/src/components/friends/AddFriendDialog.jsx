import { useEffect, useId, useMemo, useState } from 'react';
import { Copy, Share2, UserPlus, X } from 'lucide-react';
import { isDeviceMode, isNative } from '../../apiBase';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { codeFrom, dateText } from '../../utils/friendsView';
import Modal from '../Modal';
import { Avatar } from './parts';

// A code as a QR picture, for somebody in the same room. Drawn as one shape, and the
// drawing code is only fetched when there is something to draw.
function QrCode({ text, label }) {
  const [code, setCode] = useState(null);
  useEffect(() => {
    let current = true;
    import('uqr').then(({ encode }) => { if (current) setCode(encode(text, { ecc: 'L', border: 2 })); }).catch(() => {});
    return () => { current = false; };
  }, [text]);
  const shape = useMemo(() => code && code.data.map(
    (row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')).join('')
  ).join(''), [code]);
  return code && (
    <svg className="friend-qr" viewBox={`0 0 ${code.size} ${code.size}`} role="img" aria-label={label} shapeRendering="crispEdges"><path d={shape} /></svg>
  );
}

// Give somebody a code of one's own, by link where this server has an address. Each works
// for one person, once.
function GiveCode({ address, onMade, showToast }) {
  const { t, locale } = useT();
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const text = made && (made.link || made.code);

  const make = async () => {
    setBusy(true);
    try {
      setMade((await sendJson('/api/friends/invites', 'POST')).data);
      onMade();
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
    } finally {
      setBusy(false);
    }
  };
  const copy = () => navigator.clipboard.writeText(text)
    .then(() => showToast(t('friends.codeCopied')))
    .catch(() => showToast(t('settings.errCopyShort'), { error: true }));
  const share = async () => {
    const message = { title: t('friends.shareTitle'), text: `${t(made.link ? 'friends.shareLink' : 'friends.shareCode')}\n\n${text}` };
    try {
      if (isNative) await (await import('@capacitor/share')).Share.share(message);
      else await navigator.share(message);
    } catch { /* closed without choosing: nothing was sent, and Copy is right there */ }
  };

  return (
    <section>
      <h4>{t('friends.giveCode')}</h4>
      <p className="friend-hint">{t(address ? 'friends.giveCodeHint' : 'friends.giveCodeNoAddress')}</p>
      {!made && <button type="button" className="btn btn-secondary" onClick={make} disabled={busy}>{t('friends.makeCode')}</button>}
      {made && (
        <div className="friend-code">
          <QrCode text={text} label={t('friends.qr')} />
          <div>
            <textarea className="input-control" rows={4} readOnly value={text} aria-label={t('friends.yourCode')} onFocus={(e) => e.target.select()} />
            <p className="friend-hint">{t('friends.codeUntil', { date: dateText(made.expires_at, locale) })}</p>
            <div className="friend-buttons">
              <button type="button" className="btn btn-primary" onClick={copy}><Copy size={16} aria-hidden="true" /> {t('settings.copy')}</button>
              {(isNative || navigator.share) && (
                <button type="button" className="btn btn-secondary" onClick={share}><Share2 size={16} aria-hidden="true" /> {t('friends.share')}</button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

// Add a friend: with a code of theirs, by giving them one of ours, or from the people on this
// server. `code` is one that came in a link; it is filled in and not used until the button is
// pressed, with whose it is said beside it.
export default function AddFriendDialog({ data, code, onAdded, onClose, onMade, showToast }) {
  const { t } = useT();
  const title = useId();
  const [given, setGiven] = useState(code || '');
  const [busy, setBusy] = useState(false);
  const alone = isDeviceMode();
  const codes = data.mode === 'on';
  const { data: people } = useApi('/api/friends/directory', undefined, { enabled: !alone });
  const from = codeFrom(given);

  const add = async (who) => {
    setBusy(true);
    try {
      onAdded((await sendJson('/api/friends/people', 'POST', who)).data);
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} labelledBy={title} className="glass-panel friend-dialog is-narrow">
      <header className="friend-dialog-head">
        <h3 id={title}>{t('friends.add')}</h3>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')}><X size={16} /></button>
      </header>

      {people?.length > 0 && (
        <section>
          <h4>{t('friends.onThisServer')}</h4>
          <ul className="friend-rows">
            {people.map(person => (
              <li key={person.id} className="friend-row">
                <Avatar name={person.name} />
                <div className="friend-row-who friend-row-name">{person.name}</div>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => add({ user_id: person.id })}>{t('friends.ask')}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {codes ? (
        <>
          <section>
            <h4>{t('friends.useCode')}</h4>
            {!data.address && <p className="friend-hint">{t(alone ? 'friends.useCodePhone' : 'friends.useCodeNoAddress')}</p>}
            <form onSubmit={(e) => { e.preventDefault(); add({ code: given }); }}>
              <div className="form-group">
                <textarea
                  className="input-control" rows={3} value={given} placeholder="bindarr1.…" aria-label={t('friends.theirCode')}
                  autoComplete="off" autoCapitalize="off" spellCheck={false}
                  onChange={(e) => setGiven(e.target.value)}
                />
                {from && <span className="friend-hint" role="status">{t(from.host ? 'friends.codeFromAt' : 'friends.codeFrom', { name: from.name || '?', host: from.host })}</span>}
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy || !given.trim()}><UserPlus size={16} aria-hidden="true" /> {t('friends.add')}</button>
            </form>
          </section>
          <GiveCode address={data.address} onMade={onMade} showToast={showToast} />
        </>
      ) : (
        <p className="friend-hint">{t(people?.length ? 'friends.hereOnly' : 'friends.hereOnlyNobody')}</p>
      )}
    </Modal>
  );
}
