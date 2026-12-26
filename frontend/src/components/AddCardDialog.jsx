import { useId, useRef, useState } from 'react';
import { X, Maximize2 } from 'lucide-react';
import Modal from './Modal';
import Price from './Price';
import CardImage from './CardImage';
import CardImageZoom from './CardImageZoom';
import CardEntryFields from './CardEntryFields';
import FinishQuantities from './FinishQuantities';
import AddToListSelect from './AddToListSelect';
import WishlistHeart from './WishlistHeart';
import { getCardDisplayName } from '../utils/langHelper';
import { displayName, translatedName, setCode, isEnglish } from '../utils/languages';
import { printingLabel } from '../utils/cardOptions';
import { usualFinish, initialFinishCounts, finishAdds, copiesIn, leadFinish, mergeAddResults, finishSummary } from '../utils/addFlow';
import { celebrate } from '../utils/celebrate';
import { resolveCardPrice } from '../utils/resolveCardPrice';
import { addedUndo, undoToast } from '../utils/undo';
import { apiErrorText } from '../utils/apiError';
import { sendJson } from '../utils/request';
import { gameInfo } from '../utils/games';
import { usePrinting } from '../utils/usePrinting';
import { loadStoredUser } from '../utils/storedUser';
import { useT } from '../utils/i18n';

// The form that puts a card in the collection: how many of each finish, condition,
// language, price paid, grading. Opened for one card by the search box, its results
// page and the scanner. `start` is what it starts on in place of Near Mint and the
// finish the rarity suggests: { condition, printing, language }, or how to tell that
// from the card. The copies go to `box` ({ id, name }) if there is one. onAdded and
// onUndone are told { card, copies, lines }, `lines` being { copy, ids, data } of each
// finish added. onWrong is "Not this one?", where another card can be picked.
export default function AddCardDialog({ card, start = {}, box = null, onWrong, onClose, onAdded, onUndone, showToast }) {
  const { t } = useT();
  const titleId = useId();
  const { game } = card;
  const startFor = (one) => (typeof start === 'function' ? start(one) : start);
  // One copy of one finish; the steppers add the others.
  const oneCopy = (one) => initialFinishCounts(game, startFor(one).printing || usualFinish(one, game));
  const [counts, setCounts] = useState(() => oneCopy(card));
  const countsTouched = useRef(false);
  const [condition, setCondition] = useState(startFor(card).condition || 'Near Mint');
  // Unless it is said otherwise the copy is recorded in the language of the printing,
  // rather than in English to be put right by hand. A card that only a list knew comes with
  // its prices, which say which finish it has; the list could only guess.
  const { shown, language, changeLanguage } = usePrinting(card, startFor(card).language, (localized, before) => {
    if (before.incomplete && !countsTouched.current) setCounts(oneCopy(localized));
  });
  // Blank means "not said": the server then records what the copy is worth that day
  // as its price paid (the owner's default), where a 0 would say it was free.
  const [paid, setPaid] = useState('');
  const [grader, setGrader] = useState('Raw');
  const [grade, setGrade] = useState('');
  const [cert, setCert] = useState('');
  const [zoom, setZoom] = useState(false);
  const busy = useRef(false);
  const [adding, setAdding] = useState(false);
  // What has been typed or picked, which Esc, Back and the backdrop ask about.
  const [spoken, setSpoken] = useState(false);
  const dirty = spoken || countsTouched.current || paid !== '' || grader !== 'Raw' || grade !== '' || cert !== '';
  const said = (set) => (value) => { setSpoken(true); set(value); };
  const paidPlaceholder = loadStoredUser()?.default_price_paid === false ? '0.00' : t('addFlow.paidDefault');

  const changeCounts = (next) => { countsTouched.current = true; setCounts(next); };

  // The price shown is the first finish being added.
  const finish = leadFinish(counts, game, usualFinish(shown, game));
  const copies = copiesIn(counts);

  // One request per finish with a count above 0, in turn, each filed against the
  // copies before it. Undo deletes every copy they made. One add at a time: a second
  // click while the requests run would add everything twice.
  const submit = async (e) => {
    e.preventDefault();
    if (busy.current) return;
    const adds = finishAdds(counts, game);
    if (!adds.length) { showToast(t('addFlow.noCopies')); return; }
    const certNumber = cert.trim();
    // A cert number names one slab; the server would refuse the second finish.
    if (grader !== 'Raw' && certNumber && copies > 1) { showToast(t('addFlow.certOneCopy')); return; }
    busy.current = true;
    setAdding(true);
    try {
      await addAll(adds, certNumber);
    } finally {
      busy.current = false;
      setAdding(false);
    }
  };

  const addAll = async (adds, certNumber) => {
    const done = [];
    const results = [];
    let why = null;
    for (const add of adds) {
      try {
        const { data } = await sendJson('/api/collection', 'POST', {
          card_id: shown.id, game, quantity: add.quantity, printing: add.printing, condition, language,
          // Left out when blank, so the owner's default applies (see above).
          purchase_price: paid.trim() === '' ? undefined : parseFloat(paid),
          location_id: box ? box.id : null, grader, grade: grade === '' ? null : parseFloat(grade), cert_number: certNumber || null,
        });
        done.push(add);
        results.push(data || {});
      } catch (err) {
        console.error(err);
        // A rejected cert number (already in the collection) explains itself; the
        // generic message would send the user back to re-type a correct number.
        why = apiErrorText(t, err.body, 'apiError.addFailed');
        break;
      }
    }
    if (!done.length) { showToast(why); return; }

    const name = displayName(shown);
    const added = mergeAddResults(results);
    const n = done.reduce((sum, a) => sum + a.quantity, 0);
    const finishes = finishSummary(done, (p) => printingLabel(t, p, game));
    let message;
    if (why) message = t('addFlow.addedThenFailed', { name, finishes, error: why });
    // Each copy is filed on its own: some may have found no place in the box.
    else if (box && results.some(r => r.rule_rejected)) message = `${name} ${t('run.notTaken', { place: box.name })}`;
    else if (box && added.unplaced > 0) message = `${name} ${t('run.noRoom', { place: box.name, count: added.unplaced })}`;
    else if (done.length > 1) message = t('addFlow.addedFinishes', { name, finishes });
    else message = t('sets.addedOne', { name });
    // The printing that was added, which another language may have made another card.
    const lines = done.map(({ printing }, i) => ({ copy: { printing, condition, language }, ids: results[i].ids?.length ? results[i].ids : [results[i].id], data: results[i] }));
    const said = { card: shown, copies: n, lines };
    showToast(message, undoToast(addedUndo(added.ids), { showToast, t, onDone: () => onUndone?.(said) }));
    celebrate(shown);
    onAdded?.(said);
    onClose();
  };

  return (
    <>
      <Modal onClose={onClose} dirty={dirty} labelledBy={titleId} overlayClassName="modal-overlay modal-overlay--sheet" className="add-card-dialog">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
          <div style={{ minWidth: 0 }}>
            <h3 id={titleId} style={{ color: 'var(--text-strong)', fontSize: '1.25rem', margin: 0 }}>{t('panel.addOne')}</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.25rem 0 0', overflowWrap: 'anywhere' }}>
              {getCardDisplayName(shown.name, language, shown.printed_name, game)}
              {translatedName(shown) && <span style={{ color: 'var(--text-muted)' }}> ({translatedName(shown)})</span>}
              {' '}({shown.set_name}
              {/* Code only where the set name isn't readable to an English speaker. */}
              {!isEnglish(shown.language) && setCode(shown) ? ` / ${setCode(shown)}` : ''}
              {shown.number ? ` · #${shown.number}` : ''})
            </p>
            {onWrong && <button type="button" className="finder-link" onClick={onWrong}>{t('scan.notThisOne')}</button>}
          </div>
          <button type="button" className="btn btn-secondary btn-icon-only" onClick={onClose} aria-label={t('common.close')} style={{ borderRadius: '50%', flexShrink: 0 }}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', background: 'var(--surface-1)', padding: '0.75rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-glass)' }}>
          {/* Tap the art to enlarge, same as the collection inspector. */}
          <button type="button" className="add-card-art" onClick={() => setZoom(true)} aria-label={t('inspector.fullScreen')} title={t('inspector.fullScreen')}>
            <CardImage card={shown} />
            <Maximize2 size={11} aria-hidden="true" />
          </button>
          <div style={{ minWidth: 0 }}>
            {gameInfo(game)?.features?.prices !== false && (<>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('search.tcgMarketPrice', { printing: printingLabel(t, finish, game) })}</div>
              <div style={{ fontSize: '1.6rem', fontWeight: 800, color: 'var(--accent-yellow)' }}><Price value={resolveCardPrice(shown, finish)} currency={shown.price_currency} /></div>
            </>)}
            {shown.rarity && <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('panel.rarity')} <span style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{shown.rarity}</span></div>}
          </div>
        </div>

        <form onSubmit={submit}>
          {/* Copies per finish in place of one quantity and one finish, so a normal
              and a reverse holo of the same card are one add. */}
          <div style={{ marginBottom: '1.25rem' }}>
            <FinishQuantities game={game} counts={counts} onChange={changeCounts} card={shown} />
          </div>
          <CardEntryFields
            showQuantity={false} showPrinting={false} game={game}
            purchasePrice={paid} condition={condition} language={language}
            onPurchasePrice={setPaid} onCondition={said(setCondition)} onLanguage={said(changeLanguage)}
            pricePlaceholder={paidPlaceholder}
            grader={grader} grade={grade} certNumber={cert}
            onGrader={setGrader} onGrade={setGrade} onCertNumber={setCert}
          />
          <div className="add-card-foot">
            <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
            <WishlistHeart card={shown} showToast={showToast} variant="button" size={14} />
            <AddToListSelect cardIds={[shown.id]} game={game} showToast={showToast} />
            {/* Focused as it opens, so Enter, Enter adds the card as it is. */}
            <button type="submit" data-autofocus className="btn btn-primary" disabled={copies === 0 || adding}>
              {adding ? t('search.adding') : t('addFlow.addCopies', { count: copies })}
            </button>
          </div>
        </form>
      </Modal>
      {zoom && <CardImageZoom card={shown} onClose={() => setZoom(false)} />}
    </>
  );
}
