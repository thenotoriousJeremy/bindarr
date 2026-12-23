import { useState } from 'react';
import AddCardDialog from './AddCardDialog';
import CustomCardForm from './CustomCardForm';

// "Create a custom card": the form for it, and then the usual one that puts it in the
// collection. `name` is what was looked for and not found.
export default function NewCustomCard({ name = '', onClose, onChanged, showToast }) {
  const [made, setMade] = useState(null);
  if (made) return <AddCardDialog card={{ ...made, game: 'custom' }} onClose={onClose} onAdded={onChanged} onUndone={onChanged} showToast={showToast} />;
  return (
    <CustomCardForm initial={{ name }} showToast={showToast} onClose={onClose}
      onSaved={(card, { another }) => { onChanged(); if (!another) setMade(card); }} />
  );
}
