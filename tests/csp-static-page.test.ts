import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateStaticPageCSP } from '../src/lib/security/csp';

const SCRIPTHASH = "'sha256-5TszXBVHNBZ+It38ihZYc1/HX91ly/CMcEPUxfWI6Y0='";
const STYLEHASH = "'sha256-xIb/2yPT0S4g44yMvAUVmMdzGCMN+dYz4T9sD0CBHTA='";

describe('RT-11/RT-15: static-page CSP through the worker wrapper', () => {
  it('production policy is hash-only: every served inline script hash present, no nonce, no unsafe-inline', () => {
    const csp = generateStaticPageCSP(false, [SCRIPTHASH], [STYLEHASH]);
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src '))!;
    expect(scriptSrc).toContain(SCRIPTHASH);
    expect(scriptSrc).toContain("'unsafe-hashes'");
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'nonce-");
    expect(csp).not.toContain("'strict-dynamic'");
  });

  it('production policy keeps the Cloudflare insights beacon origin in script-src and connect-src', () => {
    const csp = generateStaticPageCSP(false, [SCRIPTHASH]);
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src '))!;
    const connectSrc = csp.split('; ').find((d) => d.startsWith('connect-src '))!;
    expect(scriptSrc).toContain('https://static.cloudflareinsights.com');
    expect(connectSrc).toContain('https://static.cloudflareinsights.com');
  });

  it('style-src in production has no unsafe-inline and includes served style hashes', () => {
    const csp = generateStaticPageCSP(false, [], [STYLEHASH]);
    const styleSrc = csp.split('; ').find((d) => d.startsWith('style-src '))!;
    expect(styleSrc).toContain(STYLEHASH);
    expect(styleSrc).not.toContain("'unsafe-inline'");
  });

  it('localDev keeps unsafe-inline so the dev server runs without hash bookkeeping', () => {
    const csp = generateStaticPageCSP(true, [SCRIPTHASH]);
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('locks the hardening directives that production pages must keep', () => {
    const csp = generateStaticPageCSP(false, [SCRIPTHASH]);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('img-src \'self\' https://cdn.zabirboutiques.com');
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('entry-cloudflare.ts wrapper attaches headers only when the Astro pipeline did not, using served-byte hashes', () => {
    const src = readFileSync(resolve('./src/entry-cloudflare.ts'), 'utf8');
    expect(src).toContain('response.headers.has("Content-Security-Policy")');
    expect(src).toContain('CSP_SERVED_SCRIPT_HASHES');
    expect(src).toContain('generateStaticPageCSP(false, scriptHashes, styleHashes)');
    expect(src).toContain('X-Frame-Options');
    expect(src).toContain('"X-Content-Type-Options", "nosniff"');
  });

  it('middleware unions served-byte hashes with source-scanned hashes (SSR pages are never prerendered)', () => {
    const src = readFileSync(resolve('./src/middleware.ts'), 'utf8');
    // Both sources must be present in a deduped union: served-only lists
    // miss every inline block on SSR staff pages (api-code regression),
    // while source-only lists can miss Astro-transformed bytes.
    expect(src).toContain('new Set([...CSP_SERVED_SCRIPT_HASHES, ...getCspScriptHashes()])');
    expect(src).toContain('new Set([...CSP_SERVED_STYLE_HASHES, ...getCspStyleHashes()])');
  });
});
