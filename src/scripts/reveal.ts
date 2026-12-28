/**
 * Scroll entrances: a part rises once when its section enters the viewport.
 *
 * Parts carry `data-reveal`; inside a `[data-reveal-group]` they follow each
 * other by 80ms (heading, then text, then picture). Nothing is hidden unless
 * this script runs, parts already on screen are shown before first paint, a
 * browser without IntersectionObserver shows everything, and reduced motion
 * leaves the page still.
 */

const STEP_MS = 80;
const MAX_STEPS = 8;

export function bindRevealMotion(doc: Document = document): void {
  const root = doc.documentElement;
  if (root.dataset.revealBound) return;
  root.dataset.revealBound = '1';

  const parts = [...doc.querySelectorAll<HTMLElement>('[data-reveal]')];
  if (!parts.length) return;

  const reduceMotion = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (reduceMotion) return;

  for (const group of doc.querySelectorAll<HTMLElement>('[data-reveal-group]')) {
    [...group.querySelectorAll<HTMLElement>('[data-reveal]')].forEach((part, index) => {
      part.style.setProperty('--reveal-delay', `${Math.min(index, MAX_STEPS) * STEP_MS}ms`);
    });
  }

  const show = (part: HTMLElement) => part.classList.add('is-visible');

  if (typeof IntersectionObserver === 'undefined') {
    parts.forEach(show);
    return;
  }

  root.classList.add('js-reveal');
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        show(entry.target as HTMLElement);
        observer.unobserve(entry.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
  );

  const viewHeight = doc.defaultView?.innerHeight ?? 0;
  for (const part of parts) {
    const rect = part.getBoundingClientRect();
    // Already on screen at bind time: show at once so nothing flashes.
    if (rect.top < viewHeight * 0.92 && rect.bottom > 0) show(part);
    else observer.observe(part);
  }
}
