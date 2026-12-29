import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { canonicalUrl } from '../src/lib/canonical-url';
import { blogUrls, generateSitemap } from '../src/lib/maintenance/sitemap';

const SITE = 'https://zabirboutiques.com';

// Only the edges are faked (D1 and R2); the XML is built by the real code.
const fakeDb = () => ({
  prepare: () => ({
    all: async () => ({ results: [{ slug: 'bin-sayed-three-piece', updated_at: '2026-12-01 00:00:00' }] }),
    bind: () => ({ run: async () => ({ success: true }) }),
  }),
}) as unknown as D1Database;

describe('the one address of a page', () => {
  it('has no trailing slash, which is how every link and the sitemap write it', () => {
    expect(canonicalUrl('/blog/cotton-saree-care/', SITE)).toBe(`${SITE}/blog/cotton-saree-care`);
    expect(canonicalUrl('/size-guide/', SITE)).toBe(`${SITE}/size-guide`);
    expect(canonicalUrl('/about', SITE)).toBe(`${SITE}/about`);
    expect(canonicalUrl('/', SITE)).toBe(`${SITE}/`);
  });

  it('is what the layout puts in the canonical link and in og:url', () => {
    const layout = readFileSync('src/layouts/RootLayout.astro', 'utf8');
    expect(layout).toMatch(/const canonicalUrl = toCanonicalUrl\(Astro\.url\.pathname,\s*Astro\.site\?\.origin \?\? "https:\/\/zabirboutiques\.com"\)/);
  });

  it('is what the sitemap lists, so a search engine is sent to the address the page names', async () => {
    const put: { key: string; body: string }[] = [];
    const media = { put: async (key: string, body: string) => { put.push({ key, body }); } } as unknown as R2Bucket;
    await generateSitemap(fakeDb(), media);
    const listed = [...put[0].body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(listed.length).toBeGreaterThan(1);
    for (const loc of listed) expect(loc, loc).toBe(canonicalUrl(new URL(loc).pathname, SITE));
    for (const line of blogUrls(SITE)) {
      const loc = line.match(/<loc>([^<]+)<\/loc>/)![1];
      expect(loc, loc).toBe(canonicalUrl(new URL(loc).pathname, SITE));
    }
  });
});
