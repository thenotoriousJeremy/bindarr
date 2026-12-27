import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Columns3, Download } from 'lucide-react';
import { useT } from '../utils/i18n';
import Price from './Price';
import VirtualGrid from './VirtualGrid';
import { CONDITIONS, conditionLabel, conditionShort, getPrintings, hasFinishes, printingLabel, getLanguageNamesForGame } from '../utils/cardOptions';
import { COLUMNS, COLUMN_KEYS, eachPaid, eachGain, eachValue } from '../utils/collectionTable';
import { priceText } from '../utils/formatPrice';
import { formatCount } from '../utils/translate';
import { readAmount } from '../utils/sale';
import { useEscape } from '../utils/a11y';
import { tagChipStyle } from '../utils/useTags';
import { getCardDisplayName } from '../utils/langHelper';
import { langLabel } from '../utils/languages';
import { showsWorth, takesGame } from '../utils/games';

const MIXED = '__mixed';
const NONE = [];

// A choice: open as soon as it is there, saved when one is made.
function Choice({ label, value, options, onSave, onEnd }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    ref.current.focus();
    // Only a press may open it, and not every browser can: then it is one press more.
    try { ref.current.showPicker(); } catch { /* it has the focus */ }
  }, []);
  return (
    <select ref={ref} className="select-control" aria-label={label} value={value} onBlur={() => onEnd(false)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onEnd(true); } }}
      onChange={(e) => { if (e.target.value !== MIXED) onSave(e.target.value); onEnd(true); }}>
      {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
  );
}

// Something typed: saved by Enter or by leaving it, left as it was by Esc.
function Typed({ label, value, number, onSave, onEnd }) {
  const ref = useRef(null);
  const [text, setText] = useState(value);
  const done = useRef(false);
  useLayoutEffect(() => { ref.current.select(); }, []);
  const end = (save, back) => {
    if (done.current) return;
    done.current = true;
    if (save && text !== value) onSave(text);
    onEnd(back);
  };
  return (
    <input ref={ref} className="input-control" aria-label={label} value={text} inputMode={number} maxLength={2000}
      onChange={(e) => setText(e.target.value)} onBlur={() => end(true, false)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return;
        e.preventDefault();
        end(e.key === 'Enter', true);
      }} />
  );
}

// One row. Its cells are text, and a field only while one is being changed. Memoized like
// the grid's tiles: every prop is the row, a string, a boolean or a stable callback.
const TableRow = memo(function TableRow({ row, place, places, columns, open, selected, partly, onActivate, onPick, onEdit, onMove, onQuantity, pressHandlers, tagById, t }) {
  const [editing, setEditing] = useState(null);
  const cells = useRef(null);
  const game = row.game || 'pokemon';
  const { stack } = row;
  const slab = !!row.grader && row.grader !== 'Raw';
  const name = getCardDisplayName(row.name, row.language, row.printed_name);
  const quantity = Number(row.quantity) || 1;
  const paid = eachPaid(row);
  const gain = eachGain(row);
  const up = Math.round((gain || 0) * 100) / 100;
  const mixed = [[MIXED, t('bulkEdit.mixed')]];

  const cell = {
    set: { text: row.set_name },
    number: { text: row.number && `#${row.number}` },
    finish: !hasFinishes(game) ? { text: '–' } : {
      text: stack?.mixedPrinting ? t('bulkEdit.mixed') : printingLabel(t, row.printing, game),
      value: stack?.mixedPrinting ? MIXED : row.printing,
      options: [...(stack?.mixedPrinting ? mixed : []), ...getPrintings(game).map(p => [p.value, printingLabel(t, p.value, game)])],
      save: (printing) => onEdit(row, { printing }),
    },
    condition: slab ? { text: `${row.grader} ${row.grade ?? ''}`.trim(), about: t('card.conditionGradedHint') } : {
      text: stack?.mixedCondition ? t('bulkEdit.mixed') : conditionShort(t, row.condition),
      about: conditionLabel(t, row.condition),
      value: stack?.mixedCondition ? MIXED : row.condition,
      options: [...(stack?.mixedCondition ? mixed : []), ...CONDITIONS.map(c => [c, conditionLabel(t, c)])],
      save: (condition) => onEdit(row, { condition }),
    },
    container: {
      text: place.split('\n')[0], about: place.replace('\n', ', '),
      value: row.location_id == null ? '' : String(row.location_id),
      options: [['', t('cards.unsorted')], ...places.filter(p => takesGame(p, game)).map(p => [String(p.id), p.name])],
      save: (id) => onMove(row, id ? Number(id) : null),
    },
    qty: slab ? { text: '1' } : {
      text: formatCount(quantity), value: String(quantity), number: 'numeric',
      save: (text) => { if (/^\d{1,4}$/.test(text.trim()) && Number(text) > 0) onQuantity(row, Number(text)); },
    },
    paid: {
      text: paid == null ? '–' : priceText(paid), value: paid == null ? '' : String(Math.round(paid * 100) / 100), number: 'decimal',
      save: (text) => { const amount = readAmount(text); if (!text.trim() || amount != null) onEdit(row, { purchase_price: amount }); },
    },
    value: { text: showsWorth(game, eachValue(row)) ? <Price value={eachValue(row)} currency={row.price_currency} /> : '–' },
    gain: { text: gain == null ? '–' : <span className={up < 0 ? 'home-down' : up > 0 ? 'home-up' : undefined}>{up < 0 ? '−' : up > 0 ? '+' : ''}<Price value={Math.abs(up)} currency={row.price_currency} /></span> },
    rarity: { text: row.rarity },
    language: {
      text: langLabel(row.language || 'English'), value: row.language || 'English',
      options: getLanguageNamesForGame(game).map(l => [l, langLabel(l)]),
      save: (language) => onEdit(row, { language }),
    },
    added: { text: String(row.added_at || '').slice(0, 10) },
    tags: { text: (row.tag_ids || []).map(id => tagById.get(id)).filter(Boolean).map(tag => <span key={tag.id} className="table-tag" style={tagChipStyle(tag.color)}>{tag.name}</span>) },
    notes: { text: row.notes, value: row.notes || '', save: (text) => onEdit(row, { notes: { mode: 'replace', text } }) },
  };
  const end = (key, back) => {
    setEditing(null);
    if (back) requestAnimationFrame(() => cells.current?.querySelector(`[data-cell="${key}"]`)?.focus());
  };

  return (
    <tr ref={cells} data-card={row.entry_id} className={selected || partly ? 'on' : open ? 'is-open' : undefined}>
      <td className="table-pick">
        <input type="checkbox" checked={selected} ref={(el) => { if (el) el.indeterminate = partly; }} onChange={() => {}} onClick={(e) => onPick(row, e)} aria-label={t('table.pick', { name })} />
      </td>
      {columns.map((key) => {
        if (key === 'card') return (
          <th key={key} scope="row">
            <button type="button" data-open="" onClick={(e) => onActivate(row, e)} {...pressHandlers(row.entry_id)}>
              {name}
            </button>
          </th>
        );
        const { text, about, value, options, number, save } = cell[key];
        const label = t('table.cell', { column: t(COLUMNS[key].label), name });
        const about2 = about || (typeof text === 'string' ? text : undefined);
        return (
          <td key={key} className={COLUMNS[key].align === 'right' ? 'cards-num' : undefined} title={about2 || undefined}>
            {!save ? <span>{text}</span> : editing === key ? (
              options ? <Choice label={label} value={value} options={options} onSave={save} onEnd={(back) => end(key, back)} />
                : <Typed label={label} value={value} number={number} onSave={save} onEnd={(back) => end(key, back)} />
            ) : (
              <button type="button" data-cell={key} aria-label={`${label}: ${about2 || t('table.empty')}`} onClick={() => setEditing(key)}>{text || ' '}</button>
            )}
          </td>
        );
      })}
    </tr>
  );
});

// Which columns there are: a panel under its button that stays while they are ticked.
function Columns({ columns, without, onColumns }) {
  const { t } = useT();
  const [at, setAt] = useState(null);
  const button = useRef(null);
  const close = () => { setAt(null); button.current?.focus({ preventScroll: true }); };
  useEscape(!!at, close);
  const toggle = () => {
    if (at) { setAt(null); return; }
    const box = button.current.getBoundingClientRect();
    const right = Math.max(8, document.documentElement.clientWidth - box.right);
    setAt({ top: box.bottom + 6, right, maxHeight: window.innerHeight - box.bottom - 16 });
  };
  return (
    <>
      <button ref={button} type="button" className="finder-chip" aria-expanded={!!at} aria-pressed={!!at} onClick={toggle}>
        <Columns3 size={16} aria-hidden="true" /> {t('table.columns')}
      </button>
      {at && createPortal(
        <>
          {/* A press anywhere else closes it; from the keyboard Esc does. */}
          <div className="table-columns-behind" onPointerDown={() => setAt(null)} />
          <fieldset className="table-columns" style={at}>
            <legend>{t('table.columns')}</legend>
            {COLUMN_KEYS.filter(key => key !== 'card' && !without.includes(key)).map((key, i) => (
              <label key={key} className="bulk-tick">
                <input type="checkbox" autoFocus={i === 0} checked={columns.includes(key)}
                  onChange={(e) => onColumns(e.target.checked ? [...columns, key] : columns.filter(c => c !== key))} />
                {t(COLUMNS[key].label)}
              </label>
            ))}
          </fieldset>
        </>,
        document.body
      )}
    </>
  );
}

// The collection as a table: the columns the owner picks, sorted by pressing a heading, and
// what a copy is changed by pressing it. A row can stand for several copies: a change goes
// for every one, and prices are for one of them. `placeOf(row)` says where it is, in lines.
// `without` are the columns the game has nothing for; the owner's choice keeps them.
export default function CollectionTable({
  gridRef, rows, places, placeOf, openId, columns: chosenColumns, without = NONE, onColumns, sort, onSort, selectMode, selectedIds, onActivate, onPick, onPickAll, onEdit, onMove, onQuantity, onExport, pressHandlers, tagById,
}) {
  const { t } = useT();
  const columns = useMemo(() => chosenColumns.filter(key => !without.includes(key)), [chosenColumns, without]);
  const membersOf = (row) => row.member_ids || [row.entry_id];
  const every = rows.length > 0 && selectedIds.size > 0 && rows.every(row => membersOf(row).every(id => selectedIds.has(id)));

  const renderRow = (row) => {
    const members = membersOf(row);
    const chosen = selectedIds.size ? members.filter(id => selectedIds.has(id)).length : 0;
    return (
      <TableRow key={row.entry_id} row={row} place={placeOf(row)} places={places} columns={columns} t={t} tagById={tagById} open={row.entry_id === openId}
        selected={chosen === members.length} partly={chosen > 0 && chosen < members.length}
        onActivate={onActivate} onPick={onPick} onEdit={onEdit} onMove={onMove} onQuantity={onQuantity} pressHandlers={pressHandlers} />
    );
  };

  return (
    <>
      <div className="table-head">
        <p>{t('table.hint')}</p>
        <Columns columns={chosenColumns} without={without} onColumns={onColumns} />
        {!selectMode && <button type="button" className="finder-chip" onClick={onExport} title={t('table.exportHint')}><Download size={16} aria-hidden="true" /> {t('cards.export')}</button>}
      </div>
      <div className="glass-panel cell-table">
        <table>
          <thead>
            <tr>
              <th scope="col" className="table-pick">
                <input type="checkbox" checked={every} ref={(el) => { if (el) el.indeterminate = !every && selectedIds.size > 0; }} onChange={() => onPickAll(!every)} aria-label={t('pick.all', { count: formatCount(rows.reduce((n, row) => n + (Number(row.quantity) || 1), 0)) })} />
              </th>
              {columns.map(key => {
                const active = sort && sort.key === key;
                return (
                  <th key={key} scope="col" className={COLUMNS[key].align === 'right' ? 'cards-num' : undefined} aria-sort={active ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none'}>
                    <button type="button" onClick={() => onSort(key)}>
                      {t(COLUMNS[key].short || COLUMNS[key].label)}
                      {active && (sort.dir === 'desc' ? <ArrowDown size={14} aria-hidden="true" /> : <ArrowUp size={14} aria-hidden="true" />)}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <VirtualGrid ref={gridRef} items={rows} renderItem={renderRow} as="tbody" spacer="rows" spacerColSpan={columns.length + 1} />
        </table>
      </div>
    </>
  );
}
