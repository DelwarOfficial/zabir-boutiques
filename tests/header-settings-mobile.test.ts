// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

it('phone settings update the dial link without replacing its compact icon', () => {
  document.body.innerHTML = `<a id="header-phone-link" aria-label="Call us"><svg></svg><span>Call</span></a>`;
  const source = readFileSync('src/components/shell/Header.astro', 'utf8');
  const scripts = [...source.matchAll(/<script is:inline>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  class SettingsRequest {
    responseText = JSON.stringify({ ok: true, settings: { 'store.phone': '+8801968551989' } });
    onload?: () => void;
    open() {}
    send() { this.onload?.(); }
  }
  vi.stubGlobal('XMLHttpRequest', SettingsRequest);
  try {
    const settings = scripts.find(s => s.includes('new XMLHttpRequest()'))!;
    new Function(settings)();
    const link = document.querySelector<HTMLAnchorElement>('#header-phone-link')!;
    expect(link.getAttribute('href')).toBe('tel:+8801968551989');
    expect(link.querySelector('svg')).not.toBeNull();
    expect(link.textContent).toBe('Call');
    expect(link.getAttribute('aria-label')).toBe('Call +8801968551989');
  } finally {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  }
});
