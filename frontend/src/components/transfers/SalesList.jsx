import { useEffect, useRef } from 'react';
import { apiErrorText } from '../../utils/apiError';
import { foldItems, itemDetails, nameOf } from '../../utils/tradeView';
import { signedAmount } from '../../utils/sale';
import { costText } from '../../utils/transferView';
import { parseSqliteUtc } from '../../utils/undo';
import { shortDay } from '../../utils/valueTimeline';
import { useT } from '../../utils/i18n';
import LoadMore from './LoadMore';
import { Picture } from './parts';

// What was sold, a row for each thing: when, to whom, what it fetched and what it had cost.
// A copy brought back since (Undo, or put back from the trash) is struck out and counts for
// nothing. `target` is the sale a card's history asked for.
export default function SalesList({ list, target }) {
  const { t, locale } = useT();
  const money = (amount) => costText(amount, locale);
  const asked = target?.kind === 'external' ? target.id : null;
  const askedRow = useRef(null);
  useEffect(() => { if (asked) askedRow.current?.scrollIntoView({ block: 'center' }); }, [asked, target?.nonce]);

  if (list.error && !list.loaded) return <p role="alert" className="glass-panel home-panel">{apiErrorText(t, list.error.body, 'transfer.external.errLoad')}</p>;
  if (!list.loaded) return <div key="wait" className="spinner" aria-label={t('common.loading')} />;
  if (!list.items.length) return <div className="cards-none"><p><b>{t('trades.noSales')}</b></p><p>{t('trades.noSalesHint')}</p></div>;
  const cols = { when: t('trades.colWhen'), to: t('trades.colTo'), sold: t('trades.colSold'), paid: t('trades.colPaid'), profit: t('trades.colProfit') };
  return (
    <>
      <div className="glass-panel cards-table trade-sales">
        <table>
          <thead><tr>
            <th scope="col">{t('collection.colCard')}</th><th scope="col">{cols.when}</th><th scope="col">{cols.to}</th>
            <th scope="col" className="cards-num">{cols.sold}</th><th scope="col" className="cards-num">{cols.paid}</th><th scope="col" className="cards-num">{cols.profit}</th>
          </tr></thead>
          <tbody>
            {list.items.flatMap((sale) => {
              const at = parseSqliteUtc(sale.completed_at || sale.created_at);
              return foldItems(sale.items.filter(item => item.direction === 'given'), item => [item.sale_price, item.purchase_cost, item.returned]).map((item, i) => {
                const { quantity: n, sale_price: each, purchase_cost: cost, returned } = item;
                const profit = (Number(each) || 0) * n - (Number(cost) || 0) * n;
                const name = nameOf(item) || t('transfer.unknownItem');
                return (
                  <tr key={item.id} ref={i === 0 && sale.id === asked ? askedRow : undefined} className={returned ? 'is-back' : sale.id === asked ? 'is-asked' : undefined}>
                    <td>
                      <div className="trash-card"><Picture item={item} /><div>
                        <b>{n > 1 ? t('transfer.quantityTimes', { count: n, item: name }) : name}</b>
                        <span>{(returned ? [t('trades.broughtBack')] : itemDetails(t, item)).concat(i === 0 ? sale.message : []).filter(Boolean).join(' · ')}</span>
                      </div></div>
                    </td>
                    <td data-label={cols.when} title={at?.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}>{at && shortDay(at, locale)}</td>
                    <td data-label={cols.to}>{sale.contact_name || '–'}</td>
                    <td className="cards-num" data-label={cols.sold}><b>{money((Number(each) || 0) * n)}</b></td>
                    <td className="cards-num" data-label={cols.paid}>{cost == null ? '–' : money(cost * n)}</td>
                    <td className={`cards-num ${returned ? '' : profit < 0 ? 'home-down' : 'home-up'}`} data-label={cols.profit}>{returned ? '–' : signedAmount(profit, money)}</td>
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>
      <LoadMore list={list} />
    </>
  );
}
