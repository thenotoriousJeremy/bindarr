import { useT } from '../utils/i18n';
import { useApi } from '../utils/useApi';
import { parseSqliteUtc } from '../utils/undo';
import { conditionLabel, printingLabel } from '../utils/cardOptions';
import { langLabel } from '../utils/languages';

// Fields as the history names them, and how their values read.
const FIELD_KEYS = {
  condition: 'card.condition', printing: 'panel.finish', language: 'card.language', purchase_price: 'card.purchasePrice',
  notes: 'nav.notes', is_trade: 'cards.trade', favorite: 'panel.favorite', added_at: 'sort.by.added_at',
  grader: 'card.grader', grade: 'card.grade', cert_number: 'card.certNumber', market_value: 'dash.value',
  location_id: 'nav.storage', card_id: 'bulkEdit.version', tags: 'tags.title',
  signed: 'copyFlag.signed', altered: 'copyFlag.altered', misprint: 'copyFlag.misprint', proxy: 'copyFlag.proxy',
};
const SHOWN = new Set(Object.keys(FIELD_KEYS));
// A box's price shared again can leave a copy's own price as it was: only the record of
// the share changed (utils/sealedCostAllocation.js), which is nothing to show.
const onlyShare = (ev) => Object.keys(ev.changes || {}).join() === 'box_share';

function valueText(t, field, value, game) {
  if (value == null || value === '') return '—';
  if (field === 'condition') return conditionLabel(t, value);
  if (field === 'printing') return printingLabel(t, value, game);
  if (field === 'language') return langLabel(value);
  if (field === 'grader') return value === 'Raw' ? t('card.graderRaw') : String(value);
  if (['is_trade', 'favorite', 'signed', 'altered', 'misprint', 'proxy'].includes(field)) return t(Number(value) ? 'common.yes' : 'common.no');
  if (field === 'tags') return Array.isArray(value) ? String(value.length) : String(value);
  return String(value);
}

// One copy's history (GET /api/collection/:id/history): added, edited, moved,
// split, sold, deleted, restored, with what changed.
export default function CopyHistory({ entryId, game }) {
  const { t, locale } = useT();
  const { data, error } = useApi(`/api/collection/${entryId}/history`);
  const events = Array.isArray(data?.events) ? data.events.filter(ev => !onlyShare(ev)) : data || error ? [] : null;

  return (
    <div style={{ fontSize: '0.875rem' }}>
      {(
        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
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
                  {ev.by_name && <span style={{ color: 'var(--text-secondary)' }}>{ev.by_name}</span>}
                  {ev.undone_at && <span style={{ color: 'var(--text-muted)' }}>{t('history.undone')}</span>}
                </div>
                {fields.length > 0 && ev.event !== 'added' && (
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {fields.map(([field, [before, after]]) => (
                      <div key={field}>{field === 'location_id' ? t('history.containerChanged') : `${t(FIELD_KEYS[field])}: ${valueText(t, field, before, game)} → ${valueText(t, field, after, game)}`}</div>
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
