import { useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import CardImage from '../CardImage';
import CardsHead from './CardsHead';
import { daysAgo } from '../../utils/daysAgo';
import { joinNames } from '../../utils/translate';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { daysLeft, parseSqliteUtc, runUndo, undoResult } from '../../utils/undo';
import { useT } from '../../utils/i18n';

const NAMES = 2;
const DAYS = 30;

// What one delete took: the card, or the first of them and how many more.
function Deleted({ batch }) {
  const { t } = useT();
  const names = [...new Set(batch.cards.map(c => c.name || c.card_id))];
  const [first] = batch.cards;
  const one = names.length === 1 && batch.count <= batch.cards.length;
  const rest = batch.count - batch.cards.filter(c => names.slice(0, NAMES).includes(c.name || c.card_id)).length;
  return (
    <div className="trash-card">
      <CardImage card={first} alt="" loading="lazy" />
      <div>
        <b>{one ? names[0] : joinNames(names.slice(0, NAMES))}{!one && rest > 0 && ` ${t('trash.more', { count: rest })}`}</b>
        {one && <span>{[first.set_name, first.number && `#${first.number}`].filter(Boolean).join(' · ')}</span>}
      </div>
    </div>
  );
}

// Copies that were deleted, one row for each time something was: put back, or gone for
// good. After 30 days the server lets go of them by itself. `source` is the useApi answer
// of GET /api/collection/trash.
export default function TrashList({ source, onPick, onChanged, showToast }) {
  const { t, locale } = useT();
  const [busy, setBusy] = useState(false);
  const batches = source.data?.batches || [];
  const count = batches.reduce((n, b) => n + b.count, 0);

  const restore = async (batch) => {
    setBusy(true);
    const undo = { kind: 'trash', batch: batch.batch_id };
    const result = await runUndo(undo);
    const { key, values } = undoResult(undo, result);
    showToast(t(key, values));
    setBusy(false);
    onChanged();
  };
  const remove = async (batch, question) => {
    if (!window.confirm(question)) return;
    setBusy(true);
    try {
      await sendJson(`/api/collection/trash${batch ? `/${encodeURIComponent(batch.batch_id)}` : ''}`, 'DELETE');
      showToast(t('trash.deleted'));
    } catch (err) {
      showToast(failureText(t, err, 'trash.errAction'));
    }
    setBusy(false);
    onChanged();
  };

  return (
    <>
      <CardsHead title={t('trash.title')} onPick={onPick} about={count > 0 && t('trash.about', { count, days: DAYS })}>
        {count > 0 && <button type="button" className="finder-chip" disabled={busy} onClick={() => remove(null, t('trash.confirmEmpty'))}><Trash2 size={16} aria-hidden="true" /> {t('trash.emptyAll')}</button>}
      </CardsHead>
      {!source.data && !source.error ? <div key="wait" className="spinner" /> : !batches.length ? (
        <div className="cards-none"><p><b>{t(source.error ? 'trash.errLoad' : 'trash.empty')}</b></p>{!source.error && <p>{t('trash.emptyHint', { days: DAYS })}</p>}</div>
      ) : (
        <div className="glass-panel cards-table">
          <table>
            <thead><tr>
              <th scope="col">{t('collection.colCard')}</th><th scope="col" className="cards-num">{t('trash.colCopies')}</th>
              <th scope="col">{t('trash.colDeleted')}</th><th scope="col">{t('trash.colGone')}</th><th aria-hidden="true" />
            </tr></thead>
            <tbody>
              {batches.map(batch => {
                const day = parseSqliteUtc(batch.deleted_at);
                return (
                  <tr key={batch.batch_id}>
                    <td><Deleted batch={batch} /></td>
                    <td className="cards-num" data-label={t('trash.colCopies')}>{batch.count}</td>
                    <td data-label={t('trash.colDeleted')} title={day?.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}>{day && daysAgo(day, locale)}</td>
                    <td data-label={t('trash.colGone')}>{t('trash.daysLeft', { count: daysLeft(batch.expires_at) })}</td>
                    <td>
                      <div className="cards-row-acts">
                        <button type="button" className="finder-chip" disabled={busy} onClick={() => restore(batch)}><RotateCcw size={15} aria-hidden="true" /> {t('trash.putBack')}</button>
                        <button type="button" className="finder-tool" disabled={busy} onClick={() => remove(batch, t('trash.confirmDeleteBatch', { count: batch.count }))} aria-label={t('trash.deleteForever')} title={t('trash.deleteForever')}><Trash2 size={17} aria-hidden="true" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
