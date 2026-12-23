import { memo } from 'react';
import { ArrowLeftRight, BellOff, EyeOff, Flag, Heart, Trash2 } from 'lucide-react';
import { useT } from '../../utils/i18n';
import { cardDetails, showable, wantsText } from '../../utils/friendsView';
import ActionMenu from './ActionMenu';
import { Ago, Avatar, Picture, Sentence } from './parts';

// The reactions a post can have, one per person (backend/src/friends/messages.js).
const REACTIONS = [['heart', '❤️'], ['fire', '🔥'], ['wow', '😮'], ['clap', '👏'], ['cry', '😢']];

// The best few cards of a post. On a narrow screen friends.css hides the last two, so the
// line under them says how many there are in all rather than how many more.
export function PostCards({ post, onOpen }) {
  const { t } = useT();
  const cards = showable(post.cards);
  if (!cards.length) return null;
  const only = post.distinct === 1;
  const inside = (
    <>
      <span className={`friend-cards${only ? ' is-one' : ''}`}>
        {cards.map((card, i) => <Picture key={i} card={card} large={only} />)}
        {only && <span className="friend-card-details">{cardDetails(t, cards[0])}</span>}
      </span>
      {post.distinct > 4 && <span className="friend-cards-all">{t(onOpen ? 'friends.seeAll' : 'friends.inAll', { count: post.distinct })}</span>}
    </>
  );
  if (!onOpen) return <div className="friend-cards-box">{inside}</div>;
  return (
    <button type="button" className="friend-cards-box" onClick={() => onOpen(post)} aria-label={t('friends.seeAll', { count: post.distinct })}>
      {inside}
    </button>
  );
}

function Reactions({ post, onReact }) {
  const { t } = useT();
  return (
    <div className="friend-reactions" role="group" aria-label={t('friends.react')}>
      {REACTIONS.map(([reaction, emoji]) => {
        const on = post.reaction === reaction;
        return (
          <button
            key={reaction} type="button" aria-pressed={on} title={t(`friends.reaction.${reaction}`)} aria-label={t(`friends.reaction.${reaction}`)}
            onClick={() => onReact(post, on ? null : reaction)}
          >
            {emoji}
          </button>
        );
      })}
    </div>
  );
}

// Who reacted to a post of one's own.
export function Reacted({ reactions }) {
  const { t } = useT();
  return (
    <ul className="friend-reacted">
      {REACTIONS.map(([reaction, emoji]) => {
        const names = reactions.filter(r => r.reaction === reaction).map(r => r.name);
        return names.length > 0 && (
          <li key={reaction}><span role="img" aria-label={t(`friends.reaction.${reaction}`)}>{emoji}</span> {names.join(', ')}</li>
        );
      })}
    </ul>
  );
}

// One post of the feed. `on` holds the page's handlers and never changes, so a post is only
// drawn again when it is a different object (utils/friendsView changePost).
function Post({ post, self, on }) {
  const { t, locale } = useT();
  const name = post.mine ? self : post.name;
  return (
    <article className="friend-post">
      <header className="friend-post-head">
        <Avatar name={name} />
        <div>
          <div><Sentence post={post} onName={post.mine || !on.visit ? undefined : () => on.visit(post)} /></div>
          <div className="friend-post-when">
            <Ago at={post.at} />
            {post.unread && <span className="friend-post-new">{t('friends.new')}</span>}
          </div>
        </div>
        <ActionMenu
          label={t('friends.postMenu')}
          items={post.mine ? [
            { key: 'delete', label: t('friends.deletePost'), Icon: Trash2, danger: true, run: () => on.remove(post) },
          ] : [
            { key: 'trade', label: t('friends.trade.ask'), Icon: ArrowLeftRight, run: () => on.trade(post) },
            { key: 'hide', label: t('friends.hidePost'), Icon: EyeOff, run: () => on.hide(post) },
            { key: 'mute', label: t('friends.muteName', { name }), Icon: BellOff, run: () => on.mute(post) },
            { key: 'report', label: t('friends.reportPost'), Icon: Flag, danger: true, run: () => on.report(post) },
          ]}
        />
      </header>
      {post.note && <p className="friend-post-note">{post.note}</p>}
      <PostCards post={post} onOpen={on.open} />
      {post.wants.length > 0 && (
        <p className="friend-post-wants">
          <Heart size={14} fill="currentColor" aria-hidden="true" />
          <span>{t('friends.onWishlist', { cards: wantsText(t, post.wants, locale) })}</span>
        </p>
      )}
      {!post.mine && <Reactions post={post} onReact={on.react} />}
      {post.reactions.length > 0 && <Reacted reactions={post.reactions} />}
    </article>
  );
}

export default memo(Post);
