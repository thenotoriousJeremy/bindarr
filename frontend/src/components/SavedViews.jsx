import { useState } from 'react';
import { Bookmark, Trash2 } from 'lucide-react';
import { useT } from '../utils/i18n';
import { useApi } from '../utils/useApi';
import { apiErrorText } from '../utils/apiError';

// Saved collection views (GET/POST/PUT/DELETE /api/views): a name for the screen's
// search, filters, sort, stacking, view mode and columns, kept on the server so a
// view saved on one device is on the others. Picking one applies it; the one in
// use can be saved over with what is on screen now, or deleted.
export default function SavedViews({ current, onApply, showToast }) {
  const { t } = useT();
  const { data, refetch } = useApi('/api/views');
  const views = Array.isArray(data?.views) ? data.views : [];
  const [activeId, setActiveId] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const active = views.find(v => String(v.id) === String(activeId)) || null;

  const call = async (url, method, body) => {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw out;
    return out;
  };

  const pick = (id) => {
    setActiveId(id);
    const view = views.find(v => String(v.id) === String(id));
    if (view) onApply(view.config);
  };

  const save = async (e) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    try {
      const { view } = await call('/api/views', 'POST', { name: clean, config: current });
      await refetch();
      setActiveId(String(view.id));
      setNaming(false);
      setName('');
      showToast(t('views.saved', { name: clean }));
    } catch (err) {
      showToast(apiErrorText(t, err, 'views.errSave'));
    }
  };

  const update = async () => {
    if (!active) return;
    try {
      await call(`/api/views/${active.id}`, 'PUT', { config: current });
      await refetch();
      showToast(t('views.updated', { name: active.name }));
    } catch (err) {
      showToast(apiErrorText(t, err, 'views.errSave'));
    }
  };

  const remove = async () => {
    if (!active || !window.confirm(t('views.confirmDelete', { name: active.name }))) return;
    try {
      await call(`/api/views/${active.id}`, 'DELETE');
      setActiveId('');
      await refetch();
    } catch (err) {
      showToast(apiErrorText(t, err, 'views.errSave'));
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
      <Bookmark size={14} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
      <select className="select-control" aria-label={t('views.title')} value={activeId} onChange={(e) => pick(e.target.value)}
        style={{ fontSize: '0.78rem', padding: '0.3rem 0.4rem', maxWidth: '12rem' }}>
        <option value="">{t(views.length ? 'views.pick' : 'views.none')}</option>
        {views.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
      {active && (
        <>
          <button type="button" className="btn btn-secondary btn-sm" onClick={update}>{t('views.update')}</button>
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={remove} aria-label={t('views.delete', { name: active.name })}
            style={{ width: 26, height: 26, padding: 0 }}><Trash2 size={12} /></button>
        </>
      )}
      {naming ? (
        <form onSubmit={save} style={{ display: 'flex', gap: '0.3rem' }}>
          <input className="input-control" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={60}
            placeholder={t('views.namePlaceholder')} aria-label={t('views.namePlaceholder')} style={{ fontSize: '0.78rem', padding: '0.3rem 0.45rem', width: '10rem' }} />
          <button type="submit" className="btn btn-primary btn-sm" disabled={!name.trim()}>{t('common.save')}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNaming(false)}>{t('common.cancel')}</button>
        </form>
      ) : (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setNaming(true)}>{t('views.saveAs')}</button>
      )}
    </div>
  );
}
