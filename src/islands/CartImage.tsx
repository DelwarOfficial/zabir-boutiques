import { useState } from 'react';

// A cart line's picture. Seed products carry a path with no file behind it, so
// a missing picture is said in plain words instead of showing a broken image.
export function CartImage({ src, title, className = '' }: { src: string; title: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <div
        role="img"
        aria-label={`${title}: ছবি নেই`}
        lang="bn"
        className={`grid h-full w-full place-items-center bg-[var(--surface-soft)] p-1 text-center text-[13px] leading-tight text-[var(--ink-secondary)] ${className}`}
      >
        ছবি নেই
      </div>
    );
  }
  return <img src={src} alt="" onError={() => setFailed(true)} width="96" height="96" loading="lazy" decoding="async" className={`h-full w-full object-cover object-top ${className}`} />;
}
