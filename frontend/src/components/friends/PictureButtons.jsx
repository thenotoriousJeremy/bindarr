import { useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { sendJson } from '../../utils/request';
import { useT } from '../../utils/i18n';
import { squarePicture } from '../../utils/squarePicture';

// Choosing one's own picture, and taking it away again. `act` does something and reads the
// overview again (Friends.jsx).
export default function PictureButtons({ picture, act, showToast }) {
  const { t } = useT();
  const field = useRef(null);
  const [busy, setBusy] = useState(false);

  const choose = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const image = await squarePicture(file).catch(() => null);
      if (!image) showToast(t('friends.picture.unreadable'), { error: true });
      else await act(() => sendJson('/api/friends/picture', 'PUT', { image }), 'friends.picture.saved');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => field.current.click()}>
        <ImagePlus size={16} aria-hidden="true" /> {t(picture ? 'friends.picture.change' : 'friends.picture.add')}
      </button>
      <input
        ref={field} type="file" accept="image/*" hidden
        onChange={(e) => { const [file] = e.target.files; e.target.value = ''; choose(file); }}
      />
      {picture && (
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act(() => sendJson('/api/friends/picture', 'DELETE'), 'friends.picture.removed')}>
          {t('common.remove')}
        </button>
      )}
    </>
  );
}
