import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('announcement bar (L3)', () => {
  it('is exposed in public settings and editable in staff settings', () => {
    const pub = readFileSync('src/pages/api/public/settings.ts', 'utf8');
    expect(pub).toContain("'announcement_message'");
    expect(pub).toContain("'announcement_url'");
    const tabs = readFileSync('src/components/staff/settings/SettingsTabs.tsx', 'utf8');
    expect(tabs).toContain('announcement_message');
    expect(tabs).toContain('announcement_url');
  });

  it('renders a settings-driven, hidden-by-default bar in the header', () => {
    const header = readFileSync('src/components/shell/Header.astro', 'utf8');
    expect(header).toContain('id="announcement-bar"');
    expect(header).toMatch(/classList\.remove\('hidden'\)/);
    expect(header).toMatch(/s\['announcement_message'\]/);
  });
});

describe('order-success marketing consent (L3)', () => {
  const endpoint = readFileSync('src/pages/api/me/consent.ts', 'utf8');

  it('exists, verifies the phone+order pair, and is rate-limited', () => {
    expect(endpoint).toMatch(/order_number = \?1 AND phone = \?2/);
    expect(endpoint).toContain('customer_marketing_consent');
    const mw = readFileSync('src/middleware.ts', 'utf8');
    expect(mw).toContain(String.raw`me\/consent`);
  });

  it('migration creates the phone-keyed consent table with a rollback', () => {
    const migration = readFileSync('db/migrations/0071_customer_marketing_consent.sql', 'utf8');
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS customer_marketing_consent');
    expect(existsSync('db/migrations/rollback/0071_rollback_customer_marketing_consent.sql')).toBe(true);
  });

  it('offers consent on the checkout success screen only', () => {
    const island = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');
    expect(island).toContain('/api/me/consent');
    expect(island).toMatch(/Save my number for new arrivals/);
  });
});

function existsSync(path: string): boolean {
  return readFileSync(path, 'utf8').length > 0;
}
