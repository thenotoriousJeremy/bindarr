import { Fragment, useEffect, useState } from 'react';
import { AlertTriangle, Download, SlidersHorizontal, Upload, X } from 'lucide-react';
import Modal from './Modal';
import { useT } from '../utils/i18n';
import { sendJson } from '../utils/request';
import { saveFile } from '../utils/saveFile';
import { gameLabel, gameOptions } from '../utils/games';
import { currentGame, lastGame } from '../utils/currentGame';
import { conditionLabel, printingLabel } from '../utils/cardOptions';
import {
  IMPORT_APPS, MAPPING_FIELDS, appName, cleanMapping, mappingComplete, unmatchedCsv, rowsLeftOut,
  importBody, importChoices, copiesToImport, importErrorText,
} from '../utils/collectionImport';

// What a card-list file would add, shown before anything is added (Settings and
// Add Cards both open it with the file they read). POST /api/import with `preview`
// reads and looks up every row and writes nothing; the person can pick the card
// for a row that fits several, tell it which app wrote the file or which column is
// which, and download the rows that will not go in. Import then sends the same
// file back with the cards the preview found, and the toast that reports it can
// undo it (the import is one history batch).

const muted = { fontSize: '0.75rem', color: 'var(--text-muted)' };
const sectionTitle = { margin: 0, fontSize: '0.9rem', color: 'var(--text-strong)' };
const line = { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '0.35rem', fontSize: '0.8rem', padding: '0.25rem 0', borderBottom: '1px solid var(--border-glass)' };
const cell = { padding: '0.35rem 0.5rem', borderBottom: '1px solid var(--border-glass)', textAlign: 'left', verticalAlign: 'top' };
// Rows shown one by one; the counts above them cover the whole file.
const MATCHED_SHOWN = 100;
const UNMATCHED_SHOWN = 200;

const where = (set, number) => [set, number && `#${number}`].filter(Boolean).join(' ');

// Which column is which, for a file whose header row no app is known by (or that
// the person wants read their own way). The set and the number are needed.
export function ColumnMapper({ headers = [], samples = [], draft, onDraft, game, onGame, onSubmit, onCancel, disabled = false }) {
  const { t } = useT();
  const example = (header) => {
    const value = (samples || []).map(row => row && row[header]).find(v => v != null && String(v).trim() !== '');
    return value == null ? '' : String(value);
  };
  const ready = mappingComplete(cleanMapping(draft));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div>
        <h4 style={sectionTitle}>{t('importer.mapTitle')}</h4>
        <p style={{ ...muted, margin: '0.25rem 0 0' }}>{t('importer.mapHint')}</p>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.6fr)', gap: '0.5rem 0.75rem', alignItems: 'start' }}>
        {MAPPING_FIELDS.map(field => (
          <Fragment key={field}>
            <label htmlFor={`import-map-${field}`} style={{ fontSize: '0.85rem', fontWeight: 600, paddingTop: '0.45rem' }}>
              {t(`importer.field.${field}`)}
            </label>
            <div style={{ minWidth: 0 }}>
              <select id={`import-map-${field}`} className="select-control" style={{ width: '100%' }} disabled={disabled}
                value={(draft && draft[field]) || ''} onChange={(e) => onDraft({ ...draft, [field]: e.target.value })}>
                <option value="">{t('importer.notInFile')}</option>
                {headers.map(header => <option key={header} value={header}>{header}</option>)}
              </select>
              {draft && draft[field] && example(draft[field]) && (
                <div style={{ ...muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t('importer.example', { value: example(draft[field]) })}
                </div>
              )}
            </div>
          </Fragment>
        ))}
        {!(draft && draft.game) && (
          <>
            <label htmlFor="import-map-default-game" style={{ fontSize: '0.85rem', fontWeight: 600, paddingTop: '0.45rem' }}>{t('importer.gameForRows')}</label>
            <select id="import-map-default-game" className="select-control" value={game} onChange={(e) => onGame(e.target.value)} disabled={disabled}>
              {gameOptions().map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </>
        )}
      </div>
      {!ready && <div style={{ ...muted, color: 'var(--accent-yellow)' }}>{t('importer.mapNeeded')}</div>}
      <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={disabled}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-primary" onClick={onSubmit} disabled={disabled || !ready}>{t('importer.previewButton')}</button>
      </div>
    </div>
  );
}

// The preview: what the file is read as, every count, and the rows that need the
// person (a card to pick), will be left out (with why), or will be added.
export function ImportSummary({ preview, picks = {}, onPick, readAs = {}, onReadAs, onListGame, onEditColumns, onDownloadLeftOut, disabled = false }) {
  const { t } = useT();
  const s = preview.summary || {};
  const gamesIn = Object.keys(s.games || {});
  const oneGame = gamesIn.length === 1 ? gamesIn[0] : undefined;
  const finishes = Object.entries(s.finishes || {}).map(([printing, n]) => `${printingLabel(t, printing, oneGame)} ${n}`).join(' · ');
  const flags = s.flags || {};
  const extras = [
    ...['signed', 'altered', 'misprint', 'proxy'].filter(f => flags[f]).map(f => `${t(`copyFlag.${f}`)} ${flags[f]}`),
    flags.for_trade ? t('importer.forTrade', { count: flags.for_trade }) : null,
    flags.favorite ? t('importer.favorites', { count: flags.favorite }) : null,
    s.graded ? t('importer.graded', { count: s.graded }) : null,
  ].filter(Boolean);
  const tags = s.tags || [];
  const newTags = tags.filter(tag => tag.new).map(tag => tag.name);
  const oldTags = tags.filter(tag => !tag.new).map(tag => tag.name);
  const notes = [
    s.unmatched_rows ? t('importer.unmatched', { count: s.unmatched_rows }) : null,
    s.ambiguous_rows ? t('importer.ambiguous', { count: s.ambiguous_rows }) : null,
    s.cert_conflicts ? t('importer.certConflicts', { count: s.cert_conflicts }) : null,
    s.skipped_zero ? t('importer.skippedZero', { count: s.skipped_zero }) : null,
    s.clamped ? t('importer.clamped', { count: s.clamped }) : null,
    s.undated ? t('importer.undated', { count: s.undated }) : null,
    s.finish_adjusted ? t('importer.finishAdjusted', { count: s.finish_adjusted }) : null,
    s.by_name ? t('importer.byName', { count: s.by_name }) : null,
  ].filter(Boolean);
  const ambiguous = preview.ambiguous || [];
  const unmatched = preview.unmatched || [];
  const conflicts = preview.cert_conflicts || [];
  const matched = preview.matched || [];
  const leftOut = unmatched.length + ambiguous.filter(group => !picks[group.key]).reduce((n, group) => n + group.rows.length, 0);
  const rowRef = (rows) => t('importer.rowRef', { rows: rows.join(', '), count: rows.length });
  const details = (m) => [
    m.grader ? `${m.grader} ${m.grade ?? ''}`.trim() : null,
    m.trade > 0 ? t('importer.forTrade', { count: m.trade }) : null,
    ...(m.flags || []).map(f => t(`copyFlag.${f}`)),
    m.favorite ? t('importer.favorite') : null,
    (m.tags || []).length ? m.tags.join(', ') : null,
  ].filter(Boolean).join(' · ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {preview.kind === 'csv' && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
          <label htmlFor="import-read-as" style={{ fontSize: '0.8rem', fontWeight: 600 }}>{t('importer.readAs')}</label>
          <select id="import-read-as" className="select-control" style={{ flex: '1 1 12rem', maxWidth: '22rem' }} disabled={disabled}
            value={readAs.mapping ? 'mapped' : (readAs.preset || '')}
            onChange={(e) => { if (e.target.value !== 'mapped') onReadAs(e.target.value); }}>
            {readAs.mapping && <option value="mapped">{t('importer.readAsMapped')}</option>}
            <option value="">{preview.detected ? t('importer.detected', { app: appName(preview.detected) }) : t('importer.byColumnNames')}</option>
            {IMPORT_APPS.map(app => <option key={app.id} value={app.id}>{app.name}</option>)}
            {preview.detected && <option value="generic">{t('importer.byColumnNames')}</option>}
          </select>
          <button type="button" className="btn btn-secondary" onClick={onEditColumns} disabled={disabled}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem' }}>
            <SlidersHorizontal size={14} />
            <span>{t('importer.chooseColumns')}</span>
          </button>
        </div>
      )}

      {/* A list of lines names no game. It is of the app's, and that is asked only where it
          may not be: in All games, and when there are lines it does not explain. */}
      {preview.kind === 'text' && onListGame && (!currentGame() || !!s.unmatched_rows || !!readAs.asked) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
          <label htmlFor="import-list-game" style={{ fontSize: '0.8rem', fontWeight: 600 }}>{t('importer.listGame')}</label>
          <select id="import-list-game" className="select-control" style={{ flex: '1 1 12rem', maxWidth: '22rem' }} disabled={disabled}
            value={readAs.game || preview.game || 'mtg'} onChange={(e) => onListGame(e.target.value)}>
            {gameOptions().map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
          </select>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', fontSize: '0.85rem' }}>
        <div style={{ fontWeight: 700, color: 'var(--text-strong)', fontSize: '1rem' }}>
          {t('importer.willAdd', { count: s.copies || 0 })}{s.cards ? ` ${t('importer.ofCards', { count: s.cards })}` : ''}
        </div>
        {s.wishlist > 0 && <div>{t('importer.toWishlist', { count: s.wishlist })}</div>}
        {gamesIn.length > 1 && <div>{gamesIn.map(g => `${gameLabel(g)} ${s.games[g]}`).join(' · ')}</div>}
        {finishes && <div>{t('importer.finishes', { list: finishes })}</div>}
        {extras.length > 0 && <div>{extras.join(' · ')}</div>}
        {newTags.length > 0 && <div>{t('importer.tagsNew', { names: newTags.join(', '), count: newTags.length })}</div>}
        {oldTags.length > 0 && <div>{t('importer.tagsExisting', { names: oldTags.join(', '), count: oldTags.length })}</div>}
      </div>

      {notes.length > 0 && (
        <div role="note" style={{ display: 'flex', gap: '0.5rem', fontSize: '0.8rem', color: 'var(--accent-yellow)' }}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '0.1rem' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>{notes.map(note => <span key={note}>{note}</span>)}</div>
        </div>
      )}

      {ambiguous.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <h4 style={sectionTitle}>{t('importer.ambiguousTitle')}</h4>
          <p style={{ ...muted, margin: 0 }}>{t('importer.ambiguousHint')}</p>
          {ambiguous.map(group => (
            <div key={group.key} style={{ ...line, alignItems: 'center' }}>
              <span style={{ flex: '1 1 14rem', minWidth: 0 }}>
                <span style={{ fontWeight: 600 }}>{group.name || t('importer.unnamed')}</span>{' '}
                <span style={muted}>{rowRef(group.rows)} · {where(group.set || group.set_name, group.number)} · ×{group.quantity}</span>
              </span>
              <select className="select-control" style={{ flex: '1 1 16rem', minWidth: 0 }} disabled={disabled}
                aria-label={t('importer.pickFor', { name: group.name || t('importer.unnamed') })}
                value={picks[group.key] || ''} onChange={(e) => onPick(group.key, e.target.value)}>
                <option value="">{t('importer.skipRow')}</option>
                {group.candidates.map(c => (
                  <option key={c.card_id} value={c.card_id}>{[c.name, c.set_name || c.set_id, c.number && `#${c.number}`, c.rarity].filter(Boolean).join(' · ')}</option>
                ))}
              </select>
            </div>
          ))}
        </section>
      )}

      {conflicts.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <h4 style={sectionTitle}>{t('importer.certTitle')}</h4>
          {conflicts.map(c => (
            <div key={`${c.row}-${c.grader}-${c.cert}`} style={line}>
              {c.held_by != null
                ? t('importer.certHeld', { row: String(c.row), grader: c.grader, cert: String(c.cert), name: c.held_by || c.name })
                : t('importer.certEarlier', { row: String(c.row), grader: c.grader, cert: String(c.cert), earlier: String(c.earlier_row) })}
            </div>
          ))}
        </section>
      )}

      {unmatched.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <h4 style={sectionTitle}>{t('importer.unmatchedTitle')}</h4>
          <div style={{ maxHeight: '22vh', overflowY: 'auto' }}>
            {unmatched.slice(0, UNMATCHED_SHOWN).map(r => (
              <div key={`${r.row}-${r.name}`} style={line}>
                {/* A decklist's rows are its lines; a spreadsheet's are its rows. */}
                <span style={muted}>{t(preview.kind === 'text' ? 'importer.lineLabel' : 'importer.rowLabel', { row: String(r.row) })}</span>
                <span style={{ fontWeight: 600 }}>{r.name || t('importer.unnamed')}</span>
                {where(r.set, r.number) && <code style={{ fontSize: '0.72rem' }}>{where(r.set, r.number)}</code>}
                <span style={muted}>×{r.quantity} · {t(`importer.reason.${r.reason}`)}</span>
              </div>
            ))}
            {unmatched.length > UNMATCHED_SHOWN && <div style={muted}>{t('importer.moreRows', { count: unmatched.length - UNMATCHED_SHOWN })}</div>}
          </div>
        </section>
      )}

      {leftOut > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem' }}>
          <span>{t('importer.leftOut', { count: leftOut })}</span>
          <button type="button" className="btn btn-secondary" onClick={onDownloadLeftOut}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem' }}>
            <Download size={14} />
            <span>{t('importer.downloadLeftOut')}</span>
          </button>
        </div>
      )}

      {matched.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          <h4 style={sectionTitle}>{t('importer.matchedTitle')}</h4>
          <div style={{ overflow: 'auto', maxHeight: '35vh' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
              <thead>
                <tr>
                  <th style={cell}>{t('importer.col.qty')}</th>
                  <th style={cell}>{t('importer.col.card')}</th>
                  <th style={cell}>{t('importer.col.finish')}</th>
                  <th style={cell}>{t('importer.col.condition')}</th>
                  <th style={cell}>{t('importer.col.language')}</th>
                  <th style={cell}>{t('importer.col.details')}</th>
                </tr>
              </thead>
              <tbody>
                {matched.slice(0, MATCHED_SHOWN).map(m => (
                  <tr key={`${m.row}-${m.key}`}>
                    <td style={cell}>{m.quantity}</td>
                    <td style={cell}>
                      <div style={{ fontWeight: 600 }}>{m.name}</div>
                      <div style={muted}>{[m.set_name || m.set, m.number && `#${m.number}`].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td style={cell}>{m.wishlist ? t('importer.wishlistRow') : printingLabel(t, m.printing, m.game)}</td>
                    <td style={cell}>{m.wishlist ? '' : conditionLabel(t, m.condition)}</td>
                    <td style={cell}>{m.language}</td>
                    <td style={cell}>{details(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.matched_total > Math.min(matched.length, MATCHED_SHOWN) && (
            <div style={muted}>{t('importer.moreRows', { count: preview.matched_total - Math.min(matched.length, MATCHED_SHOWN) })}</div>
          )}
        </section>
      )}
    </div>
  );
}

// `file` is { name, format, data, game } (utils/collectionImport readFileText,
// importFormatFor); `game` is for cards the list names no game for. onImported runs
// after cards were written, and after an undo.
export default function ImportPreviewModal({ file, onClose, onImported, showToast }) {
  const { t } = useT();
  // How the file is read: as its header row says (preset ''), as one app's, or by
  // the person's columns (with the game of rows that name none).
  const [readAs, setReadAs] = useState({ preset: '', mapping: null, game: file.game || '' });
  const [stage, setStage] = useState('loading');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [picks, setPicks] = useState({});
  const [draft, setDraft] = useState({});
  const [draftGame, setDraftGame] = useState(() => file.game || lastGame());

  useEffect(() => {
    let cancelled = false;
    setStage('loading');
    setError(null);
    sendJson('/api/import', 'POST', importBody({ ...file, ...readAs }, { preview: true }))
      .then(({ data }) => {
        if (cancelled) return;
        setPreview(data);
        setPicks({});
        if (data && data.needs_mapping) {
          setDraft(data.columns || {});
          setStage('mapping');
        } else {
          setStage('preview');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(importErrorText(t, err));
        setStage(readAs.mapping ? 'mapping' : 'failed');
      });
    return () => { cancelled = true; };
  }, [file, readAs, t]);

  const readWith = (preset) => setReadAs({ preset, mapping: null, game: '' });
  const readListAs = (game) => setReadAs({ preset: '', mapping: null, game, asked: true });
  const editColumns = () => {
    setDraft(readAs.mapping || (preview && preview.columns) || {});
    setStage('mapping');
  };
  const submitColumns = () => {
    const mapping = cleanMapping(draft);
    if (mappingComplete(mapping)) setReadAs({ preset: '', mapping, game: mapping.game ? '' : draftGame });
  };
  const cancelColumns = () => {
    if (preview && !preview.needs_mapping) setStage('preview');
    else onClose();
  };

  const downloadLeftOut = async () => {
    const text = unmatchedCsv(rowsLeftOut(preview, picks), preview.kind === 'csv' ? preview.headers : null);
    const base = String(file.name || 'cards').replace(/\.[^.]+$/, '');
    try {
      await saveFile(new Blob([text], { type: 'text/csv' }), `${base}_not_imported.csv`);
    } catch (err) {
      console.error(err);
      showToast(t('settings.errExportGeneric'));
    }
  };

  const undoImport = async (batch) => {
    try {
      const { data } = await sendJson(`/api/collection/history/${encodeURIComponent(batch)}/undo`, 'POST');
      showToast(t('importer.undone', { count: (data && data.restored) || 0 }));
      if (onImported) onImported();
    } catch (err) {
      showToast(t('importer.undoFailed', { error: importErrorText(t, err) }));
    }
  };

  const runImport = async () => {
    setStage('importing');
    setError(null);
    try {
      const { data } = await sendJson('/api/import', 'POST', importBody({ ...file, ...readAs }, { choices: importChoices(preview, picks) }));
      const parts = [t('importer.done', { count: data.count || 0 })];
      if (data.wishlisted) parts.push(t('importer.doneWishlist', { count: data.wishlisted }));
      const left = (data.unresolved || []).length + (data.cert_conflicts || []).length;
      if (left) parts.push(t('importer.doneLeftOut', { count: left }));
      showToast(parts.join(' '), data.batch_id ? { onAction: () => undoImport(data.batch_id), actionLabel: t('importer.undo') } : undefined);
      if (onImported) onImported();
      onClose();
    } catch (err) {
      setError(importErrorText(t, err));
      setStage('preview');
    }
  };

  const copies = copiesToImport(preview, picks);
  const wanted = (preview && preview.summary && preview.summary.wishlist) || 0;
  const showSummary = preview && !preview.needs_mapping && (stage === 'preview' || stage === 'importing');
  const canImport = stage === 'preview' && showSummary && (copies > 0 || wanted > 0);

  return (
    <Modal onClose={onClose} label={t('importer.title')} dirty={stage === 'mapping'} closeOnBackdrop={stage !== 'importing'}
      className="glass-panel" style={{ width: '780px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
        <Upload size={18} style={{ color: 'var(--accent-yellow)', flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 style={{ margin: 0 }}>{t('importer.title')}</h3>
          <div style={{ ...muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</div>
        </div>
        <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')} disabled={stage === 'importing'}
          style={{ width: '28px', height: '28px', padding: 0 }}>
          <X size={15} />
        </button>
      </div>

      {error && <div role="alert" style={{ fontSize: '0.85rem', color: 'var(--accent-red)' }}>{error}</div>}

      {(stage === 'loading' || stage === 'importing') && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', ...muted, fontSize: '0.85rem' }}>
          <div className="spinner" style={{ width: '18px', height: '18px', margin: 0, borderWidth: '2px' }}></div>
          <span>{t(stage === 'importing' ? 'importer.importing' : 'importer.reading')}</span>
        </div>
      )}

      {stage === 'mapping' && preview && (
        <ColumnMapper headers={preview.headers || []} samples={preview.samples || []} draft={draft} onDraft={setDraft}
          game={draftGame} onGame={setDraftGame} onSubmit={submitColumns} onCancel={cancelColumns} />
      )}

      {showSummary && (
        <ImportSummary preview={preview} picks={picks} onPick={(key, cardId) => setPicks(prev => ({ ...prev, [key]: cardId }))}
          readAs={readAs} onReadAs={readWith} onListGame={readListAs} onEditColumns={editColumns} onDownloadLeftOut={downloadLeftOut} disabled={stage === 'importing'} />
      )}

      {stage !== 'mapping' && (
        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={stage === 'importing'}>
            {t(stage === 'failed' ? 'common.close' : 'common.cancel')}
          </button>
          {stage !== 'failed' && (
            <button type="button" className="btn btn-primary" onClick={runImport} disabled={!canImport}>
              {copies > 0 ? t('importer.confirm', { count: copies }) : t('importer.confirmWishlist')}
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
