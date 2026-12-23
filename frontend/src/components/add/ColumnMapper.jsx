import { useState } from 'react';
import { MAPPING_FIELDS, cleanMapping, mappingComplete } from '../../utils/collectionImport';
import { gameOptions } from '../../utils/games';
import { useT } from '../../utils/i18n';

// Which column is which, for a file whose header row no app is known by, or that the person
// wants read their own way. The card's name, or its set and number, are needed. `columns` is
// what is known so far, `samples` the file's first rows and `game` that of rows naming none.
export default function ColumnMapper({ headers = [], samples = [], columns, game, problem, onRead, onCancel }) {
  const { t } = useT();
  const [draft, setDraft] = useState(columns || {});
  const [rowsGame, setRowsGame] = useState(game);
  const mapping = cleanMapping(draft);
  const ready = mappingComplete(mapping);
  const example = (header) => samples.map(row => String(row?.[header] ?? '').trim()).find(Boolean);
  const submit = (e) => { e.preventDefault(); onRead(mapping, rowsGame); };

  return (
    <form className="glass-panel add-panel import-columns" onSubmit={submit}>
      <h3>{t('importer.mapTitle')}</h3>
      <p className="add-hint">{t('importer.mapHint')}</p>
      {problem && <p className="import-problem" role="alert">{problem}</p>}
      <div className="import-fields">
        {MAPPING_FIELDS.map(field => {
          const value = draft[field] && example(draft[field]);
          return (
            <label key={field} className="add-field">
              <span>{t(`importer.field.${field}`)}</span>
              <select className="select-control" value={draft[field] || ''} onChange={(e) => setDraft({ ...draft, [field]: e.target.value })}>
                <option value="">{t('importer.notInFile')}</option>
                {headers.map(header => <option key={header} value={header}>{header}</option>)}
              </select>
              {value && <small>{t('importer.example', { value })}</small>}
            </label>
          );
        })}
        {!mapping.game && (
          <label className="add-field">
            <span>{t('importer.gameForRows')}</span>
            <select className="select-control" value={rowsGame} onChange={(e) => setRowsGame(e.target.value)}>
              {gameOptions().map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="import-foot">
        <p>{!ready && t('importer.mapNeeded')}</p>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="btn btn-primary" disabled={!ready}>{t('importer.readThisWay')}</button>
      </div>
    </form>
  );
}
