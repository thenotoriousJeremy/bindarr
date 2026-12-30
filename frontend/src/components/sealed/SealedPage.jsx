import { memo, useEffect, useState } from 'react';
import ProductPage from './ProductPage';
import SealedOverview from './SealedOverview';
import { useOpening } from './useOpening';
import Modal from '../Modal';
import SealedPurchaseForm from '../SealedPurchaseForm';
import { useCurrentGame, useIsShown } from '../../utils/currentGame';
import { LEGACY_GAME } from '../../utils/games';
import { setTabParam, useTabParam } from '../../utils/router';
import { purchasesFrom, purchasesUrl, visiblePurchases } from '../../utils/sealedQueries';
import { NO_FILTERS } from '../../utils/sealedView';
import { fetchJson } from '../../utils/request';
import { useApi } from '../../utils/useApi';
import { useShownTrigger } from '../../utils/useShownTrigger';
import { useT } from '../../utils/i18n';

// The Sealed tab: what was bought, and one purchase open (/sealed/:id). `nav` is App's
// cardNav; `onProposeTrade` and `onSell` take a unit to Trades,
// `onProposeCard` a card that came out of one.
function SealedPage({ active = true, statsTrigger, showToast, onUpdate, onProposeTrade, onSell, onProposeCard, onViewTrade, nav }) {
  const { t } = useT();
  const param = useTabParam('sealed');
  const id = param ? Number(param) : null;
  const [filters, setFilters] = useState(NO_FILTERS);
  const [showClaimed, setShowClaimed] = useState(false);
  const [form, setForm] = useState(null); // {} for a new purchase, or the one being changed
  const [dirty, setDirty] = useState(false);

  // A product's page shows the units others claimed too, saying who has them.
  const url = purchasesUrl(showClaimed || id != null);
  const query = useApi(url, async ({ signal }) => purchasesFrom((await fetchJson(url, { signal })).data), { deps: [useShownTrigger(statsTrigger, active)] });
  const game = useCurrentGame();
  const isShown = useIsShown();
  const all = query.data || [];
  const mine = visiblePurchases(all.filter(p => isShown(p.game || LEGACY_GAME)), showClaimed);
  const loading = query.data === undefined && !query.error;

  useEffect(() => {
    if (query.error) showToast?.(t('sealed.errLoad'), { error: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- toast once per failure
  }, [query.error]);

  const changed = () => { query.refetch(); onUpdate?.(); };
  const opening = useOpening({ showToast, onChanged: changed });
  const close = () => { setForm(null); setDirty(false); };

  return (
    <div className="sealed-page">
      {id != null ? (
        <ProductPage key={id} active={active} statsTrigger={statsTrigger} purchase={all.find(p => p.id === id)} id={id} loading={loading}
          opening={opening} onChanged={changed} onEdit={setForm} showToast={showToast} onProposeTrade={onProposeTrade} onSell={onSell} onProposeCard={onProposeCard} onViewTrade={onViewTrade} nav={nav} />
      ) : (
        <SealedOverview purchases={mine} loading={loading} game={game} elsewhere={all.length > 0}
          filters={filters} onFilters={setFilters} showClaimed={showClaimed} onShowClaimed={setShowClaimed}
          opening={opening} onAdd={() => setForm({})} onOpen={(p) => setTabParam('sealed', p.id)} onChanged={changed} showToast={showToast} />
      )}
      {form && (
        <Modal onClose={close} label={t(form.id ? 'common.edit' : 'sealed.addProduct')} dirty={dirty} closeOnBackdrop={false} className="add-sheet sealed-sheet">
          <SealedPurchaseForm initial={form.id ? form : undefined} showToast={showToast} onDirty={setDirty} onCancel={close} onSaved={() => { close(); changed(); }} />
        </Modal>
      )}
    </div>
  );
}

// Memoized: App re-renders on every toast, and its props here are stable.
export default memo(SealedPage);
