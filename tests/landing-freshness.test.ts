import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('landing freshness (L4, Task 10)', () => {
  it('featured endpoint: latest published, edge-cached', () => {
    const endpoint = readFileSync('src/pages/api/public/featured.ts', 'utf8');
    expect(endpoint).toMatch(/status = 'published'/);
    expect(endpoint).toContain('LIMIT 8');
    expect(endpoint).toContain('s-maxage=300');
    expect(endpoint).toContain('stale-while-revalidate=600');
  });

  it('homepage featured strip hydrates client-side over the prerendered fallback', () => {
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).toContain('id="featured-grid"');
    expect(home).toContain('/api/public/featured');
    expect(home).toMatch(/Prerendered fallback|prerendered fallback/i);
  });
});
