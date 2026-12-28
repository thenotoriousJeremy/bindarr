import { ask } from './ask.js';
import { ApiError, sendJson } from './request.js';
import { apiErrorText } from './apiError.js';
import { backupForUpload } from './backupUpload.js';
import { loadStoredUser } from './storedUser.js';
import { waiting } from './waiting.js';

// A full backup (GET /api/backup): the whole account and not a list of cards. Putting one
// back replaces what the account has, which is also how a collection moves between
// installs, a phone's included.

// The backup a file's text is, or null for anything else.
export function fullBackup(text) {
  try {
    const data = JSON.parse(text);
    return data?.format === 'bindarr-backup' ? data : null;
  } catch {
    return null;
  }
}

// Put it back, once the person has said so. `done` runs after.
export async function restoreBackup(backup, fileName, { t, showToast, done }) {
  if (!await ask({ title: t('settings.askRestore', { file: fileName }), text: t('settings.askRestoreText'), yes: t('trash.putBack') })) return;
  showToast(t('settings.restoring'));
  try {
    const { data } = await sendJson('/api/backup/restore', 'POST', { backup: backupForUpload(backup, loadStoredUser()?.role) });
    waiting.forgetAll();
    const restored = t('settings.restoreOk', { cards: data.cards, locations: data.locations, decks: data.decks });
    // An older backup's wishlist rows are wanted cards: they went on the Wishlist.
    showToast([
      restored,
      data.wishlisted > 0 && t('importer.doneWishlist', { count: data.wishlisted }),
      data.friends > 0 && t('friends.restored', { count: data.friends }),
      data.friends_kept && t('friends.restoreKept'),
      data.art_missing > 0 && t('settings.restoreArtMissing', { count: data.art_missing }),
    ].filter(Boolean).join(' · '));
    done();
  } catch (err) {
    console.error(err);
    showToast(t('settings.restoreFailed', { error: err instanceof ApiError ? apiErrorText(t, err.body, 'settings.unknownError') : err.message }), { error: true });
  }
}
