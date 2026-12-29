import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Every React island costs a download, so every one has to be reached: hydrated by a
 * page or a component, or imported by another island. Four were reached by nothing.
 */
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const walk = (dir: string, exts: RegExp, out: string[] = []): string[] => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name).replace(/\\/g, '/');
    if (e.isDirectory()) { if (e.name !== 'staff') walk(p, exts, out); }
    else if (exts.test(e.name)) out.push(p);
  }
  return out;
};
const source = Object.fromEntries(walk('src', /\.(ts|tsx|astro)$/).map((f) => [f, read(f)]));

describe('islands', () => {
  const islands = walk('src/islands', /\.tsx$/);

  it('every island is reached by a page, a component or another island', () => {
    expect(islands.length).toBeGreaterThan(0);
    for (const file of islands) {
      const name = file.replace(/^.*\//, '').replace(/\.tsx$/, '');
      const hydrated = new RegExp(`<${name}\\b[\\s\\S]{0,300}?client:(?:load|idle|visible|only|media)`);
      const imported = new RegExp(`\\b${name}\\b[^\\n]*from\\s*['"][^'"]*/${name}['"]`);
      const reachedBy = Object.entries(source).filter(([f, text]) => f !== file && (hydrated.test(text) || imported.test(text))).map(([f]) => f);
      expect(reachedBy.length, `${file} is reached by no page or island`).toBeGreaterThan(0);
    }
  });

  it('AddToCartButton has one appearance: the card button every page hydrates', () => {
    // A second, full-width look existed for a `variant="sticky"` that no page ever passed.
    expect(read('src/islands/AddToCartButton.tsx')).not.toMatch(/props\.variant\b|isSticky/);
  });
});
