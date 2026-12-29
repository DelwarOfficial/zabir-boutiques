import { useState } from 'react';
import { collectionPhotoForSeed } from '../data/storefront-photos';
import { productImageAttrs } from '../lib/image-resizing';

// A cart line's picture. Seed products carry a path with no file behind it, so
// a missing picture is said in plain words instead of showing a broken image.
// The cart hands over a photo's storage key, not an address: a product without
// a photo of its own shows its collection photo, any other shows its address.
export function CartImage({ src, title, className = '' }: { src: string; title: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={`${title}: No photo`}
        lang="en"
        className={`grid h-full w-full place-items-center bg-[var(--surface-soft)] p-1 text-center text-[13px] leading-tight text-[var(--ink-secondary)] ${className}`}
      >
        No photo
      </div>
    );
  }
  const photo = collectionPhotoForSeed(src);
  const address = photo ? photo.src : productImageAttrs(src, 'thumbnail').src;
  return <img src={address} alt="" onError={() => setFailed(true)} width="96" height="96" loading="lazy" decoding="async" className={`h-full w-full object-cover object-top ${className}`} />;
}
