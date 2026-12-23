import { useState } from 'react';
import { Bookmark } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';

// Keep what the cards are narrowed down to, and how they are drawn, under a name (POST
// /api/views): it is then in the left column, on every device. A saved one that was
// changed (`own`) can be saved over instead. What a search finds is kept the same way
// (components/FindPage.jsx), with the line that finds it as the first name (`suggest`).
export default function SaveView({ view, own, suggest = '', said = 'views.saved', onSaved, showToast }) {
  const { t } = useT();
  const [name, setName] = useState(null);

  const put = async () => {
    try {
      await sendJson(`/api/views/${own.id}`, 'PUT', { config: view });
      showToast(t('views.updated', { name: own.name }));
      onSaved(own.id);
    } catch (err) {
      showToast(failureText(t, err, 'views.errSave'), { error: true });
    }
  };
  const save = async (e) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    try {
      const { data } = await sendJson('/api/views', 'POST', { name: clean, config: view });
      setName(null);
      showToast(t(said, { name: clean }));
      onSaved(data.view.id);
    } catch (err) {
      showToast(failureText(t, err, 'views.errSave'), { error: true });
    }
  };

  if (name != null) {
    return (
      <form className="cards-save" onSubmit={save}>
        <input className="input-control" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={60} placeholder={t('views.namePlaceholder')} aria-label={t('views.namePlaceholder')} />
        <button type="submit" className="btn btn-primary" disabled={!name.trim()}>{t('common.save')}</button>
        <button type="button" className="btn btn-secondary" onClick={() => setName(null)}>{t('common.cancel')}</button>
      </form>
    );
  }
  return (
    <>
      {own && <button type="button" className="finder-link" onClick={put}>{t('views.saveChanges')}</button>}
      <button type="button" className="finder-link" onClick={() => setName(suggest.slice(0, 60))}><Bookmark size={16} aria-hidden="true" /> {t('views.saveAs')}</button>
    </>
  );
}
