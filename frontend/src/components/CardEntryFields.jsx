import { CONDITIONS, COPY_FLAGS, getPrintings, getLanguageNamesForGame, GRADERS, GRADES, conditionLabel, printingLabel } from '../utils/cardOptions';
import { useT } from '../utils/i18n';
import { gameInfo } from '../utils/games';
import { langLabel } from '../utils/languages';

// The most copies one add or edit may ask for. Mirrors the server's bound
// (backend/src/utils/requestBounds.js), which refuses anything past it.
const MAX_QUANTITY = 9999;

// Shared quantity / purchase-price / condition / printing / language inputs for
// the add-card and edit-card flows. Presentational only: the parent owns the
// state and the submit/API logic, so the same fields serve create (POST) and
// edit (PUT) callers without this component knowing which.
// showQuantity / showPrinting: false for a caller that asks for both another way
// (a count per finish, FinishQuantities). flags / onFlags: the copy's flags
// ({ signed, altered, misprint, proxy }), shown when the caller handles them.
// mixed: field names whose value differs across the copies being edited; their
// picker starts on "Mixed", which leaves each copy's own value alone.
export default function CardEntryFields({
  quantity, purchasePrice, condition, printing, language,
  onQuantity, onPurchasePrice, onCondition, onPrinting, onLanguage,
  game,
  grader = 'Raw', grade = '', certNumber = '',
  onGrader, onGrade, onCertNumber,
  showQuantity = true, showPrinting = true,
  flags = null, onFlags = null, mixed = [],
  pricePlaceholder = '0.00',
}) {
  const { t } = useT();
  const printings = getPrintings(game);
  const gameLanguages = getLanguageNamesForGame(game);
  // Grading is opt-in per caller: absent handlers means the caller does not do
  // grading, so the fields are simply not rendered. Nor for a game nobody grades.
  const grading = !!onGrader && gameInfo(game)?.features?.grading !== false;
  const graded = grading && grader !== 'Raw';

  const isMixed = (field) => mixed.includes(field);
  const Quantity = (
    <div className="form-group">
      <label>{t('card.quantity')}</label>
      <input type="number" className="input-control" min="1" max={MAX_QUANTITY} value={quantity} onChange={(e) => onQuantity(e.target.value)} required />
    </div>
  );
  const Price = (
    <div className="form-group">
      <label>{t('card.purchasePrice')}</label>
      <input type="number" step="0.01" min="0" className="input-control" value={purchasePrice ?? ''} onChange={(e) => onPurchasePrice(e.target.value)}
        placeholder={isMixed('purchase_price') ? t('bulkEdit.mixed') : pricePlaceholder} />
    </div>
  );
  const Condition = (
    <div className="form-group">
      <label>{t('card.condition')}</label>
      {/* A slab's grade IS its condition, assigned by the grader and not open to
          the owner's opinion — so the picker is disabled rather than hidden, which
          would leave the reader wondering where it went. The stored value is left
          untouched: cracking a slab restores whatever it said before. */}
      <select className="select-control" value={graded ? 'Near Mint' : condition} disabled={graded}
        title={graded ? t('card.conditionGradedHint') : undefined}
        onChange={(e) => onCondition(e.target.value)}>
        {isMixed('condition') && <option value="">{t('bulkEdit.mixed')}</option>}
        {CONDITIONS.map(c => <option key={c} value={c}>{conditionLabel(t, c)}</option>)}
      </select>
    </div>
  );
  const Printing = (
    <div className="form-group">
      <label>{t('panel.finish')}</label>
      <select className="select-control" value={printing} onChange={(e) => onPrinting(e.target.value)}>
        {isMixed('printing') && <option value="">{t('bulkEdit.mixed')}</option>}
        {printings.map(p => <option key={p.value} value={p.value}>{printingLabel(t, p.value, game)}</option>)}
      </select>
    </div>
  );
  const Language = (
    <div className="form-group">
      {/* The language the card was printed in — not the app's language. */}
      <label>{t('card.language')}</label>
      <select className="select-control" value={language} onChange={(e) => onLanguage(e.target.value)}>
        {isMixed('language') && <option value="">{t('bulkEdit.mixed')}</option>}
        {gameLanguages.map(l => <option key={l} value={l}>{langLabel(l)}</option>)}
      </select>
    </div>
  );

  // Grader, grade and cert on one row. Grade and cert only mean anything once a
  // grader is chosen, so they stay disabled until one is — an empty cert box next
  // to grader 'Raw' invites typing a number that the backend then discards.
  const Grading = grading && (
    <div className="card-entry-fields-row-3" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '0.75rem' }}>
      <div className="form-group">
        <label>{t('card.grader')}</label>
        <select className="select-control" value={grader} onChange={(e) => {
          const next = e.target.value;
          onGrader(next);
          // Switching back to Raw clears the grade and cert here as well as on the
          // server, so the form cannot show a grade for a card it is about to save
          // as ungraded.
          if (next === 'Raw') { onGrade(''); onCertNumber(''); }
        }}>
          {GRADERS.map(g => <option key={g} value={g}>{g === 'Raw' ? t('card.graderRaw') : g}</option>)}
        </select>
      </div>
      <div className="form-group">
        <label>{t('card.grade')}</label>
        <select className="select-control" value={grade ?? ''} disabled={!graded} onChange={(e) => onGrade(e.target.value)}>
          <option value="">{t('card.gradeNone')}</option>
          {GRADES.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
      </div>
      <div className="form-group">
        <label>{t('card.certNumber')}</label>
        <input type="text" inputMode="numeric" className="input-control" value={certNumber ?? ''} disabled={!graded}
          onChange={(e) => onCertNumber(e.target.value)} placeholder={graded ? t('card.certPlaceholder') : ''} />
      </div>
    </div>
  );

  // Signed, altered, misprint, proxy: one checkbox each. A flag that differs
  // across the copies being edited shows as indeterminate until it is clicked.
  const Flags = flags && onFlags && (
    <div className="copy-flags" role="group" aria-label={t('copyFlag.group')} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 1rem' }}>
      {COPY_FLAGS.map(flag => (
        <label key={flag} title={flag === 'proxy' ? t('copyFlag.proxyHint') : undefined}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
          <input type="checkbox" checked={!!flags[flag]}
            ref={(el) => { if (el) el.indeterminate = isMixed(flag) && flags[flag] == null; }}
            onChange={(e) => onFlags({ ...flags, [flag]: e.target.checked })} />
          {t(`copyFlag.${flag}`)}
        </label>
      ))}
    </div>
  );

  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '0.75rem' }}>{showQuantity && Quantity}{Price}</div>
      <div className="card-entry-fields-row-3" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '0.75rem' }}>{Condition}{showPrinting && printings.length > 1 && Printing}{Language}</div>
      {Grading}
      {Flags}
    </>
  );
}
