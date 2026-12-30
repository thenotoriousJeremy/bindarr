import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, Coins, Download, MapPin, PackageOpen, Pencil, Swords, Trash2 } from 'lucide-react';
import BulkEditDialog from '../BulkEditDialog';
import SelectionBar from '../SelectionBar';
import SellCopiesDialog from '../SellCopiesDialog';
import { collectionOf } from '../../utils/sharedCollection';
import FromPack from './FromPack';
import { useListAction } from '../useListAction';
import { totalPrices } from '../../utils/convertPrice';
import { exportCopies } from '../../utils/exportCopies';
import { priceText } from '../../utils/formatPrice';
import { showsWorth, takesGame } from '../../utils/games';
import { useApi } from '../../utils/useApi';
import { useFx } from '../../utils/useFx';
import { useT } from '../../utils/i18n';

// What can be done with chosen copies, the same on the Cards page, in a container and in
// the pile of cards not put away. `picks` is useMultiSelect's; `rows` holds every copy that
// can be chosen; `here` is the container they are in, which is not offered. `onChanged`
// reads the page anew after an edit, a sale or their Undo (useMultiSelect tells of the rest).
export default function CopyBar({ picks, rows, places, here = null, game, stamp, showToast, onChanged }) {
  const { t } = useT();
  const { selectedIds, clearSelection, runBulk } = picks;
  const chosen = useMemo(() => rows.filter(row => selectedIds.has(row.entry_id)), [rows, selectedIds]);
  const [dialog, setDialog] = useState(null); // 'edit', 'sell' or 'pack'
  const { data: decks } = useApi('/api/decks');
  const { data: opened } = useApi('/api/sealed/units?opened=1&unlinked=1', null, { deps: [stamp] });
  const units = opened?.units || [];
  const { fx, currency } = useFx();
  const worth = totalPrices(chosen.map(row => ({ amount: (row.price_trend || 0) * (row.quantity || 1), currency: row.price_currency })), currency, fx);
  const price = worth.total != null ? priceText(worth.total, worth.currency) : worth.subtotals.map(x => priceText(x.amount, x.currency)).join(' + ');

  const ids = chosen.map(row => row.entry_id);
  const list = useListAction({ game, ids: [...new Set(chosen.map(row => row.card_id))], showToast });
  const listed = chosen.length > 0 && chosen.every(row => Number(row.is_trade));
  const done = (result) => { if (!result?.undone) clearSelection(); onChanged(result); };
  const own = (Array.isArray(decks) ? decks : []).filter(deck => takesGame(deck, game));
  const boxes = places.filter(place => place.id !== here && takesGame(place, game));

  const actions = [
    {
      key: 'put', label: t('pick.put'), short: t('page.moveConfirm'), Icon: MapPin, main: true,
      groups: [{ items: [
        ...boxes.map(place => ({ key: place.id, label: place.name, onSelect: () => runBulk('move', place.id) })),
        { key: 'none', label: t('cards.unsorted'), onSelect: () => runBulk('move', null), disabled: !chosen.some(row => row.location_id != null) },
      ] }],
    },
    own.length > 0 && {
      key: 'deck', label: t('pick.deck'), short: t('panel.deck'), Icon: Swords, main: true,
      groups: [{ items: own.map(deck => ({ key: deck.id, label: deck.name, onSelect: () => runBulk('add_to_deck', deck.id) })) }],
    },
    list.action,
    { key: 'trade', label: t(listed ? 'pick.untrade' : 'panel.putUp'), Icon: ArrowLeftRight, onSelect: () => runBulk(listed ? 'untrade' : 'trade', null) },
    { key: 'edit', label: t('common.edit'), Icon: Pencil, main: true, onSelect: () => setDialog('edit') },
    !collectionOf() && { key: 'sell', label: t('pick.sell'), Icon: Coins, onSelect: () => setDialog('sell') },
    { key: 'export', label: t('cards.export'), Icon: Download, title: t('cards.exportHint'), onSelect: () => exportCopies(ids, { showToast, t }) },
    { key: 'delete', label: t('common.delete'), Icon: Trash2, danger: true, onSelect: () => runBulk('delete', null) },
    units.length > 0 && { key: 'pack', label: t('pick.fromPack'), Icon: PackageOpen, rare: true, onSelect: () => setDialog('pack') },
  ];

  const close = () => setDialog(null);
  return (
    <>
      {chosen.length > 0 && <SelectionBar about={showsWorth(game, worth.total ?? 1) ? t('cards.count', { count: chosen.length, price }) : t('cards.nCards', { count: chosen.length })} actions={actions} onClear={clearSelection} />}
      {dialog && createPortal(
        dialog === 'edit' ? <BulkEditDialog rows={chosen} showToast={showToast} onClose={close} onApplied={done} />
          : dialog === 'sell' ? <SellCopiesDialog entryIds={ids} showToast={showToast} onClose={close} onDone={done} />
            : <FromPack units={units} count={ids.length} onClose={close} onPick={(unit) => { close(); runBulk('set_sealed_unit', unit); }} />,
        document.body
      )}
      {list.dialog}
    </>
  );
}
