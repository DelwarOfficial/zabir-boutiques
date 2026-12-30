/**
 * Guard: no inline event-handler attributes in staff Astro pages.
 *
 * The staff CSP (script-src 'self' 'nonce-…' hashes, no 'unsafe-hashes')
 * silently blocks onclick/onchange/etc. attributes — buttons with them
 * do nothing in production while looking fine in dev. This bit
 * /staff/api-code, /staff/products (AI buttons) and /staff/sales/pos-history
 * (range select). Bind via addEventListener in a nonce'd is:inline script
 * instead (the login-page pattern).
 *
 * The regex targets literal quoted handler attributes (onclick="…").
 * Function-prop attributes (onclick={fn} in components) and JS property
 * assignments (el.onclick = …) inside scripts are not matched — but
 * .astro component props carrying functions to DOM elements are dropped
 * by Astro anyway; grep those manually when added.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const HANDLER_ATTR_RE = /\bon(click|submit|change|input|keyup|keydown|mousedown|mouseup|mouseover|focus|blur)\s*=\s*["']/;

function astroFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...astroFiles(p));
    else if (entry.name.endsWith('.astro')) out.push(p);
  }
  return out;
}

describe('staff pages ship no inline event-handler attributes', () => {
  it('no on*="…" attributes under src/pages/staff or src/components (CSP blocks them all)', () => {
    const offenders: string[] = [];
    for (const dir of [resolve('./src/pages/staff'), resolve('./src/components')]) {
      for (const file of astroFiles(dir)) {
        const src = readFileSync(file, 'utf8');
        const lines = src.split('\n');
        lines.forEach((line, i) => {
          if (HANDLER_ATTR_RE.test(line)) offenders.push(`${file.replace(resolve('.'), '')}:${i + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('print/label HTML generators use nonce\'d style/script and no inline handlers', () => {
    // Generated HTML can't be hash-listed (dynamic content), so its
    // <style>/<script> must carry the per-request nonce, and clicks must
    // bind via addEventListener — inline on* attributes are CSP-blocked.
    const generators = [
      'src/lib/integrations/courier/steadfast.ts',
      'src/lib/integrations/courier/pathao.ts',
      'src/lib/integrations/courier/redx.ts',
      'src/pages/api/staff/orders/labels.ts',
      'src/pages/api/staff/orders/[id]/label.ts',
      'src/pages/api/staff/invoices/[id]/print.ts',
    ];
    for (const file of generators) {
      const src = readFileSync(resolve(file), 'utf8')
        .split('\n')
        .filter((line) => !line.trim().startsWith('//'))
        .join('\n');
      expect(src, file).not.toMatch(/\son\w+\s*=\s*"/);
      expect(src, file).not.toMatch(/<script>/);
      expect(src, file).not.toMatch(/<style>/);
      expect(src, file).toContain('nonce=');
    }
  });
});
