import { useState, useEffect, useRef } from 'react';
import { productImageAttrs, PRODUCT_DETAIL_SIZES } from '../lib/image-resizing';

type Props = {
  imageUrls: string[];
  title: string;
};

export function ProductGallery({ imageUrls, title }: Props) {
  const [index, setIndex] = useState(0);
  const touchStartX = useRef(0);
  const touchEndX = useRef(0);

  function prev() {
    setIndex((prevIndex) => (prevIndex === 0 ? imageUrls.length - 1 : prevIndex - 1));
  }

  function next() {
    setIndex((prevIndex) => (prevIndex === imageUrls.length - 1 ? 0 : prevIndex + 1));
  }

  function handleTouchStart(e: React.TouchEvent) {
    touchStartX.current = e.changedTouches[0].screenX;
  }

  function handleTouchEnd(e: React.TouchEvent) {
    touchEndX.current = e.changedTouches[0].screenX;
    handleSwipe();
  }

  function handleSwipe() {
    const diff = touchStartX.current - touchEndX.current;
    if (diff > 50) {
      next();
    } else if (diff < -50) {
      prev();
    }
  }

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft') {
        prev();
      } else if (e.key === 'ArrowRight') {
        next();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [imageUrls]);

  if (!imageUrls || imageUrls.length === 0) return null;
  const image = productImageAttrs(imageUrls[index], 'detail', { sizes: PRODUCT_DETAIL_SIZES });

  return (
    <div className="flex flex-col gap-4">
      {/* Main Image viewer */}
      <div
        className="relative aspect-[4/5] overflow-hidden rounded-lg bg-[var(--surface-soft)]"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <img
          src={image.src}
          srcSet={image.srcset}
          sizes={image.sizes}
          width={image.width}
          height={image.height}
          fetchPriority={index === 0 ? "high" : "auto"}
          loading="eager"
          alt={`${title} - view ${index + 1}`}
          className="h-full w-full object-cover transition-opacity duration-300 select-none pointer-events-none"
        />

        {imageUrls.length > 1 && (
          <span
            aria-live="polite"
            aria-label={`Image ${index + 1} of ${imageUrls.length}`}
            className="absolute bottom-3 right-3 rounded-lg bg-[var(--ink)]/70 px-2.5 py-1 text-[13px] font-semibold tabular text-[var(--bg)]"
          >
            {index + 1} / {imageUrls.length}
          </span>
        )}

        {/* Carousel buttons */}
        {imageUrls.length > 1 && (
          <>
            <button
              type="button"
              onClick={prev}
              className="tap-44 absolute left-3 top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg)] p-2 text-[var(--ink)]"
              aria-label="Previous image"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path d="M15 19l-7-7 7-7"/></svg>
            </button>
            <button
              type="button"
              onClick={next}
              className="tap-44 absolute right-3 top-1/2 flex -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg)] p-2 text-[var(--ink)]"
              aria-label="Next image"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path d="M9 5l7 7-7 7"/></svg>
            </button>
          </>
        )}
      </div>

      {/* Thumbnails list */}
      {imageUrls.length > 1 && (
        <div className="flex gap-2 overflow-x-auto scrollbar-none pb-1" role="tablist">
          {imageUrls.map((url, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={index === i}
              onClick={() => setIndex(i)}
              className={`tap-44 h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 transition-[border-color,opacity] cursor-pointer ${
                index === i
                  ? 'border-[var(--brand)]'
                  : 'border-[var(--line)] opacity-75 hover:opacity-100'
              }`}
              aria-label={`Show view ${i + 1}`}
            >
              <img src={url} alt="" className="h-full w-full object-cover select-none pointer-events-none" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
