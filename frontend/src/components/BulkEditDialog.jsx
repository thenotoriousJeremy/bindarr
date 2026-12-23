import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import Modal from './Modal';
import TagPicker from './TagPicker';
import PrintingPicker from './PrintingPicker';
import { useT } from '../utils/i18n';
import { CONDITIONS, GRADERS, GRADES, conditionLabel, printingLabel } from '../utils/cardOptions';
import { apiErrorText } from '../utils/apiError';
import { takesGame } from '../utils/games';
import { undoToast, historyUndo } from '../utils/undo';
import { localInputValue } from '../utils/addedAt';
import { EMPTY_FORM, changesFromForm, formProblem, previewEdit, selectionOptions, singleCardOf } from '../utils/bulkEdit';

const labelStyle = { fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em' };
const small = { fontSize: '0.8rem', padding: '0.35rem 0.5rem' };

function Row({ label, children, htmlFor }) {
  return (
    <div className="form-group" style={{ marginBottom: 0, display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
      <label htmlFor={htmlFor} style={labelStyle}>{label}</label>
      {children}
    </div>
  );
}

// Leave / yes / no, for a flag that is on some copies and off others.
function TriState({ id, value, onChange, t }) {
  return (
    <select id={id} className="select-control" value={value} onChange={(e) => onChange(e.target.value)} style={small}>
      <option value="leave">{t('bulkEdit.leave')}</option>
      <option value="yes">{t('bulkEdit.yes')}</option>
      <option value="no">{t('bulkEdit.no')}</option>
    </select>
  );
}

// Edit N copies: every field the single edit has, applied to the chosen copies at
// once (POST /api/collection/edit), each field "leave as is" until changed. Says
// before applying how many copies will change and which will be skipped (a
// finish their game does not have), and after applying offers Undo.
//
// `rows` are the chosen copies as the grid holds them; `locations` the user's
// containers; `tags`/`onCreateTag` from useTags.
export default function BulkEditDialog({ rows, locations = [], tags = [], onCreateTag, onClose, onApplied, showToast }) {
  const { t } = useT();
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const set = (patch) => setForm(f => ({ ...f, ...patch }));

  const options = useMemo(() => selectionOptions(rows), [rows]);
  const single = useMemo(() => singleCardOf(rows), [rows]);
  const changes = useMemo(() => changesFromForm(form), [form]);
  const problem = formProblem(form);
  const preview = useMemo(() => previewEdit(rows, changes, { version: form.version }), [rows, changes, form.version]);
  const skippedTotal = Object.values(preview.skipped).reduce((n, v) => n + v, 0);
  const oneGame = options.games.length === 1 ? options.games[0] : null;

  const apply = async () => {
    if (!changes || problem) return;
    setBusy(true);
    try {
      const res = await fetch('/api/collection/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: rows.map(r => r.entry_id), changes }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(apiErrorText(t, data, 'bulkEdit.errApply'));
        return;
      }
      const skipped = Object.entries(data.skipped || {}).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n })).join(' ');
      const placed = data.container_full ? ` ${t('bulkEdit.containerFull', { count: data.unplaced || 0 })}` : '';
      showToast(`${t('bulkEdit.done', { count: data.affected || 0 })}${skipped ? ` ${skipped}` : ''}${placed}`,
        undoToast(historyUndo(data), { showToast, t, onDone: () => onApplied && onApplied({ undone: true }) }));
      onApplied && onApplied(data);
      onClose();
    } catch (err) {
      console.error(err);
      showToast(t('bulkEdit.errApply'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} label={t('bulkEdit.title', { count: rows.length })} dirty={!!changes}
      className="glass-panel" style={{ width: '640px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem', background: 'var(--bg-secondary)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
        <h3 style={{ margin: 0 }}>{t('bulkEdit.title', { count: rows.length })}</h3>
        <button className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')} style={{ width: '28px', height: '28px', padding: 0 }}><X size={15} /></button>
      </div>
      <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('bulkEdit.hint')}</p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem' }}>
        <Row label={t('card.condition')} htmlFor="be-condition">
          <select id="be-condition" className="select-control" value={form.condition} onChange={(e) => set({ condition: e.target.value })} style={small}>
            <option value="">{t('bulkEdit.leave')}</option>
            {CONDITIONS.map(c => <option key={c} value={c}>{conditionLabel(t, c)}</option>)}
          </select>
        </Row>
        <Row label={t('card.printing')} htmlFor="be-printing">
          <select id="be-printing" className="select-control" value={form.printing} onChange={(e) => set({ printing: e.target.value })} style={small}>
            <option value="">{t('bulkEdit.leave')}</option>
            {options.printings.map(p => <option key={p.value} value={p.value}>{printingLabel(t, p.value, oneGame || p.game)}</option>)}
          </select>
        </Row>
        <Row label={t('card.language')} htmlFor="be-language">
          <select id="be-language" className="select-control" value={form.language} onChange={(e) => set({ language: e.target.value })} style={small}>
            <option value="">{t('bulkEdit.leave')}</option>
            {options.languages.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </Row>
        <Row label={t('inspector.storageContainer')} htmlFor="be-location">
          <select id="be-location" className="select-control" value={form.location} onChange={(e) => set({ location: e.target.value })} style={small}>
            <option value="leave">{t('bulkEdit.leave')}</option>
            <option value="unsorted">{t('bulk.unassignedPile')}</option>
            {locations.filter(l => takesGame(l, oneGame)).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Row>
        <Row label={t('card.purchasePrice')} htmlFor="be-paid">
          <div style={{ display: 'flex', gap: '0.35rem' }}>
            <select className="select-control" aria-label={t('card.purchasePrice')} value={form.paidMode} onChange={(e) => set({ paidMode: e.target.value })} style={{ ...small, flex: 1 }}>
              <option value="leave">{t('bulkEdit.leave')}</option>
              <option value="set">{t('bulkEdit.setTo')}</option>
              <option value="clear">{t('bulkEdit.clear')}</option>
            </select>
            {form.paidMode === 'set' && (
              <input id="be-paid" type="number" min="0" step="0.01" className="input-control" value={form.paid}
                aria-invalid={problem === 'paid'} onChange={(e) => set({ paid: e.target.value })} style={{ ...small, width: '90px' }} placeholder="0.00" />
            )}
          </div>
        </Row>
        <Row label={t('inspector.copyValue')} htmlFor="be-value">
          <div style={{ display: 'flex', gap: '0.35rem' }}>
            <select className="select-control" aria-label={t('inspector.copyValue')} value={form.valueMode} onChange={(e) => set({ valueMode: e.target.value })} style={{ ...small, flex: 1 }}>
              <option value="leave">{t('bulkEdit.leave')}</option>
              <option value="set">{t('bulkEdit.setTo')}</option>
              <option value="clear">{t('bulkEdit.backToMarket')}</option>
            </select>
            {form.valueMode === 'set' && (
              <input id="be-value" type="number" min="0" step="0.01" className="input-control" value={form.value}
                aria-invalid={problem === 'value'} onChange={(e) => set({ value: e.target.value })} style={{ ...small, width: '90px' }} placeholder="0.00" />
            )}
          </div>
        </Row>
        <Row label={t('inspector.listedInTrade')} htmlFor="be-trade">
          <TriState id="be-trade" value={form.trade} onChange={(v) => set({ trade: v })} t={t} />
        </Row>
        <Row label={t('inspector.favorite')} htmlFor="be-favorite">
          <TriState id="be-favorite" value={form.favorite} onChange={(v) => set({ favorite: v })} t={t} />
        </Row>
        {['signed', 'altered', 'misprint', 'proxy'].map(flag => (
          <Row key={flag} label={t(`copyFlag.${flag}`)} htmlFor={`be-${flag}`}>
            <TriState id={`be-${flag}`} value={form[flag]} onChange={(v) => set({ [flag]: v })} t={t} />
          </Row>
        ))}
        <Row label={t('inspector.dateAdded')} htmlFor="be-added">
          <input id="be-added" type="datetime-local" className="input-control" value={form.addedAt}
            max={localInputValue(new Date())} onChange={(e) => set({ addedAt: e.target.value })} style={small} />
        </Row>
        <Row label={t('card.grader')} htmlFor="be-grading">
          <div style={{ display: 'flex', gap: '0.35rem' }}>
            <select id="be-grading" className="select-control" value={form.grading} onChange={(e) => set({ grading: e.target.value })} style={{ ...small, flex: 1 }}>
              <option value="leave">{t('bulkEdit.leave')}</option>
              <option value="raw">{t('card.graderRaw')}</option>
              <option value="set">{t('bulkEdit.setTo')}</option>
            </select>
            {form.grading === 'set' && (
              <>
                <select className="select-control" aria-label={t('card.grader')} value={form.grader} onChange={(e) => set({ grader: e.target.value })} style={small}>
                  {GRADERS.filter(g => g !== 'Raw').map(g => <option key={g} value={g}>{g}</option>)}
                </select>
                <select className="select-control" aria-label={t('card.grade')} value={form.grade} onChange={(e) => set({ grade: e.target.value })} style={small}>
                  <option value="">{t('card.gradeNone')}</option>
                  {GRADES.map(g => <option key={g} value={g}>{g}</option>)}
                </select>
              </>
            )}
          </div>
        </Row>
      </div>

      <Row label={t('nav.notes')} htmlFor="be-notes">
        <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'flex-start' }}>
          <select className="select-control" aria-label={t('nav.notes')} value={form.notesMode} onChange={(e) => set({ notesMode: e.target.value })} style={{ ...small, width: '150px' }}>
            <option value="leave">{t('bulkEdit.leave')}</option>
            <option value="append">{t('bulkEdit.notesAppend')}</option>
            <option value="replace">{t('bulkEdit.notesReplace')}</option>
          </select>
          {form.notesMode !== 'leave' && (
            <textarea id="be-notes" className="input-control" rows={2} value={form.notes} maxLength={4000}
              onChange={(e) => set({ notes: e.target.value })} style={{ ...small, flex: 1, resize: 'vertical', fontFamily: 'inherit' }} />
          )}
        </div>
      </Row>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem' }}>
        <TagPicker label={t('bulkEdit.tagsAdd')} tags={tags} value={form.tagsAdd} onCreate={onCreateTag} showToast={showToast}
          onChange={(ids) => set({ tagsAdd: ids, tagsRemove: form.tagsRemove.filter(id => !ids.includes(id)) })} compact />
        <TagPicker label={t('bulkEdit.tagsRemove')} tags={tags} value={form.tagsRemove}
          onChange={(ids) => set({ tagsRemove: ids, tagsAdd: form.tagsAdd.filter(id => !ids.includes(id)) })} compact />
      </div>

      {single && (
        <Row label={t('bulkEdit.version')}>
          {form.version ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem' }}>
              <span>{t('bulkEdit.versionPicked', { set: form.version.set_name, number: form.version.number })}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => set({ version: null })}>{t('bulkEdit.leave')}</button>
            </div>
          ) : picking ? (
            <PrintingPicker card={single} showToast={showToast} onCancel={() => setPicking(false)}
              onPick={(p) => { set({ version: p }); setPicking(false); }} />
          ) : (
            <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setPicking(true)}>
              {t('scan.changePrinting')}
            </button>
          )}
        </Row>
      )}

      <div role="status" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-glass)', paddingTop: '0.75rem' }}>
        {!changes
          ? t('bulkEdit.nothingYet')
          : t('bulkEdit.preview', { count: preview.changing, total: rows.length })}
        {skippedTotal > 0 && (
          <div style={{ color: 'var(--accent-yellow)', marginTop: '0.25rem' }}>
            {Object.entries(preview.skipped).map(([reason, n]) => t(`bulkEdit.skipped.${reason}`, { count: n })).join(' ')}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" disabled={!changes || !!problem || busy} onClick={apply}>
          {busy ? t('common.loading') : t('bulkEdit.apply', { count: rows.length })}
        </button>
      </div>
    </Modal>
  );
}
