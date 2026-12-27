import { useMemo, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import Modal from './Modal';
import TagPicker from './TagPicker';
import PrintingPicker from './PrintingPicker';
import { useT } from '../utils/i18n';
import { CONDITIONS, COPY_FLAGS, GRADERS, GRADES, conditionLabel, printingLabel } from '../utils/cardOptions';
import { apiErrorText } from '../utils/apiError';
import { undoToast, historyUndo } from '../utils/undo';
import { localInputValue } from '../utils/addedAt';
import { currencySymbol } from '../utils/formatPrice';
import { langLabel } from '../utils/languages';
import { sendJson } from '../utils/request';
import { joinNames } from '../utils/translate';
import { EMPTY_FORM, changesFromForm, flagNow, flagPressed, formProblem, previewEdit, selectionOptions, singleCardOf } from '../utils/bulkEdit';
import { useTags } from '../utils/useTags';

// What each change is called on the line that says what will change.
const CHANGED = {
  condition: 'card.condition', printing: 'panel.finish', language: 'card.language', purchase_price: 'panel.paid', purchase_split: 'panel.paid',
  market_value: 'dash.value', notes: 'panel.note', is_trade: 'cards.trade', favorite: 'panel.favorite', added_at: 'panel.added',
  tags_add: 'tags.title', tags_remove: 'tags.title', grader: 'card.grader', card_id: 'bulkEdit.version',
  ...Object.fromEntries(COPY_FLAGS.map(flag => [flag, `copyFlag.${flag}`])),
};

// Changes the chosen copies at once (POST /api/collection/edit): only what is filled in,
// the rest stays as it is on each. `rows` are the copies as the page holds them. What
// cannot apply to some of them is said before, and all of it can be undone after.
export default function BulkEditDialog({ rows, onClose, onApplied, showToast }) {
  const { t } = useT();
  const { tags, create, reload } = useTags();
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [picking, setPicking] = useState(false);
  const set = (patch) => setForm(f => ({ ...f, ...patch }));
  const put = (field) => (e) => set({ [field]: e.target.value });

  const options = useMemo(() => selectionOptions(rows), [rows]);
  const single = useMemo(() => singleCardOf(rows), [rows]);
  const changes = useMemo(() => changesFromForm(form), [form]);
  const problem = formProblem(form);
  const preview = useMemo(() => previewEdit(rows, changes, { version: form.version }), [rows, changes, form.version]);
  const skipped = Object.entries(preview.skipped).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n })).join(' · ');
  const oneGame = options.games.length === 1 ? options.games[0] : null;
  const symbol = currencySymbol();

  const submit = async (e) => {
    e.preventDefault();
    if (!changes || problem || busy) return;
    setBusy(true);
    try {
      const { data } = await sendJson('/api/collection/edit', 'POST', { entry_ids: rows.map(r => r.entry_id), changes });
      const left = Object.entries(data.skipped || {}).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n }));
      showToast([t('bulkEdit.done', { count: data.affected || 0 }), ...left].join(' · '),
        undoToast(historyUndo(data), { showToast, t, onDone: () => { reload(); onApplied({ undone: true }); } }));
      reload();
      onApplied(data);
      onClose();
    } catch (err) {
      console.error(err);
      showToast(apiErrorText(t, err.body, 'bulkEdit.errApply'), { error: true });
      setBusy(false);
    }
  };

  const pick = (field, label, list) => (
    <label className="add-field">
      <span>{label}</span>
      <select className="select-control" value={form[field]} onChange={put(field)}>
        <option value="">{t('bulkEdit.leave')}</option>
        {list.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </label>
  );
  // An amount and, beside it, what it means.
  const money = (field, mode, label, modes, none) => (
    <div className="add-field">
      <span id={`bulk-${field}`}>{label}</span>
      <span className="bulk-two">
        {form[mode] !== none && (
          <span className="copy-money">
            <i aria-hidden="true">{symbol}</i>
            <input type="number" inputMode="decimal" min="0" step="0.01" className="input-control" aria-labelledby={`bulk-${field}`} value={form[field]} onChange={put(field)} placeholder={t('bulkEdit.leave')} />
          </span>
        )}
        <select className="select-control" aria-label={t('bulkEdit.how', { field: label })} value={form[mode]} onChange={put(mode)}>
          {modes.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </span>
    </div>
  );
  const tick = (field, label) => {
    const now = flagNow(rows, form, field);
    return (
      <label className="bulk-tick">
        <input type="checkbox" checked={now === true} ref={(el) => { if (el) el.indeterminate = now === null; }} onChange={() => set(flagPressed(rows, form, field))} />
        <span>{label}</span>
      </label>
    );
  };
  const names = changes ? [...new Set(Object.keys(changes).map(key => CHANGED[key]).filter(Boolean))].map(key => t(key)) : [];

  return (
    <Modal onClose={onClose} labelledBy="bulk-edit" dirty={!!changes} overlayClassName="modal-overlay modal-overlay--sheet" className="add-card-dialog copy-form bulk-form">
      <div className="add-sheet-head">
        <h2 id="bulk-edit">{t('bulkEdit.title', { count: rows.length })}<small>{t('bulkEdit.hint')}</small></h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <div className="bulk-tags">
        <TagPicker label={t('bulkEdit.tagsAdd')} tags={tags} value={form.tagsAdd} onCreate={create} showToast={showToast}
          onChange={(ids) => set({ tagsAdd: ids, tagsRemove: form.tagsRemove.filter(id => !ids.includes(id)) })} compact />
        {more && tags.length > 0 && (
          <TagPicker label={t('bulkEdit.tagsRemove')} tags={tags} value={form.tagsRemove}
            onChange={(ids) => set({ tagsRemove: ids, tagsAdd: form.tagsAdd.filter(id => !ids.includes(id)) })} compact />
        )}
      </div>
      <form onSubmit={submit}>
        <div className="copy-fields">
          {pick('condition', t('card.condition'), CONDITIONS.map(c => [c, conditionLabel(t, c)]))}
          {options.printings.length > 1 && pick('printing', t('panel.finish'), options.printings.map(p => [p.value, printingLabel(t, p.value, oneGame || p.game)]))}
          {pick('language', t('card.language'), options.languages.map(l => [l, langLabel(l)]))}
          {money('paid', 'paidMode', t('panel.paid'), [
            ['each', t('bulkEdit.each')], ['weighted', t('bulkEdit.byWorth')], ['equal', t('bulkEdit.evenly')], ['none', t('lists.noPrice')],
          ], 'none')}
        </div>
        <div className="add-field">
          <span id="bulk-notes">{t('panel.note')}</span>
          <span className="bulk-two">
            <textarea className="input-control" rows={1} maxLength={4000} aria-labelledby="bulk-notes" value={form.notes} onChange={put('notes')} placeholder={t(form.notesMode === 'replace' ? 'bulkEdit.noNote' : 'bulkEdit.leave')} />
            <select className="select-control" aria-label={t('bulkEdit.how', { field: t('panel.note') })} value={form.notesMode} onChange={put('notesMode')}>
              <option value="append">{t('bulkEdit.notesAppend')}</option>
              <option value="replace">{t('bulkEdit.notesReplace')}</option>
            </select>
          </span>
        </div>
        <div className="bulk-ticks">
          {tick('is_trade', t('cards.trade'))}
          {tick('favorite', t('panel.favorite'))}
        </div>

        <button type="button" className="finder-link bulk-more" aria-expanded={more} onClick={() => setMore(!more)}>{t(more ? 'bulkEdit.less' : 'bulkEdit.more')} <ChevronDown size={16} aria-hidden="true" /></button>
        {more && (
          <>
            <div className="copy-fields">
              <label className="add-field">
                <span>{t('card.grader')}</span>
                <select className="select-control" value={form.grader} onChange={put('grader')}>
                  <option value="">{t('bulkEdit.leave')}</option>
                  <option value="Raw">{t('card.graderRaw')}</option>
                  {GRADERS.filter(g => g !== 'Raw').map(g => <option key={g} value={g}>{g}</option>)}
                </select>
              </label>
              {form.grader && form.grader !== 'Raw' && (
                <label className="add-field">
                  <span>{t('card.grade')}</span>
                  <select className="select-control" value={form.grade} onChange={put('grade')}>
                    <option value="">{t('card.gradeNone')}</option>
                    {GRADES.map(g => <option key={g} value={g}>{g}</option>)}
                  </select>
                </label>
              )}
              {money('value', 'valueMode', t('dash.value'), [['set', t('bulkEdit.each')], ['market', t('panel.market')]], 'market')}
              <label className="add-field">
                <span>{t('panel.added')}</span>
                <input type="datetime-local" className="input-control" value={form.addedAt} max={localInputValue(new Date())} onChange={put('addedAt')} />
              </label>
            </div>
            <div className="bulk-ticks" role="group" aria-label={t('copyFlag.group')}>
              {COPY_FLAGS.map(flag => <span key={flag} title={flag === 'proxy' ? t('copyFlag.proxyHint') : undefined}>{tick(flag, t(`copyFlag.${flag}`))}</span>)}
            </div>
            {single && (picking ? (
              <PrintingPicker card={single} showToast={showToast} onCancel={() => setPicking(false)} onPick={(p) => { set({ version: p }); setPicking(false); }} />
            ) : (
              <div className="bulk-version">
                {form.version && <span>{t('bulkEdit.versionPicked', { set: form.version.set_name, number: form.version.number })}</span>}
                <button type="button" className="finder-link" onClick={() => (form.version ? set({ version: null }) : setPicking(true))}>{t(form.version ? 'bulkEdit.leave' : 'scan.changePrinting')}</button>
              </div>
            ))}
          </>
        )}

        <div className="copy-form-foot">
          <p role="status">
            {names.length ? t('bulkEdit.changes', { fields: joinNames(names) }) : t('bulkEdit.nothingYet')}
            {changes && preview.changing < rows.length && ` · ${t('bulkEdit.preview', { count: preview.changing, total: rows.length })}`}
            {skipped && <b> · {skipped}</b>}
          </p>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={!changes || !!problem || busy}>{t('bulkEdit.apply', { count: rows.length })}</button>
        </div>
      </form>
    </Modal>
  );
}
