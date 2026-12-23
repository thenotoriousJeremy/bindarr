import { useEffect, useState } from 'react';
import SelectionBar, { BarDivider } from '../SelectionBar';
import AddToDeckSelect from '../AddToDeckSelect';
import AddToListSelect from '../AddToListSelect';
import ExportButton from '../ExportButton';
import PackPriceSplitter from '../PackPriceSplitter';
import { AddSelectedToWishlist } from '../WishlistHeart';
import { fetchJson } from '../../utils/request';
import { spareCopyIds } from '../../utils/stackTiles';
import { playsetFor, takesGame } from '../../utils/games';
import { useT } from '../../utils/i18n';

const button = { fontSize: '0.72rem', padding: '0.3rem 0.6rem' };
const select = { fontSize: '0.72rem', maxWidth: '170px', padding: '0.3rem 0.4rem' };

// What can be done with the copies chosen on the Cards page. `picks` is useMultiSelect's,
// `rows` the copies on screen and `all` every one there is, which spares are counted over.
export default function CopyBar({ picks, rows, all, places, game, stamp, showToast, onEdit, onSell, onChanged }) {
  const { t } = useT();
  const { selectedIds: chosen, setSelectedIds, clearSelection, exitSelectMode, bulkMoveTarget, setBulkMoveTarget, runBulk } = picks;
  const none = !chosen.size;
  const cards = () => rows.filter(i => chosen.has(i.entry_id)).map(i => i.card_id);
  const choose = (list) => setSelectedIds(new Set(list.map(i => i.entry_id)));

  // Opened boxes and packs that can still be named as where cards came from: asked for
  // while choosing, and again after a change elsewhere (a pack opened on Sealed).
  const [units, setUnits] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    fetchJson('/api/sealed/units?opened=1&unlinked=1', { signal: controller.signal })
      .then(({ data }) => setUnits(Array.isArray(data?.units) ? data.units : []))
      .catch(() => { /* no units to offer */ });
    return () => controller.abort();
  }, [stamp]);

  return (
    <SelectionBar
      count={chosen.size}
      total={rows.length}
      onSelectAll={() => choose(rows)}
      onClear={clearSelection}
      onDone={exitSelectMode}
      selectExtras={(
        <button type="button" className="btn btn-secondary" style={button} title={t('collection.sparesOnlyHint')}
          onClick={() => { const spare = spareCopyIds(all, playsetFor); choose(rows.filter(i => spare.has(i.entry_id))); }}>
          {t('bulk.selectSpares')}
        </button>
      )}
    >
      <BarDivider />
      <button className="btn btn-primary" style={button} disabled={none} onClick={onEdit}>{t('bulk.edit')}</button>
      <button className="btn btn-secondary" style={button} disabled={none} onClick={onSell}>{t('sale.sell')}</button>
      <button className="btn btn-danger" style={button} disabled={none} onClick={() => runBulk('delete', null, t('bulk.confirmDelete', { count: chosen.size }))}>{t('bulk.delete')}</button>
      <button className="btn btn-secondary" style={button} disabled={none} onClick={() => runBulk('trade', null)}>{t('bulk.markTrade')}</button>
      <button className="btn btn-secondary" style={button} disabled={none} onClick={() => runBulk('untrade', null)}>{t('bulk.untrade')}</button>
      {/* Wants the cards and leaves the copies where they are. */}
      <AddSelectedToWishlist cardIds={cards} showToast={showToast} disabled={none} style={button} />
      <ExportButton entryIds={() => [...chosen]} showToast={showToast} disabled={none} style={button} />
      <BarDivider />
      <select className="select-control" value={bulkMoveTarget} onChange={(e) => setBulkMoveTarget(e.target.value)} style={select} aria-label={t('bulk.moveToContainer')}>
        <option value="">{t('bulk.moveToContainer')}</option>
        <option value="unassign">{t('bulk.unassignedPile')}</option>
        {places.filter(l => takesGame(l, game)).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      <button className="btn btn-primary" style={button} disabled={!bulkMoveTarget || none} onClick={() => runBulk('move', bulkMoveTarget === 'unassign' ? null : bulkMoveTarget)}>{t('bulk.applyMove')}</button>
      <BarDivider />
      <PackPriceSplitter entryIds={Array.from(chosen)} showToast={showToast} onApplied={() => { clearSelection(); onChanged(); }} />
      <select className="select-control" value="" disabled={none || !units.length} style={select} aria-label={t('bulk.linkSealedUnit')}
        onChange={(e) => { if (e.target.value) runBulk('set_sealed_unit', e.target.value); }}>
        <option value="">{t('bulk.linkSealedUnit')}</option>
        {units.map(u => (
          <option key={u.id} value={u.id}>
            {u.product_name}{u.store ? ` · ${u.store}` : ''}{u.unit_price != null ? ` · $${Number(u.unit_price).toFixed(2)}` : ''}
            {u.expected_cards != null ? ` · ${t('sealed.linkedOfExpected', { linked: u.linked_cards, expected: u.expected_cards })}` : ''}
          </option>
        ))}
      </select>
      <BarDivider />
      <AddToDeckSelect onAdd={(id) => runBulk('add_to_deck', id)} disabled={none} style={{ ...select, maxWidth: '160px' }} />
      <AddToListSelect cardIds={cards} game={game || undefined} showToast={showToast} disabled={none} style={{ ...select, maxWidth: '160px' }} />
    </SelectionBar>
  );
}
