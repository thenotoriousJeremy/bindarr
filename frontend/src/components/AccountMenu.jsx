import { CircleHelp, Gift, HardDrive, Keyboard, Library, LogOut, Palette, Settings, Share2, Smartphone, Users } from 'lucide-react';
import HeaderMenu from './HeaderMenu';
import { FriendsCount } from './friends/FriendsIcon';
import { getServerUrl } from '../apiBase';
import { useIsShown } from '../utils/currentGame';
import { daysAgo } from '../utils/daysAgo';
import { priceText } from '../utils/formatPrice';
import { collectionOf } from '../utils/sharedCollection';
import { LEGACY_GAME } from '../utils/games';
import { NAV_TAB_META } from '../utils/navTabMeta';
import { fetchJson } from '../utils/request';
import { purchasesFrom, purchasesUrl, visiblePurchases } from '../utils/sealedQueries';
import { unopenedValue } from '../utils/sealedValue';
import { formatCount } from '../utils/translate';
import { useApi } from '../utils/useApi';
import { useFx } from '../utils/useFx';
import { useFriendsStatus } from '../utils/useFriendsStatus';
import { usePicture } from '../utils/usePicture';
import { usePhone } from '../utils/useMediaQuery';
import { newsWaiting } from '../utils/whatsNew';
import { useT } from '../utils/i18n';
import { shownLook } from '../utils/look';

const SEALED = purchasesUrl(false);
const loadSealed = async ({ signal }) => purchasesFrom((await fetchJson(SEALED, { signal })).data);

// What the unopened product is worth, added up as its page does. Nothing if no price is known.
function useSealedValue(on) {
  const isShown = useIsShown();
  const { fx, currency } = useFx();
  const { data } = useApi(on ? SEALED : null, loadSealed);
  const priced = visiblePurchases(data || []).filter(p => p.market_value != null && p.sealed_count > 0 && isShown(p.game || LEGACY_GAME));
  if (!priced.length) return null;
  const worth = unopenedValue(priced, currency, fx);
  return worth.total != null ? priceText(worth.total, worth.currency) : worth.subtotals.map(x => priceText(x.amount, x.currency)).join(' + ');
}

// The entries. What stands beside some of them is asked for when the menu is opened, so it
// comes in a moment later.
export function AccountEntries({ user, tabs, page, deviceMode, admin, on, entry, close }) {
  const { t, locale } = useT();
  const phone = usePhone();
  const sealed = useSealedValue(tabs.includes('sealed'));
  const { data: waiting } = useApi(tabs.includes('trades') || tabs.includes('notes') ? '/api/stats/waiting' : null);
  const { data: kept } = useApi(admin ? '/api/admin/backups' : null);
  const lastBackup = kept?.backups?.find(b => b.kind === 'regular');
  const beside = {
    sealed,
    trades: waiting?.offers > 0 && t('account.forYou', { count: waiting.offers }),
    notes: waiting?.notes > 0 && formatCount(waiting.notes),
  };

  const row = ({ key, label, Icon, note, under, go, here = page === key }) => (
    <button key={key} type="button" className="account-row" {...entry()} aria-current={here ? 'page' : undefined} onClick={() => { close(true); go(); }}>
      <Icon size={18} aria-hidden="true" />
      <span className="account-row-name">{label}{under && <small>{under}</small>}</span>
      {note && <span className="account-row-note">{note}</span>}
    </button>
  );
  const settings = (key, label, Icon, note) => ({ key: `#${key}`, label, Icon, note, go: () => on.settings(key) });
  const people = admin && [{
    key: 'admin', label: t('account.people'), Icon: Users, go: () => on.page('admin'),
    under: kept && (lastBackup ? t('account.backedUp', { when: daysAgo(lastBackup.created_at, locale) }) : t('account.noBackup')),
  }];
  // One's own cards and those of whoever one helps, once there is a choice.
  const shared = collectionOf(user);
  const collections = (shared || user.helping?.length > 0) && [
    { key: 'mine', label: t('shared.mine'), Icon: Library, here: !shared, go: () => shared && on.collection(null) },
    ...(user.helping || []).map(owner => ({
      key: `of-${owner.id}`, label: t('shared.of', { name: owner.username }), Icon: Users, here: shared?.id === owner.id,
      go: () => shared?.id !== owner.id && on.collection(owner),
    })),
  ];
  const groups = [
    collections,
    tabs.map(tab => ({ key: tab, label: t(NAV_TAB_META[tab][0]), Icon: NAV_TAB_META[tab][1], note: beside[tab], go: () => on.page(tab) })),
    [
      settings('look', t('account.look'), Palette, t(`look.name.${shownLook()}`)),
      !deviceMode && !shared && settings('sharing', t('settings.sharingTitle'), Share2, t(user.share_enabled ? 'common.on' : 'common.off')),
      !shared && settings('backup', t('settings.backupTitle'), HardDrive),
      { key: 'settings', label: t('account.settings'), Icon: Settings, go: () => on.page('settings') },
      ...(phone && people ? people : []),
    ].filter(Boolean),
    !phone && people,
    [
      !phone && { key: 'keys', label: t('help.shortcuts'), Icon: Keyboard, note: <kbd>?</kbd>, go: () => on.help('keys') },
      { key: 'news', label: t('news.title'), Icon: Gift, note: newsWaiting() && <i className="news-dot" aria-label={t('news.dot')} role="img" />, go: () => on.help('news') },
      { key: 'help', label: t('help.title'), Icon: CircleHelp, go: () => on.help('help') },
      ...(phone && !deviceMode ? [{ key: 'out', label: t('account.logOut'), Icon: LogOut, go: on.logOut }] : []),
    ].filter(Boolean),
    !phone && !deviceMode && [{ key: 'out', label: t('account.logOut'), Icon: LogOut, go: on.logOut }],
  ].filter(group => group?.length);
  return groups.map((group, i) => <div key={group[0].key} role="none">{i > 0 && <hr />}{group.map(row)}</div>);
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };

// The round button at the end of the header. Under it: the tabs that are not on the bar,
// the settings most asked for, the server for its admin, and help. `page` is the page
// shown, `on` where each leads: { page(tab), settings(section), help(which), logOut() }.
export default function AccountMenu({ user, tabs, page, deviceMode, admin, on }) {
  const { t } = useT();
  const phone = usePhone();
  const label = t('account.menu');
  const host = deviceMode ? '' : hostOf(getServerUrl() || window.location.origin);
  const name = deviceMode ? t('account.onDevice') : user.username;
  const where = admin ? t('account.adminOn', { host }) : host;
  const picture = usePicture(useFriendsStatus().picture);
  const face = picture ? <img src={picture} alt="" /> : deviceMode ? <Smartphone size={18} aria-hidden="true" /> : <span aria-hidden="true">{[...name][0]?.toLocaleUpperCase()}</span>;
  return (
    <HeaderMenu
      title={phone ? name : label}
      sub={where}
      side="right"
      dim
      className="account-menu"
      button={{ className: 'account-button', 'aria-label': label, title: label }}
      // What waits under Friends shows here while that tab is in the menu.
      face={() => (tabs.includes('friends') ? <FriendsCount>{face}</FriendsCount> : face)}
    >
      {(entry, close) => (
        <>
          {!phone && (
            <div className="account-head">
              <span className="account-button">{face}</span>
              <p><b>{name}</b>{where && <small>{where}</small>}</p>
            </div>
          )}
          <AccountEntries user={user} tabs={tabs} page={page} deviceMode={deviceMode} admin={admin} on={on} entry={entry} close={close} />
        </>
      )}
    </HeaderMenu>
  );
}
