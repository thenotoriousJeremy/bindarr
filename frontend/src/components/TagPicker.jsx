import { useState } from 'react';
import { Plus, Check } from 'lucide-react';
import { useT } from '../utils/i18n';
import { apiErrorText } from '../utils/apiError';
import { tagChipStyle, TAG_COLORS } from '../utils/useTags';

// The user's tags as chips to switch on and off, and a field to make a new one.
// `value` is the chosen tag ids; `onChange(ids)` gets the next list. `tags` and
// `onCreate(name, color)` come from useTags. `label` heads the group.
export default function TagPicker({ tags, value, onChange, onCreate, label, showToast, compact = false }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = new Set(value || []);

  const toggle = (id) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange([...next]);
  };

  const create = async (e) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || !onCreate) return;
    setBusy(true);
    const { tag, error } = await onCreate(clean, TAG_COLORS[tags.length % TAG_COLORS.length]);
    setBusy(false);
    if (tag) {
      setName('');
      onChange([...chosen, tag.id]);
    } else if (showToast) {
      showToast(apiErrorText(t, error, 'tags.errCreate'));
    }
  };

  return (
    <div role="group" aria-label={label || t('tags.title')} style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
      {label && <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{label}</div>}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
        {tags.length === 0 && <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('tags.none')}</span>}
        {tags.map(tag => {
          const on = chosen.has(tag.id);
          return (
            <button key={tag.id} type="button" aria-pressed={on} onClick={() => toggle(tag.id)}
              className="tag-chip"
              style={{
                ...(on ? tagChipStyle(tag.color) : { background: 'transparent', color: 'var(--text-secondary)' }),
                border: `1px solid ${on ? 'transparent' : 'var(--border-glass-hover)'}`,
                borderRadius: '999px', padding: compact ? '0.1rem 0.5rem' : '0.2rem 0.6rem', fontSize: '0.75rem', fontWeight: 600,
                display: 'inline-flex', alignItems: 'center', gap: '0.25rem', cursor: 'pointer',
              }}>
              {on ? <Check size={11} /> : <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: tag.color }} />}
              {tag.name}
            </button>
          );
        })}
      </div>
      {onCreate && (
        <form onSubmit={create} style={{ display: 'flex', gap: '0.35rem' }}>
          <input className="input-control" value={name} onChange={(e) => setName(e.target.value)} maxLength={40}
            placeholder={t('tags.newPlaceholder')} aria-label={t('tags.newPlaceholder')} style={{ fontSize: '0.78rem', padding: '0.3rem 0.5rem', flex: 1 }} />
          <button type="submit" className="btn btn-secondary" disabled={busy || !name.trim()} style={{ fontSize: '0.75rem', padding: '0.3rem 0.6rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <Plus size={12} /> {t('tags.add')}
          </button>
        </form>
      )}
    </div>
  );
}
