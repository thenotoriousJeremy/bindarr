import { memo, useState } from 'react';
import { ArrowDown, ArrowUp, Columns3, Minus, Plus } from 'lucide-react';
import { useT } from '../utils/i18n';
import CardImage from './CardImage';
import Price from './Price';
import VirtualGrid from './VirtualGrid';
import { CONDITIONS, conditionLabel, getPrintings, printingLabel, getLanguageNamesForGame } from '../utils/cardOptions';
import { COLUMNS, COLUMN_KEYS, rowValue, rowPaid, rowGain } from '../utils/collectionTable';
import { tagChipStyle } from '../utils/useTags';
import { getCardDisplayName } from '../utils/langHelper';
import { onActivateKey } from '../utils/a11y';

const cellSelect = { fontSize: '0.75rem', padding: '0.15rem 0.3rem', maxWidth: '9rem' };
const MIXED = '__mixed';

// One table row. Memoized like the grid's tiles: every prop is the row, a boolean,
// or a stable callback.
const TableRow = memo(function TableRow({ row, columns, selected, selectMode, onActivate, onEdit, onQuantity, pressHandlers, tagById, t }) {
  const game = row.game || 'pokemon';
  const s = row.stack;
  const mixedFinish = s && s.mixedPrinting;
  const mixedCondition = s && s.mixedCondition;
  const gain = rowGain(row);
  const paid = rowPaid(row);
  const [paidDraft, setPaidDraft] = useState(null);
  const qty = Number(row.quantity) || 1;
  const eachPaid = qty ? paid / qty : 0;

  const commitPaid = () => {
    if (paidDraft === null) return;
    const value = paidDraft.trim() === '' ? null : Number(paidDraft);
    setPaidDraft(null);
    if (value !== null && (!Number.isFinite(value) || value < 0)) return;
    if (value === eachPaid) return;
    onEdit(row, { purchase_price: value });
  };

  const cell = {
    card: (
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: '12rem' }}>
        {selectMode && <input type="checkbox" checked={selected} readOnly aria-label={t('collection.select')} tabIndex={-1} />}
        <div role="button" tabIndex={0} onClick={(e) => onActivate(row, e)} onKeyDown={onActivateKey((e) => onActivate(row, e))}
          {...pressHandlers(row.entry_id)} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', minWidth: 0 }}>
          <CardImage card={row} loading="lazy" draggable={false} style={{ width: 28, height: 39, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }} />
          <span style={{ fontWeight: 700, color: 'var(--text-strong)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {getCardDisplayName(row.name, row.language, row.printed_name)}
          </span>
        </div>
      </div>
    ),
    set: <span style={{ whiteSpace: 'nowrap' }}>{row.set_name}</span>,
    number: <span>{row.number}</span>,
    rarity: <span>{row.rarity}</span>,
    finish: (
      <select className="select-control" aria-label={t('card.printing')} style={cellSelect} disabled={selectMode}
        value={mixedFinish ? MIXED : row.printing} onChange={(e) => e.target.value !== MIXED && onEdit(row, { printing: e.target.value })}>
        {mixedFinish && <option value={MIXED}>{t('bulkEdit.mixed')}</option>}
        {getPrintings(game).map(p => <option key={p.value} value={p.value}>{printingLabel(t, p.value, game)}</option>)}
      </select>
    ),
    condition: (
      <select className="select-control" aria-label={t('card.condition')} style={cellSelect} disabled={selectMode}
        value={mixedCondition ? MIXED : row.condition} onChange={(e) => e.target.value !== MIXED && onEdit(row, { condition: e.target.value })}>
        {mixedCondition && <option value={MIXED}>{t('bulkEdit.mixed')}</option>}
        {CONDITIONS.map(c => <option key={c} value={c}>{conditionLabel(t, c)}</option>)}
      </select>
    ),
    language: (
      <select className="select-control" aria-label={t('card.language')} style={cellSelect} disabled={selectMode}
        value={row.language || 'English'} onChange={(e) => onEdit(row, { language: e.target.value })}>
        {getLanguageNamesForGame(game).map(l => <option key={l} value={l}>{l}</option>)}
      </select>
    ),
    qty: (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
        <button type="button" className="btn btn-secondary btn-icon-only" disabled={selectMode || qty <= 1} onClick={() => onQuantity(row, qty - 1)}
          aria-label={t('stack.removeOne')} style={{ width: 20, height: 20, padding: 0 }}><Minus size={10} /></button>
        <strong style={{ minWidth: '1.6rem', textAlign: 'center' }}>{qty}</strong>
        <button type="button" className="btn btn-secondary btn-icon-only" disabled={selectMode} onClick={() => onQuantity(row, qty + 1)}
          aria-label={t('stack.addOne')} style={{ width: 20, height: 20, padding: 0 }}><Plus size={10} /></button>
      </span>
    ),
    value: <Price value={rowValue(row)} currency={row.price_currency} />,
    paid: (
      <input type="number" min="0" step="0.01" className="input-control" aria-label={t('table.paidEach')} title={t('table.paidEach')}
        disabled={selectMode} value={paidDraft ?? (eachPaid ? String(Math.round(eachPaid * 100) / 100) : '')}
        placeholder="0.00" onChange={(e) => setPaidDraft(e.target.value)} onBlur={commitPaid}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        style={{ width: '5.5rem', fontSize: '0.75rem', padding: '0.15rem 0.3rem', textAlign: 'right' }} />
    ),
    gain: gain == null ? <span style={{ color: 'var(--text-muted)' }}>—</span> : (
      <span style={{ color: gain >= 0 ? 'var(--type-grass, #22c55e)' : 'var(--accent-red)' }}>
        <Price value={gain} currency={row.price_currency} />
      </span>
    ),
    container: <span style={{ whiteSpace: 'nowrap', color: row.location_name ? 'var(--text-secondary)' : 'var(--text-muted)' }}>{row.location_name || t('bulk.unassignedPile')}</span>,
    added: <span style={{ whiteSpace: 'nowrap' }}>{String(row.added_at || '').slice(0, 10)}</span>,
    tags: (
      <span style={{ display: 'inline-flex', gap: '0.2rem', flexWrap: 'wrap' }}>
        {(row.tag_ids || []).map(id => tagById.get(id) && (
          <span key={id} style={{ ...tagChipStyle(tagById.get(id).color), borderRadius: '999px', padding: '0 0.4rem', fontSize: '0.65rem', fontWeight: 600 }}>{tagById.get(id).name}</span>
        ))}
      </span>
    ),
  };

  return (
    <tr style={selected ? { background: 'rgba(255,71,71,0.12)' } : undefined}>
      {columns.map(key => (
        <td key={key} style={{ textAlign: COLUMNS[key].align || 'left', verticalAlign: 'middle', fontSize: '0.78rem' }}>{cell[key]}</td>
      ))}
    </tr>
  );
});

// The collection as a table: the columns the owner picks, sorted by clicking a
// heading, and the finish, condition, language, quantity and price paid edited in
// place. An edit on a stacked row applies to every copy in it.
export default function CollectionTable({ rows, columns, onColumns, sort, onSort, selectMode, selectedIds, onActivate, onEdit, onQuantity, pressHandlers, tagById }) {
  const { t } = useT();
  const [picking, setPicking] = useState(false);

  const renderRow = (row) => (
    <TableRow key={row.entry_id} row={row} columns={columns} t={t} tagById={tagById}
      selected={(row.member_ids || [row.entry_id]).every(id => selectedIds.has(id))}
      selectMode={selectMode} onActivate={onActivate} onEdit={onEdit} onQuantity={onQuantity} pressHandlers={pressHandlers} />
  );

  return (
    <div className="glass-panel" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '0.4rem 0.6rem', borderBottom: '1px solid var(--border-glass)' }}>
        <button type="button" className="btn btn-secondary btn-sm" aria-expanded={picking} onClick={() => setPicking(v => !v)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <Columns3 size={13} /> {t('table.columns')}
        </button>
      </div>
      {picking && (
        <div role="group" aria-label={t('table.columns')} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem 0.9rem', padding: '0.6rem 0.8rem', borderBottom: '1px solid var(--border-glass)', fontSize: '0.78rem' }}>
          {COLUMN_KEYS.filter(k => k !== 'card').map(key => (
            <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer' }}>
              <input type="checkbox" checked={columns.includes(key)}
                onChange={(e) => onColumns(e.target.checked ? [...columns, key] : columns.filter(c => c !== key))} />
              {t(COLUMNS[key].label)}
            </label>
          ))}
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>
        <table className="collection-table" style={{ minWidth: 0, width: '100%' }}>
          <thead>
            <tr>
              {columns.map(key => {
                const active = sort && sort.key === key;
                return (
                  <th key={key} scope="col" aria-sort={active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none'}
                    style={{ textAlign: COLUMNS[key].align || 'left', whiteSpace: 'nowrap' }}>
                    <button type="button" onClick={() => onSort(key)}
                      style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.2rem', padding: 0 }}>
                      {t(COLUMNS[key].label)}
                      {active && (sort.dir === 'desc' ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <VirtualGrid items={rows} renderItem={renderRow} as="tbody" spacer="rows" spacerColSpan={columns.length} />
        </table>
      </div>
    </div>
  );
}
