import { SmilePlus } from 'lucide-react';
import { useT } from '../../utils/i18n';
import ActionMenu from './ActionMenu';
import { REACTIONS } from './reactions';

// One button under a post, with the reactions behind it. It shows the one that was given;
// choosing that one again takes it back.
export default function ReactionButton({ post, onReact }) {
  const { t } = useT();
  const given = REACTIONS.find(([reaction]) => reaction === post.reaction);
  return (
    <ActionMenu
      row
      label={given ? `${t('friends.react')}: ${t(`friends.reaction.${given[0]}`)}` : t('friends.react')}
      className={`friend-react${given ? ' is-given' : ''}`}
      items={REACTIONS.map(([reaction, emoji]) => ({
        key: reaction, label: t(`friends.reaction.${reaction}`), emoji, chosen: post.reaction === reaction,
        run: () => onReact(post, post.reaction === reaction ? null : reaction),
      }))}
    >
      {given ? <span aria-hidden="true">{given[1]}</span> : <SmilePlus size={17} aria-hidden="true" />}
      <span>{t(given ? `friends.reaction.${given[0]}` : 'friends.react')}</span>
    </ActionMenu>
  );
}
