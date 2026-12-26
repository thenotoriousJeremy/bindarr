import { useState } from 'react';
import { quantityFrom } from '../utils/quantity';

// How many, from 1 to `max`. Whatever is typed stays in the box until it is left, so it can
// be emptied and typed again; `onChange` always gets a number in range, so what is saved is
// right even if the box was never left.
export default function QuantityInput({ value, max, onChange, ...props }) {
  const [draft, setDraft] = useState(null); // the text while being typed
  return (
    <input
      type="number" inputMode="numeric" className="input-control" min="1" max={max}
      {...props}
      value={draft ?? value}
      onChange={(e) => { setDraft(e.target.value); onChange(quantityFrom(e.target.value, max)); }}
      onBlur={() => setDraft(null)}
    />
  );
}
