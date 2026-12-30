import { useState } from 'react';
import { ImagePlus, Upload, Trash2, Share2 } from 'lucide-react';
import { artUrl, noteArtChanged, useCardArtIndex } from './cardArt.js';
import { issueUrl } from './repo';
import { useT } from './i18n';
import { isDeviceMode } from '../apiBase';
import { sendJson } from './request';
import { saveFile } from './saveFile';
import { collectionOf } from './sharedCollection';

// What the card panel's picture menu offers for supplying art the upstream APIs do
// not have, and for passing that art back so everyone else gets it too: entries for
// MenuButton, and a note where only an admin could add one.
//
// Two separate acts, deliberately. Uploading fixes the gap on THIS instance
// immediately and offline. Contributing is a second, explicit press that hands
// the user the file plus a prefilled issue — Bindarr never uploads anything
// anywhere on its own, and the user submits (or does not) on GitHub.

const MAX_BYTES = 8 * 1024 * 1024; // matches backend/src/cardArt.js

// Uploading and removing art is admin-only on the backend (the art is shown to
// every user on the instance), so members never get a button that can only 403.
// Read from the session App.jsx persists rather than threading `user` through
// every place that opens a card; App rewrites it on login and profile edits.
function isAdmin() {
  try {
    return JSON.parse(localStorage.getItem('bindarr_user') || 'null')?.role === 'admin';
  } catch {
    return false;
  }
}

// `mayEdit`: a custom card's creator may change its picture too (the server agrees).
export function useCardArt(card, { showToast, onChanged, mayEdit = false }) {
  const { t } = useT();
  const index = useCardArtIndex();
  const [busy, setBusy] = useState(false);

  const cardId = card.card_id || card.id;
  const hasProviderArt = !!card.image_url;
  // Uploaded art is decoded and stored by the server (sharp + disk), neither of
  // which device mode has.
  if (!cardId || isDeviceMode()) return { items: [] };

  const hasCustom = index.has(cardId);
  // Somebody helping with the collection adds a picture, and replaces none.
  const canEdit = isAdmin() || (mayEdit && !(collectionOf() && hasCustom));
  // A custom card is on this server only: its picture is no use upstream.
  const customCard = String(cardId).startsWith('custom-');
  // Contributing only downloads the public art and opens an issue, so members
  // keep it. With nothing to contribute and no edit rights, a card with no
  // picture says who can add one: silence reads as a removed feature.
  if (!canEdit && !hasCustom) return { items: [], note: hasProviderArt || customCard ? undefined : t('art.adminOnly') };

  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => onFile(input.files?.[0]);
    input.click();
  };

  const onFile = async (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return showToast?.(t('art.notAnImage'));
    if (file.size > MAX_BYTES) return showToast?.(t('art.tooLarge'));

    setBusy(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('read failed'));
        r.readAsDataURL(file);
      });
      await sendJson(`/api/card-art/${encodeURIComponent(cardId)}`, 'POST', { image: dataUrl });
      noteArtChanged(cardId, true);
      onChanged?.();
      showToast?.(t('friends.picture.saved'));
    } catch (err) {
      showToast?.(t('art.saveFailed', { error: err.body?.error || err.message }), { error: true });
    } finally {
      setBusy(false);
    }
  };

  const onRemove = async () => {
    setBusy(true);
    try {
      const { data } = await sendJson(`/api/card-art/${encodeURIComponent(cardId)}`, 'DELETE');
      // The card may still have art after this: deleting only drops this
      // instance's copy, and art contributed upstream lives in the image.
      noteArtChanged(cardId, !!data?.hasBundled);
      onChanged?.();
      showToast?.(t('friends.picture.removed'));
    } catch (err) {
      showToast?.(t('art.removeFailed', { error: err.body?.error || err.message }), { error: true });
    } finally {
      setBusy(false);
    }
  };

  // Hand over the normalized PNG the server produced (not the user's original —
  // that is what would be committed) and open the issue form beside it.
  const onContribute = async () => {
    setBusy(true);
    try {
      // eslint-disable-next-line no-restricted-syntax -- the answer is a picture
      const blob = await fetch(artUrl(cardId)).then(r => {
        if (!r.ok) throw new Error('art not found');
        return r.blob();
      });
      await saveFile(blob, `${cardId}.png`);

      const body = [
        t('art.issueIntro'),
        '',
        `- **Card id**: \`${cardId}\``,
        `- **Name**: ${card.name || ''}`,
        `- **Set**: ${card.set_name || ''} (${card.set_id || '?'})`,
        `- **Number**: ${card.number || ''}`,
        `- **Game**: ${card.game || ''}`,
        `- **Language**: ${card.language || ''}`,
        '',
        t('art.issueAttach', { file: `${cardId}.png` }),
        '',
        t('art.issueRights'),
      ].join('\n');

      window.open(issueUrl({
        labels: 'card-art',
        title: `[Card art] ${card.name || cardId}`,
        body,
      }), '_blank', 'noopener');
    } catch (err) {
      showToast?.(t('art.shareFailed', { error: err.message }), { error: true });
    } finally {
      setBusy(false);
    }
  };

  return {
    items: [
      canEdit && { key: 'art', label: t(hasCustom || hasProviderArt ? 'art.replace' : 'friends.picture.add'), Icon: hasCustom || hasProviderArt ? Upload : ImagePlus, onSelect: pick, disabled: busy },
      hasCustom && !customCard && { key: 'share', label: t('art.contribute'), Icon: Share2, onSelect: onContribute, disabled: busy },
      hasCustom && canEdit && { key: 'unart', label: t('art.remove'), Icon: Trash2, onSelect: onRemove, disabled: busy, danger: true },
    ].filter(Boolean),
  };
}
