import SetTree from '../SetTree';
import { useT } from '../../utils/i18n';

// The sets a scan is matched with, by family: a set's tokens, art cards and promos come
// with it, and can be taken off again one by one. The exact printing was right for 91% of
// Magic cards when it had one set to choose from, for 81% with all of them.
export default function SetFilter({ game, settings }) {
  const { t } = useT();
  const {
    scanSetCodes, persistSets, setInput, setSetInput, selectedSetCount, scanSets,
    onlyBuiltSets, setOnlyBuiltSets, treeSets, setScanCode, toggleCode, toggleSetFamily,
  } = settings;
  return (
    <div className="scan-sets">
      <p>
        {scanSetCodes.length ? t('scan.setsFiltered', { count: selectedSetCount, codes: scanSetCodes.length }) : t('scan.setsAllHint')}
        {scanSetCodes.length > 0 && <> <button type="button" className="finder-link" onClick={() => { persistSets([]); setSetInput(''); }}>{t('bulk.clear')}</button></>}
      </p>
      <input type="search" className="input-control" value={setInput} onChange={(e) => setSetInput(e.target.value)} aria-label={t('scan.filterBySet')} placeholder={t(game === 'mtg' ? 'scan.setSearchMtg' : 'scan.setSearchPokemon')} />
      {/* A set the catalog holds nothing of would be no filter at all: the scan then looks at
          every card. */}
      {scanSets?.local && (
        <label>
          <input type="checkbox" checked={onlyBuiltSets} onChange={(e) => setOnlyBuiltSets(e.target.checked)} />
          {t('scan.onlyBuiltSets')}
        </label>
      )}
      {scanSets?.published && <p>{t('scan.publishedCatalogNote')}</p>}
      <SetTree
        sets={treeSets} codeOf={setScanCode} selected={scanSetCodes} onToggleCode={toggleCode} onToggleFamily={toggleSetFamily}
        counts={scanSets?.sets} showCounts={!!scanSets?.local} query={setInput} onlyWithCounts={onlyBuiltSets && !!scanSets?.local}
      />
    </div>
  );
}
