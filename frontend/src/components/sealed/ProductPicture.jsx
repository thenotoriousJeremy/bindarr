import { useState } from 'react';
import { Gift, Package } from 'lucide-react';

// A product's picture, or a box (a pack) on a tint that stays the same for its set.
export default function ProductPicture({ purchase }) {
  const [failed, setFailed] = useState(false);
  const Icon = /pack/i.test(purchase.sealed_type || '') ? Gift : Package;
  const tint = [...String(purchase.set_name || purchase.product_name)].reduce((n, c) => n + c.charCodeAt(0), 0) % 4;
  return (
    <span className={`sealed-picture sealed-tint-${tint}`} aria-hidden="true">
      {purchase.image_url && !failed ? <img src={purchase.image_url} alt="" loading="lazy" onError={() => setFailed(true)} /> : <Icon size={22} />}
    </span>
  );
}
