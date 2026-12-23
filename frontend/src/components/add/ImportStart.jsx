import { useEffect, useId, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { formatOfText, importFormatFor, readFileText } from '../../utils/collectionImport';
import { usePhone } from '../../utils/useMediaQuery';
import { useT } from '../../utils/i18n';

// Some phones know a CSV by what it holds and not by its name.
const TAKES = '.csv,.txt,.json,text/csv,text/plain,text/comma-separated-values,application/vnd.ms-excel,application/json';
// How a line can look, where the game's own apps write one.
const EXAMPLES = {
  mtg: '4 Lightning Bolt\n4 Boltwave (FDN) 79\n2 Doubling Season (FDN) 216 *F*\n1 Omniscience',
  pokemon: '4 Charmander OBF 26\n1 Charizard ex (OBF) 125\n2 Rare Candy\n1 Iono',
};

// Where a list comes from: a file, dropped anywhere here or chosen, or text pasted in.
// `onTake` gets it as { name, format, data }. The text is the page's, so that it is still
// there to correct after a look at what was found.
export default function ImportStart({ active, game, text, onText, onTake }) {
  const { t } = useT();
  const phone = usePhone();
  const pasteId = useId();
  const input = useRef(null);
  const field = useRef(null);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState('');
  // A phone's keyboard would hide the other way in.
  useEffect(() => { if (active && !phone) field.current.focus({ preventScroll: true }); }, [active, phone]);

  const takeFile = async (file) => {
    if (!file) return;
    setProblem('');
    try {
      const data = await readFileText(file);
      onTake({ name: file.name, format: importFormatFor(file.name, data), data });
    } catch (err) {
      setProblem(t(err.notText ? 'importer.errNotText' : 'settings.errReadFile'));
    }
  };
  const choose = (e) => { const [file] = e.target.files; e.target.value = ''; takeFile(file); };
  const drag = (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } };
  const leave = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); };
  const drop = (e) => { if (over) { e.preventDefault(); setOver(false); takeFile(e.dataTransfer.files[0]); } };
  const paste = (e) => { const [file] = e.clipboardData.files; if (file) { e.preventDefault(); takeFile(file); } };
  const read = (e) => { e.preventDefault(); onTake({ name: t('importer.pasted'), format: formatOfText(text), data: text }); };

  return (
    <>
      <div className="add-columns import-start" onDragOver={drag} onDragLeave={leave} onDrop={drop}>
        <section className="glass-panel add-panel" aria-label={t('importer.chooseFile')}>
          <div className={`import-drop${over ? ' is-over' : ''}`}>
            <FileUp size={40} aria-hidden="true" />
            <h3>{t('importer.drop')}</h3>
            <p>{t('importer.kinds')}</p>
            <button type="button" className="btn btn-secondary" onClick={() => input.current.click()}>{t('importer.chooseFile')}</button>
            <input ref={input} type="file" accept={TAKES} onChange={choose} hidden />
          </div>
          {problem && <p className="import-problem" role="alert">{problem}</p>}
        </section>
        <form className="glass-panel add-panel import-paste" onSubmit={read}>
          <h3 id={pasteId}>{t('importer.paste')}</h3>
          <textarea
            ref={field} className="input-control" value={text} onChange={(e) => onText(e.target.value)} onPaste={paste} spellCheck={false}
            aria-labelledby={pasteId} placeholder={[t('importer.onePerLine'), EXAMPLES[game]].filter(Boolean).join('\n\n')}
          />
          <button type="submit" className="btn btn-primary" disabled={!text.trim()}>{t('importer.readList')}</button>
        </form>
      </div>
      <p className="add-hint">{t('importer.knownApps')}</p>
    </>
  );
}
