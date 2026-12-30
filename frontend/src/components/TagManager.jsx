import { useState } from 'react';
import { X, Trash2, Link2, Check } from 'lucide-react';
import Modal from './Modal';
import { trashUndo, undoToast } from '../utils/undo';
import { failureText } from '../utils/apiError';
import { sendJson } from '../utils/request';
import { useT } from '../utils/i18n';
import { copyText } from '../utils/clipboard';
import { apiErrorText } from '../utils/apiError';
import { TAG_COLORS } from '../utils/useTags';
import { loadStoredUser } from '../utils/storedUser';
import { useShareOrigin } from '../utils/shareOrigin';
import { collectionOf } from '../utils/sharedCollection';

// The user's tags: rename, recolour, share and delete. Which copies carry a tag is
// set from the collection (the card popup, Edit N copies), so this only manages
// the tags themselves. A shared tag's copies are on the public share link, at
// ?list=tag&tag=<id>, when the account's sharing is on (Settings).
export default function TagManager({ tags, onCreate, onChanged, onClose, showToast }) {
  const { t } = useT();
  const [drafts, setDrafts] = useState({});
  const [copied, setCopied] = useState(null);
  const [fresh, setFresh] = useState('');
  const add = async (e) => {
    e.preventDefault();
    const name = fresh.trim();
    if (!name) return;
    const { tag, error } = await onCreate(name, TAG_COLORS[tags.length % TAG_COLORS.length]);
    if (tag) setFresh(''); else showToast(apiErrorText(t, error, 'tags.errCreate'), { error: true });
  };
  const user = loadStoredUser();
  const shareOn = !!(user && user.share_enabled && user.share_token);

  const put = async (tag, patch) => {
    try {
      const res = await fetch(`/api/tags/${tag.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(apiErrorText(t, body, 'tags.errSave'), { error: true }); return false; }
      onChanged();
      return true;
    } catch {
      showToast(t('tags.errSave'), { error: true });
      return false;
    }
  };

  const rename = async (tag) => {
    const name = (drafts[tag.id] ?? tag.name).trim();
    if (!name || name === tag.name) { setDrafts(d => ({ ...d, [tag.id]: undefined })); return; }
    if (await put(tag, { name })) setDrafts(d => ({ ...d, [tag.id]: undefined }));
  };

  const remove = async (tag) => {
    try {
      const { data } = await sendJson(`/api/tags/${tag.id}`, 'DELETE');
      showToast(t('toast.deleted', { name: tag.name }), undoToast(trashUndo(data), { showToast, t, onDone: onChanged }));
      onChanged();
    } catch (err) {
      showToast(failureText(t, err, 'tags.errSave'), { error: true });
    }
  };

  const origin = useShareOrigin(shareOn);
  const shareUrl = (tag) => `${origin}/share/${user.share_token}?list=tag&tag=${tag.id}`;
  const copy = async (tag) => {
    // Not copied: the link stays on screen to copy by hand.
    if (!await copyText(shareUrl(tag))) return showToast(shareUrl(tag), { error: true });
    setCopied(tag.id);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <Modal onClose={onClose} label={t('tags.title')} dirty={!!fresh.trim()}
      className="glass-panel" style={{ width: '560px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.9rem', background: 'var(--bg-secondary)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
        <h3 style={{ margin: 0 }}>{t('tags.title')}</h3>
        <button className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')} style={{ width: '28px', height: '28px', padding: 0 }}><X size={15} /></button>
      </div>
      <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('tags.manageHint')}</p>
      {!shareOn && <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('tags.shareNeedsSharing')}</p>}
      {tags.length === 0 && <p style={{ margin: 0, color: 'var(--text-muted)', textAlign: 'center', padding: '1rem 0' }}>{t('tags.none')}</p>}
      {tags.map(tag => (
        <div key={tag.id} style={{ border: '1px solid var(--border-glass)', borderRadius: 'var(--radius-sm)', padding: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
            <input className="input-control" value={drafts[tag.id] ?? tag.name} maxLength={40} aria-label={t('tags.name')}
              onChange={(e) => setDrafts(d => ({ ...d, [tag.id]: e.target.value }))}
              onBlur={() => rename(tag)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              style={{ flex: 1, fontSize: '0.85rem', padding: '0.3rem 0.5rem' }} />
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{t('panel.nCopies', { count: tag.count })}</span>
            <button type="button" className="btn btn-danger btn-icon-only" onClick={() => remove(tag)} aria-label={t('tags.delete', { name: tag.name })}
              style={{ width: 28, height: 28, padding: 0 }}><Trash2 size={13} /></button>
          </div>
          <div style={{ display: 'flex', gap: '0.3rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {TAG_COLORS.map(color => (
              <button key={color} type="button" onClick={() => put(tag, { color })} aria-label={t('tags.color', { color })} aria-pressed={tag.color === color}
                style={{ width: 20, height: 20, borderRadius: '50%', background: color, border: tag.color === color ? '2px solid var(--text-strong)' : '2px solid transparent', cursor: 'pointer', padding: 0 }} />
            ))}
            <span style={{ flex: 1 }} />
            {!collectionOf(user) && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.75rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input type="checkbox" checked={!!tag.shared} onChange={(e) => put(tag, { shared: e.target.checked })} />
                {t('tags.share')}
              </label>
            )}
            {tag.shared && shareOn ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => copy(tag)} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                {copied === tag.id ? <Check size={12} /> : <Link2 size={12} />} {t(copied === tag.id ? 'lists.copied' : 'tags.copyLink')}
              </button>
            ) : null}
          </div>
        </div>
      ))}
      <form className="cards-save" onSubmit={add}>
        <input className="input-control" value={fresh} onChange={(e) => setFresh(e.target.value)} maxLength={40} placeholder={t('tags.newPlaceholder')} aria-label={t('tags.newPlaceholder')} />
        <button type="submit" className="btn btn-primary" disabled={!fresh.trim()}>{t('common.add')}</button>
      </form>
    </Modal>
  );
}
