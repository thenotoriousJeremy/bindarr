import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import Modal from './Modal';
import { useT } from '../utils/i18n';
import { getLanguagesForGame, langLabel } from '../utils/languages';
import { apiErrorText } from '../utils/apiError';
import { useApi } from '../utils/useApi';
import { sendJson } from '../utils/request';
import { noteArtChanged } from '../utils/cardArt';
import { isDeviceMode } from '../apiBase';

const MAX_PICTURE_BYTES = 8 * 1024 * 1024; // matches backend/src/cardArt.js

const readDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('read failed'));
  reader.readAsDataURL(file);
});

// The form for a card no provider has (backend/src/routes/customCards.js). With
// `card` (id and fields) it edits that card; without, it creates one, seeded with
// `initial`. onSaved(card, { another }) gets the card as the server has it;
// `another` keeps the dialog open for the next card of the same set.
export default function CustomCardForm({ card = null, initial = {}, onSaved, onClose, showToast }) {
  const { t } = useT();
  const start = card || initial;
  const [fields, setFields] = useState(() => ({
    name: start.name || '', set_name: start.set_name || '', number: start.number || '',
    rarity: start.rarity || '', type: start.type || '', language: start.language || 'English',
  }));
  const [picture, setPicture] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  // Bumped after each card: empties the file input and asks for the sets again.
  const [round, setRound] = useState(0);
  const { data: sets } = useApi(`/api/custom-cards/sets?n=${round}`);
  // Pictures are decoded and stored by the server, which a phone on its own lacks.
  const pictures = !isDeviceMode();

  const set = (field) => (e) => { setFields((f) => ({ ...f, [field]: e.target.value })); setDirty(true); };

  const save = async (another) => {
    if (busy) return;
    if (!fields.name.trim() || !fields.set_name.trim()) { setError(t('customCard.errRequired')); return; }
    if (picture && picture.size > MAX_PICTURE_BYTES) { setError(t('art.tooLarge')); return; }
    setBusy(true);
    setError('');
    try {
      const { data: saved } = card
        ? await sendJson(`/api/custom-cards/${encodeURIComponent(card.id)}`, 'PUT', fields)
        : await sendJson('/api/custom-cards', 'POST', fields);
      // An existing card keeps its picture: it may well be somebody else's.
      let pictureFailed = false;
      if (picture && !saved.existing) {
        try {
          await sendJson(`/api/card-art/${encodeURIComponent(saved.id)}`, 'POST', { image: await readDataUrl(picture) });
          noteArtChanged(saved.id, true);
        } catch (err) {
          pictureFailed = true;
          showToast?.(t('customCard.errPicture', { message: err.body?.error || err.message }), { error: true });
        }
      }
      // There is one toast at a time: saying "created" too would replace the failure.
      if (!pictureFailed) {
        const done = saved.existing ? 'customCard.exists' : card ? 'common.saved' : 'customCard.created';
        showToast?.(t(done, { name: saved.name }));
      }
      if (another) {
        setFields((f) => ({ ...f, name: '', number: '' }));
        setPicture(null);
        setDirty(false);
        setRound((n) => n + 1);
      }
      onSaved(saved, { another });
    } catch (err) {
      setError(apiErrorText(t, err.body, 'common.errSave'));
    } finally {
      setBusy(false);
    }
  };

  const text = (field, label, props) => (
    <div className="form-group" style={{ marginBottom: 0 }}>
      <label htmlFor={`custom-card-${field}`}>{label}</label>
      <input id={`custom-card-${field}`} type="text" className="input-control" value={fields[field]} onChange={set(field)} {...props} />
    </div>
  );

  const dialog = (
    <Modal onClose={onClose} label={t(card ? 'customCard.editTitle' : 'customCard.createTitle')} dirty={dirty}
      className="glass-panel" style={{ width: '480px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem', background: 'var(--bg-secondary)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <h3 style={{ margin: 0 }}>{t(card ? 'customCard.editTitle' : 'customCard.createTitle')}</h3>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')}
          style={{ width: '28px', height: '28px', padding: 0 }}>
          <X size={15} />
        </button>
      </div>
      <p style={{ margin: '0 0 0.9rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('customCard.hint')}</p>
      <form onSubmit={(e) => { e.preventDefault(); save(false); }} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {text('name', t('common.name'), { maxLength: 200, required: true, 'data-autofocus': true })}
        {text('set_name', t('panel.set'), { maxLength: 100, required: true, list: 'custom-card-sets', autoComplete: 'off' })}
        <datalist id="custom-card-sets">
          {(sets || []).map((s) => <option key={s.id} value={s.name} />)}
        </datalist>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.75rem' }}>
          {text('number', t('table.number'), { maxLength: 30 })}
          {text('rarity', t('panel.rarity'), { maxLength: 50 })}
          {text('type', t('panel.type'), { maxLength: 50 })}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="custom-card-language">{t('card.language')}</label>
            <select id="custom-card-language" className="select-control" value={fields.language} onChange={set('language')}>
              {getLanguagesForGame('custom').map((l) => <option key={l.code} value={l.name}>{langLabel(l.code)}</option>)}
            </select>
          </div>
        </div>
        {pictures && (
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label htmlFor="custom-card-picture">{t('customCard.picture')}</label>
            <input key={round} id="custom-card-picture" type="file" accept="image/jpeg,image/png,image/webp"
              onChange={(e) => { setPicture(e.target.files?.[0] || null); setDirty(true); }} />
          </div>
        )}
        {error && <div role="alert" style={{ fontSize: '0.8rem', color: 'var(--accent-red)' }}>{error}</div>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          {!card && (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => save(true)}>
              {t('customCard.createAnother')}
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {t(card ? 'common.save' : 'common.create')}
          </button>
        </div>
      </form>
    </Modal>
  );
  // Out on the body: the places this opens from (the add drawer, a card popup)
  // are transformed or blurred, which would trap a fixed dialog inside them.
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}
