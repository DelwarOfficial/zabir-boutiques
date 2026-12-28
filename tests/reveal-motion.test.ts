// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { bindRevealMotion } from '../src/scripts/reveal';

type Observer = { callback: IntersectionObserverCallback; observed: Element[] };

function installObservers(): Observer[] {
  const observers: Observer[] = [];
  vi.stubGlobal('IntersectionObserver', class {
    observed: Element[] = [];
    constructor(callback: IntersectionObserverCallback) { observers.push({ callback, observed: this.observed }); }
    observe(el: Element) { this.observed.push(el); }
    unobserve() {}
    disconnect() {}
  });
  return observers;
}

describe('scroll entrances', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-reveal-bound');
    document.documentElement.classList.remove('js-reveal');
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  });

  it('shows a part once it enters the viewport, staggered inside its group', () => {
    const observers = installObservers();
    document.body.innerHTML = `
      <div data-reveal-group><h1 data-reveal>Title</h1><p data-reveal>Lead</p><a data-reveal>Action</a></div>
      <figure data-reveal>Picture</figure>`;

    bindRevealMotion();

    const [title, lead, action] = [...document.querySelectorAll<HTMLElement>('[data-reveal-group] [data-reveal]')];
    expect(lead.style.getPropertyValue('--reveal-delay')).toBe('80ms');
    expect(action.style.getPropertyValue('--reveal-delay')).toBe('160ms');
    expect(document.documentElement.classList.contains('js-reveal')).toBe(true);

    const [hero] = observers;
    hero.callback([{ target: title, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(title.classList.contains('is-visible')).toBe(true);
    expect(lead.classList.contains('is-visible')).toBe(false);

    hero.callback([{ target: lead, isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(lead.classList.contains('is-visible')).toBe(false);
  });

  it('never hides anything when the visitor prefers reduced motion', () => {
    installObservers();
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    document.body.innerHTML = '<h1 data-reveal>Title</h1>';

    bindRevealMotion();

    expect(document.documentElement.classList.contains('js-reveal')).toBe(false);
    expect(document.querySelector('h1')?.classList.contains('is-visible')).toBe(false);
  });

  it('shows every part at once when the browser cannot observe intersections', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    document.body.innerHTML = '<h1 data-reveal>Title</h1><p data-reveal>Lead</p>';

    bindRevealMotion();

    expect([...document.querySelectorAll('[data-reveal]')].every((el) => el.classList.contains('is-visible'))).toBe(true);
  });
});
