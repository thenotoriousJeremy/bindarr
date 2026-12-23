import { Ellipsis } from 'lucide-react';
import { useT } from '../utils/i18n';
import MenuButton from './MenuButton';
import { FriendsCount } from './friends/FriendsIcon';

// "More" at the end of the nav bar: the tabs the bar is not showing (unpinned
// in Settings, utils/navTabs moreTabs), so hiding a tab never hides the feature.
// How the menu behaves is MenuButton's.
export default function NavMoreMenu({ items, onSelect }) {
  const { t } = useT();
  const label = t('nav.more');
  const dots = <Ellipsis size={18} aria-hidden="true" />;
  return (
    <MenuButton
      label={label}
      buttonClassName="nav-tab nav-more"
      menuClassName="nav-more-menu"
      itemClassName="nav-more-item"
      iconSize={18}
      groups={[{ items: items.map(({ tab, label: itemLabel, Icon }) => ({ key: tab, label: itemLabel, Icon, onSelect: () => onSelect(tab) })) }]}
    >
      {/* What waits under Friends shows here while that tab is in the menu. */}
      {items.some(({ tab }) => tab === 'friends') ? <FriendsCount>{dots}</FriendsCount> : dots}
      <span className="nav-tab-label">{label}</span>
    </MenuButton>
  );
}
