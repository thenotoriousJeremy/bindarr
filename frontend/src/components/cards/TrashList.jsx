import { useState } from 'react';
import { Archive, BookOpen, Bell, FileText, Image, Layers, List, Package, RotateCcw, Search, Tag, Trash2, User } from 'lucide-react';
import CardImage from '../CardImage';
import CardsHead from './CardsHead';
import { ask } from '../../utils/ask';
import { daysAgo } from '../../utils/daysAgo';
import { joinNames } from '../../utils/translate';
import { sendJson } from '../../utils/request';
import { failureText } from '../../utils/apiError';
import { daysLeft, parseSqliteUtc, runUndo, trashCount, undoSaid } from '../../utils/undo';
import { useT } from '../../utils/i18n';

const NAMES = 2;
const DAYS = 30;
// What else can be in here, by the server's kind (utils/thingTrash.js).
const ICONS = {
  deck: Layers, list: List, note: FileText, tag: Tag, view: Search, place: Archive, page: BookOpen,
  purchase: Package, person: User, channel: Bell, artwork: Image,
};

// What one delete took: the card, or the first of them and how many more.
function Copies({ batch }) {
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

// Or the deck, the list, the container...
function Thing({ item }) {
  const { t } = useT();
  const Icon = ICONS[item.kind] || Trash2;
  const kind = t(`trash.kind.${item.kind}`);
  return (
    <div className="trash-card">
      <span className="trash-icon"><Icon size={20} aria-hidden="true" /></span>
      <div><b>{item.name || kind}</b>{item.name && <span>{kind}</span>}</div>
    </div>
  );
}

// What was deleted, one row for each time something was: put back, or gone for good.
// After 30 days the server lets go of it by itself. `source` is the useApi answer of
// GET /api/collection/trash.
export default function TrashList({ source, onPick, onChanged, showToast }) {
  const { t, locale } = useT();
  const [busy, setBusy] = useState(false);
  const rows = [...(source.data?.batches || []), ...(source.data?.items || [])].sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  const count = trashCount(source.data) || 0;

  const restore = async (row) => {
    setBusy(true);
    const undo = { kind: 'trash', batch: row.batch_id };
    showToast(...undoSaid(t, undo, await runUndo(undo)));
    setBusy(false);
    onChanged();
  };
  // One row, or all of them. The one place where deleting asks: nothing gets it back.
  const remove = async (row) => {
    const left = (row ? [row] : rows).map(one => daysLeft(one.expires_at));
    const [from, to] = [Math.min(...left), Math.max(...left)];
    const things = row ? row.count || 1 : count;
    const title = row?.kind ? t('trash.askThing', { name: row.name || t(`trash.kind.${row.kind}`) })
      : t(rows.some(one => one.kind) && !row ? 'trash.askAll' : 'trash.ask', { count: things });
    const text = `${from === to ? t('trash.goesIn', { count: to }) : t('trash.goesBetween', { from, to })} ${t('trash.noWayBack')}`;
    if (!await ask({ title, text, yes: t('trash.deleteForever'), no: t('trash.keep', { count: things }) })) return;
    setBusy(true);
    try {
      await sendJson(`/api/collection/trash${row ? `/${encodeURIComponent(row.batch_id)}` : ''}`, 'DELETE');
      showToast(t('trash.deleted'));
    } catch (err) {
      showToast(failureText(t, err, 'trash.errAction'), { error: true });
    }
    setBusy(false);
    onChanged();
  };

  return (
    <>
      <CardsHead title={t('trash.title')} onPick={onPick} about={count > 0 && t('trash.about', { count, days: DAYS })}>
        {count > 0 && <button type="button" className="finder-chip" disabled={busy} onClick={() => remove(null)}><Trash2 size={16} aria-hidden="true" /> {t('trash.emptyAll')}</button>}
      </CardsHead>
      {!source.data && !source.error ? <div key="wait" className="spinner" /> : !rows.length ? (
        <div className="cards-none"><p><b>{t(source.error ? 'trash.errLoad' : 'trash.empty')}</b></p>{!source.error && <p>{t('trash.emptyHint', { days: DAYS })}</p>}</div>
      ) : (
        <div className="glass-panel cards-table">
          <table>
            <thead><tr>
              <th scope="col">{t('trash.colWhat')}</th><th scope="col" className="cards-num">{t('trash.colCards')}</th>
              <th scope="col">{t('trash.colDeleted')}</th><th scope="col">{t('trash.colGone')}</th><th aria-hidden="true" />
            </tr></thead>
            <tbody>
              {rows.map(row => {
                const day = parseSqliteUtc(row.deleted_at);
                const cards = row.kind ? row.card_count : row.count;
                return (
                  <tr key={row.batch_id}>
                    <td>{row.kind ? <Thing item={row} /> : <Copies batch={row} />}</td>
                    <td className="cards-num" data-label={t('trash.colCards')}>{cards ?? ''}</td>
                    <td data-label={t('trash.colDeleted')} title={day?.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}>{day && daysAgo(day, locale)}</td>
                    <td data-label={t('trash.colGone')}>{t('trash.daysLeft', { count: daysLeft(row.expires_at) })}</td>
                    <td>
                      <div className="cards-row-acts">
                        <button type="button" className="finder-chip" disabled={busy} onClick={() => restore(row)}><RotateCcw size={15} aria-hidden="true" /> {t('trash.putBack')}</button>
                        <button type="button" className="finder-tool" disabled={busy} onClick={() => remove(row)} aria-label={t('trash.deleteForever')} title={t('trash.deleteForever')}><Trash2 size={17} aria-hidden="true" /></button>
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
