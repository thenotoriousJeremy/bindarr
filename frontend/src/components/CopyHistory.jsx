import { useState } from 'react';
import { History } from 'lucide-react';
import { useT } from '../utils/i18n';
import { fetchJson } from '../utils/request';
import { parseSqliteUtc } from '../utils/undo';
import { conditionLabel, printingLabel } from '../utils/cardOptions';

// Fields as the history names them, and how their values read.
const FIELD_KEYS = {
  condition: 'card.condition', printing: 'card.printing', language: 'card.language', purchase_price: 'card.purchasePrice',
  notes: 'nav.notes', is_trade: 'inspector.listedInTrade', favorite: 'inspector.favorite', added_at: 'inspector.dateAdded',
  grader: 'card.grader', grade: 'card.grade', cert_number: 'card.certNumber', market_value: 'inspector.copyValue',
  location_id: 'inspector.storageContainer', card_id: 'bulkEdit.version', tags: 'tags.title',
  signed: 'copyFlag.signed', altered: 'copyFlag.altered', misprint: 'copyFlag.misprint', proxy: 'copyFlag.proxy',
};
const SHOWN = new Set(Object.keys(FIELD_KEYS));

function valueText(t, field, value, game) {
  if (value == null || value === '') return '—';
  if (field === 'condition') return conditionLabel(t, value);
  if (field === 'printing') return printingLabel(t, value, game);
  if (['is_trade', 'favorite', 'signed', 'altered', 'misprint', 'proxy'].includes(field)) return t(Number(value) ? 'bulkEdit.yes' : 'bulkEdit.no');
  if (field === 'tags') return Array.isArray(value) ? String(value.length) : String(value);
  if (field === 'location_id') return t('history.containerChanged');
  return String(value);
}

// One copy's history (GET /api/collection/:id/history): added, edited, moved,
// split, sold, deleted, restored, with what changed. Loaded when opened, since
// most visits to a card never look.
export default function CopyHistory({ entryId, game }) {
  const { t, locale } = useT();
  const [events, setEvents] = useState(null);
  const [open, setOpen] = useState(false);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && events === null && entryId) {
      try {
        const { data } = await fetchJson(`/api/collection/${entryId}/history`);
        setEvents(Array.isArray(data?.events) ? data.events : []);
      } catch {
        setEvents([]);
      }
    }
  };

  return (
    <div style={{ fontSize: '0.75rem' }}>
      <button type="button" className="btn btn-secondary btn-sm" aria-expanded={open} onClick={toggle}
        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
        <History size={12} /> {t('history.title')}
      </button>
      {open && (
        <ol style={{ listStyle: 'none', margin: '0.5rem 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          {events === null && <li><div className="spinner" style={{ width: 16, height: 16 }} /></li>}
          {events && events.length === 0 && <li style={{ color: 'var(--text-muted)' }}>{t('history.empty')}</li>}
          {(events || []).map(ev => {
            const when = parseSqliteUtc(ev.created_at);
            const fields = Object.entries(ev.changes || {}).filter(([field]) => SHOWN.has(field));
            return (
              <li key={ev.id} style={{ borderLeft: '2px solid var(--border-glass-hover)', paddingLeft: '0.5rem', opacity: ev.undone_at ? 0.55 : 1 }}>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <strong style={{ color: 'var(--text-strong)' }}>{t(`history.event.${ev.event}`)}</strong>
                  <span style={{ color: 'var(--text-muted)' }}>{when ? when.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : ''}</span>
                  {ev.undone_at && <span style={{ color: 'var(--text-muted)' }}>{t('history.undone')}</span>}
                </div>
                {fields.length > 0 && ev.event !== 'added' && (
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {fields.map(([field, [before, after]]) => (
                      <div key={field}>{t(FIELD_KEYS[field])}: {valueText(t, field, before, game)} → {valueText(t, field, after, game)}</div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
