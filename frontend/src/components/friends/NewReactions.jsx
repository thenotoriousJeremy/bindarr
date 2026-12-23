import { useState } from 'react';
import { useT } from '../../utils/i18n';
import { Reacted } from './Post';
import { Ago, Sentence } from './parts';

const FEW = 3;

// Who reacted to one's own posts since last time, at the top of the feed: the posts
// themselves can be a long way down by now. Each opens from here.
export default function NewReactions({ posts, onOpen }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  return (
    <section className="friend-post">
      <h3 className="friend-group">{t('friends.newReactions')}</h3>
      <ul className="friend-news">
        {(all ? posts : posts.slice(0, FEW)).map(post => (
          <li key={post.id}>
            <Reacted reactions={post.reactions} />
            <div className="friend-post-when">
              <button type="button" className="friend-link" onClick={() => onOpen(post)}><Sentence post={post} /></button> <Ago at={post.at} />
            </div>
          </li>
        ))}
      </ul>
      {!all && posts.length > FEW && <button type="button" className="btn btn-secondary friend-older" onClick={() => setAll(true)}>{t('transfer.loadMore')}</button>}
    </section>
  );
}
