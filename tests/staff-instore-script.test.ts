import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('staff in-store checkout browser script', () => {
  it('parses as JavaScript, because Astro does not transpile inline scripts', () => {
    const page = readFileSync('src/pages/staff/sales/instore.astro', 'utf8');
    const script = page.match(/<script is:inline>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Function(script!)).not.toThrow();
  });
});
