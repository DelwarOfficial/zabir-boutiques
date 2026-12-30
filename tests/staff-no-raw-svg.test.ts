/**
 * Guard: staff UI icons come from the registry (Icon.astro), never from
 * hand-written inline SVG. The Icon component itself is the single place
 * allowed to emit <svg> in staff Astro markup; React islands use
 * lucide-react imports. Hand-drawn one-offs drift in stroke/weight and
 * bypass the semantic naming the sidebar/badges rely on.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ICON_COMPONENT = resolve('./src/components/staff/ui/Icon.astro');

function astroFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...astroFiles(p));
    else if (entry.name.endsWith('.astro')) out.push(p);
  }
  return out;
}

describe('staff icons come from the registry', () => {
  it('no raw <svg in staff pages/components except the Icon component', () => {
    const offenders: string[] = [];
    for (const dir of [resolve('./src/pages/staff'), resolve('./src/components/staff')]) {
      for (const file of astroFiles(dir)) {
        if (file === ICON_COMPONENT) continue;
        const lines = readFileSync(file, 'utf8').split('\n');
        lines.forEach((line, i) => {
          const trimmed = line.trim();
          if (trimmed.startsWith('//') || trimmed.startsWith('<!--')) return;
          if (line.includes('<svg')) {
            offenders.push(`${file.replace(resolve('.'), '')}:${i + 1}: ${trimmed.slice(0, 110)}`);
          }
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});
