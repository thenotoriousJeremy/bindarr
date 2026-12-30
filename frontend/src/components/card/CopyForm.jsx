import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import CardImage from '../CardImage';
import Modal from '../Modal';
import WhichCopies from './WhichCopies';
import { apiErrorText, failureText } from '../../utils/apiError';
import { localInputValue } from '../../utils/addedAt';
import { CONDITIONS, COPY_FLAGS, GRADERS, GRADES, conditionLabel, getLanguageNamesForGame, getPrintings, hasFinishes, printingLabel } from '../../utils/cardOptions';
import { KEEP, changesOf, formOf, pickCopies, reachOf } from '../../utils/copyForm';
import { placeOfCopy, placeText } from '../../utils/finder';
import { currencySymbol, formatPrice } from '../../utils/formatPrice';
import { gameOfCard, hasBoosters, showsWorth, takesGame } from '../../utils/games';
import { langLabel } from '../../utils/languages';
import { fetchJson, sendJson } from '../../utils/request';
import { marketPrice } from '../../utils/resolveCardPrice';
import { loadStoredUser } from '../../utils/storedUser';
import { certNumber, certPage, labelText } from '../../utils/slab';
import { useApi } from '../../utils/useApi';
import { valueFetchKind } from '../../utils/valueFetch';
import { useT } from '../../utils/i18n';

// Changes one copy, some or all. `rows` are the card's copies, `pool` the ids of the kind
// that was pressed, `start` what the form opens with already changed ({ grader: 'PSA' }).
// `copies` is the panel's useCopies.
export default function CopyForm({ rows, pool, how = 'one', start = {}, copies, onClose, showToast }) {
  const { t } = useT();
  const [which, setWhich] = useState({ how, n: 2 });
  const [touched, setTouched] = useState(start);
  const [fetching, setFetching] = useState(false);
  const all = rows.map(row => row.entry_id);
  const { ids, count } = reachOf(which, pool, all);
  const chosen = useMemo(() => {
    const among = rows.filter(row => ids.includes(row.entry_id));
    return count ? pickCopies(among, count) : among;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ids is made anew each time
  }, [rows, ids.join(), count]);
  const form = useMemo(() => formOf(chosen), [chosen]);
  const card = chosen[0];
  const game = gameOfCard(card);
  const { data: places } = useApi('/api/locations');

  const now = { ...form.values, ...touched };
  const put = (field) => (e) => setTouched(prev => ({ ...prev, [field]: e.target.value }));
  const mixed = (field) => form.mixed.has(field) && !touched[field];
  const changes = changesOf(touched, form);
  const graded = now.grader !== 'Raw' && !mixed('grader');
  const symbol = currencySymbol();

  const submit = async (e) => {
    e.preventDefault();
    if (!Object.keys(changes).length || await copies.edit(ids, changes, { count })) onClose();
  };

  // The owner's price service, asked for this copy as it is saved. Its free tier is
  // metered: a button, never a sweep.
  const fetchKind = valueFetchKind({
    grader: now.grader, savedGrader: card.grader, game, tcgplayerProductId: card.tcgplayer_product_id, mixedCondition: form.mixed.has('condition'),
  }, loadStoredUser());
  const fetchValue = async () => {
    setFetching(true);
    try {
      const { data } = await sendJson(`/api/collection/${card.entry_id}/market-value/fetch`, 'POST');
      setTouched(prev => { const next = { ...prev }; delete next.market_value; return next; });
      copies.reread();
      showToast(t('inspector.valueFetched', { basis: data.basis }));
    } catch (err) {
      console.error(err);
      // Its own words where it has any: they say what to do instead.
      showToast(err.body?.error || apiErrorText(t, err.body, fetchKind === 'sold' ? 'inspector.errFetchSoldValue' : 'inspector.errFetchValue'), { error: true });
    } finally {
      setFetching(false);
    }
  };

  // What PSA says of the number: the grade, so far as it goes here. Whether it is this card
  // is for whoever holds it to see.
  const page = chosen.length === 1 && certPage(now.grader, now.cert_number);
  const digits = now.grader === 'PSA' ? certNumber('PSA', now.cert_number) : '';
  const lookUp = async () => {
    setFetching(true);
    try {
      const { data } = await fetchJson(`/api/collection/cert/${digits}`);
      setTouched(prev => ({ ...prev, cert_number: digits, grade: String(data.cert.grade ?? '') }));
      showToast(labelText(data.cert));
    } catch (err) {
      console.error(err);
      showToast(failureText(t, err, 'slab.errLookup'), { error: true });
    } finally {
      setFetching(false);
    }
  };

  const pick = (field, label, options) => (
    <label className="add-field">
      <span>{label}</span>
      <select className="select-control" value={now[field]} onChange={put(field)}>
        {form.mixed.has(field) && field !== 'location_id' && <option value="">{t('bulkEdit.mixed')}</option>}
        {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </label>
  );
  const money = (field, label, placeholder) => (
    <label className="add-field">
      <span>{label}</span>
      <span className="copy-money">
        <i aria-hidden="true">{symbol}</i>
        <input type="number" inputMode="decimal" min="0" step="0.01" className="input-control" value={now[field]} onChange={put(field)} placeholder={mixed(field) ? t('bulkEdit.mixed') : placeholder} />
      </span>
    </label>
  );

  const market = marketPrice(card, now.printing || card.printing);
  const what = [
    printingLabel(t, card.printing, game),
    placeText(t, placeOfCopy(card)),
  ].filter(Boolean).join(' · ');
  return (
    <Modal onClose={onClose} labelledBy="copy-form" dirty={Object.keys(changes).length > 0} overlayClassName="modal-overlay modal-overlay--sheet" className="add-card-dialog copy-form">
      <div className="add-sheet-head">
        <CardImage card={card} alt="" />
        <h2 id="copy-form">{card.name}<small>{chosen.length === 1 ? what : t('panel.nCopies', { count: chosen.length })}</small></h2>
        <button type="button" className="finder-tool" onClick={onClose} aria-label={t('common.close')}><X size={20} aria-hidden="true" /></button>
      </div>
      <form onSubmit={submit}>
        <WhichCopies label={t('panel.change', { count: all.length })} pool={pool.length} all={all.length} value={which} onChange={setWhich} />
        {form.mixed.size > 0 && <p className="add-hint">{t('stack.mixedHint')}</p>}

        {(graded || hasBoosters(game)) && <fieldset className="copy-graded">
          <label className="scan-switch">
            <span>{t('panel.graded')}</span>
            <span className="switch-control">
              <input type="checkbox" checked={graded}
                onChange={(e) => setTouched(prev => ({ ...prev, ...(e.target.checked ? { grader: form.values.grader && form.values.grader !== 'Raw' ? form.values.grader : 'PSA' } : { grader: 'Raw', grade: '', cert_number: '' }) }))} />
              <span className={`switch-slider${graded ? ' active' : ''}`}><span className="switch-knob" /></span>
            </span>
          </label>
          {graded && (
            <div className="copy-fields">
              {pick('grader', t('slab.gradedBy'), GRADERS.filter(g => g !== 'Raw').map(g => [g, g]))}
              {pick('grade', t('card.grade'), [...(form.mixed.has('grade') ? [] : [['', t('card.gradeNone')]]), ...GRADES.map(g => [String(g), g])])}
              {chosen.length === 1 && (
                <div className="copy-cert">
                  <label className="add-field">
                    <span>{t('card.certNumber')}</span>
                    <input type="text" inputMode="numeric" className="input-control" value={now.cert_number} onChange={put('cert_number')} placeholder={t('card.certPlaceholder')} />
                  </label>
                  {now.grader === 'PSA' && <button type="button" className="btn btn-secondary" onClick={lookUp} disabled={!digits || fetching}>{t('slab.lookUp')}</button>}
                </div>
              )}
              {page && <a className="finder-link copy-cert-page" href={page} target="_blank" rel="noopener noreferrer">{t('card.certPage', { grader: now.grader })}</a>}
            </div>
          )}
        </fieldset>}

        <div className="copy-fields">
          {!graded && pick('condition', t('card.condition'), CONDITIONS.map(c => [c, conditionLabel(t, c)]))}
          {hasFinishes(game) && pick('printing', t('panel.finish'), getPrintings(game).map(p => [p.value, printingLabel(t, p.value, game)]))}
          {pick('language', t('card.language'), getLanguageNamesForGame(game).map(l => [l, langLabel(l)]))}
          {pick('location_id', t('nav.storage'), [
            ...(form.mixed.has('location_id') ? [[KEEP, t('stack.keepContainers')]] : []),
            ['', t('cards.unsorted')],
            ...(Array.isArray(places) ? places : []).filter(p => takesGame(p, game) || String(p.id) === now.location_id).map(p => [String(p.id), p.name]),
          ])}
          <label className="add-field">
            <span>{t('panel.added')}</span>
            <input type="datetime-local" className="input-control" value={now.added_at} max={localInputValue(new Date())} onChange={put('added_at')} />
          </label>
          {money('purchase_price', t('panel.paid'), '')}
          {money('market_value', t('panel.worth'), showsWorth(game, market) ? formatPrice(market) : '')}
        </div>
        {fetchKind && (
          <button type="button" className="finder-link" onClick={fetchValue} disabled={fetching}>
            {fetching ? t('common.loading') : t(fetchKind === 'sold' ? 'inspector.fetchSoldValue' : 'inspector.fetchGradedValue')}
          </button>
        )}
        <div className="copy-flag-chips" role="group" aria-label={t('copyFlag.group')}>
          <span>{t('copyFlag.group')}</span>
          {COPY_FLAGS.map(flag => (
            <button key={flag} type="button" className="finder-chip" aria-pressed={now[flag] === null ? 'mixed' : now[flag]}
              title={flag === 'proxy' ? t('copyFlag.proxyHint') : undefined} onClick={() => setTouched(prev => ({ ...prev, [flag]: !now[flag] }))}>{t(`copyFlag.${flag}`)}</button>
          ))}
        </div>
        <label className="add-field">
          <span>{t('panel.note')}</span>
          <textarea className="input-control" rows={2} maxLength={4000} value={now.notes} onChange={put('notes')} placeholder={mixed('notes') ? t('stack.mixedNotes') : undefined} />
        </label>
        <div className="copy-form-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={copies.busy}>{chosen.length > 1 ? t('stack.saveCopies', { count: chosen.length }) : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
