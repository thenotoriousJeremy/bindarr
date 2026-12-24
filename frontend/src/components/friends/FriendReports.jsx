import { Flag } from 'lucide-react';
import { useApi } from '../../utils/useApi';
import { sendJson } from '../../utils/request';
import { apiErrorText } from '../../utils/apiError';
import { useT } from '../../utils/i18n';
import { fillParts } from '../../utils/translate';
import { cardName, momentText, showable } from '../../utils/friendsView';
import { Sentence } from './parts';
import './friends.css';

// Posts that members reported, for the server's admins (Admin). Nothing at all is drawn
// while there are none, which is also what a server without Friends answers.
export default function FriendReports({ showToast }) {
  const { t, locale } = useT();
  const { data, mutate } = useApi('/api/friends/reports');
  if (!Array.isArray(data) || !data.length) return null;

  const done = async (report) => {
    try {
      await sendJson(`/api/friends/reports/${report.id}`, 'DELETE');
      mutate(now => now.filter(other => other.id !== report.id));
    } catch (err) {
      showToast(apiErrorText(t, err.body, 'friends.errAction'), { error: true });
    }
  };

  return (
    <section className="glass-panel friend-reports">
      <h3><Flag size={18} aria-hidden="true" /> {t('friends.reports')}</h3>
      <p className="friend-hint">{t('friends.reportsHint')}</p>
      <ul className="friend-rows">
        {data.map(report => (
          <li key={report.id} className="friend-row">
            <div className="friend-row-who">
              <div>{fillParts(t('friends.reportedBy'), { member: <strong key="member">{report.username}</strong>, friend: <strong key="friend">{report.friend_name}</strong> })}</div>
              <div className="friend-row-status">
                <span>{momentText(report.created_at, locale)}</span>
                <span>{report.friend_address || t('friends.contact.here')}</span>
              </div>
              {report.reason && <blockquote>{report.reason}</blockquote>}
              {report.post?.note && <p>{t('friends.reportNote')} {`"${report.post.note}"`}</p>}
              {report.post && (
                <p className="friend-hint">
                  <Sentence post={{ ...report.post, name: report.friend_name }} /> {showable(report.post.cards).map(cardName).join(', ')}
                </p>
              )}
            </div>
            <button type="button" className="btn btn-secondary" onClick={() => done(report)}>{t('friends.reportDone')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
