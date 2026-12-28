import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Bangla money-path copy (L6, Task 11)', () => {
  it('homepage hero promise is Bangla', () => {
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).toContain('অর্ডার করুন');
  });

  it('cart CTA is Bangla', () => {
    const cart = readFileSync('src/islands/CartContent.tsx', 'utf8');
    expect(cart).toContain('চেকআউট করুন');
  });

  it('checkout success + express flow is Bangla', () => {
    const island = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');
    expect(island).toContain('অর্ডার সফল!');
    expect(island).toContain('অর্ডার ট্র্যাক করুন');
    expect(island).toContain('আগে অর্ডার করেছেন?');
  });
});
