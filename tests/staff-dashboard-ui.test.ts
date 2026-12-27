import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

function read(path: string): string {
  return readFileSync(resolve(path), 'utf8');
}

function walkTsx(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return walkTsx(full);
    return full.endsWith('.tsx') ? [full] : [];
  });
}

describe('staff dashboard shell polish', () => {
  it('dashboard shell files no longer contain visible mojibake strings', () => {
    const files = [
      'src/pages/staff/index.astro',
      'src/layouts/StaffLayout.astro',
      'src/components/staff/layout/Navbar.astro',
      'src/components/staff/dashboard/MetricCard.tsx',
    ];
    for (const file of files) {
      const src = read(file);
      expect(src).not.toMatch(/Â·|à§³|â†’|â€¦|â€”/);
    }
  });

  it('uses one active staff shell and removes stale StaffShell layout', () => {
    expect(existsSync(resolve('src/layouts/StaffShell.astro'))).toBe(false);
    expect(read('src/layouts/StaffLayout.astro')).toContain('Navbar');
  });

  it('uses non-blocking toast UX in StaffLayout instead of alert-driven form handling', () => {
    const src = read('src/layouts/StaffLayout.astro');
    expect(src).toContain("import '@/scripts/staff-shell';");
    expect(src).not.toContain('alert(');
    expect(read('src/scripts/staff-shell.ts')).toContain('window.showToast');
    expect(read('src/scripts/staff-shell.ts')).toContain('staff:form-success');
    expect(read('src/scripts/staff-shell.ts')).toContain("form.dataset.reloadOnSuccess === 'true'");
  });

  it('replaces fake navbar search input with real staff search navigation', () => {
    const src = read('src/components/staff/layout/Navbar.astro');
    expect(src).toContain('/staff/support/search');
    expect(src).toContain('Support search');
    expect(src).not.toContain('type="search"');
  });

  it('staff TSX components avoid React-invalid SVG kebab-case props', () => {
    const files = [
      ...walkTsx(resolve('src/components/staff')),
      ...walkTsx(resolve('src/islands/staff')),
    ];
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/stroke-width|stroke-linecap|stroke-linejoin/);
    }
  });

  it('dashboard a11y fixes: alert banner, touch targets, table semantics, safe status text', () => {
    const src = read('src/pages/staff/index.astro');

    // DB error banner announces itself and uses semantic danger tokens.
    expect(src).toContain('role="alert"');
    expect(src).toContain('border-danger bg-danger/10');
    expect(src).toContain('text-danger');
    expect(src).not.toContain('bg-red-100');

    // Wordless redesign: no greeting eyebrow / footer sentences on screen
    // (the audit note is icon + sr-only text now).
    expect(src).not.toContain('text-[11px]');
    expect(src).not.toContain('{greeting}');
    expect(src).not.toContain('All staff actions are audited. Use left navigation');
    expect(src).toContain('<span class="sr-only">All staff actions are audited</span>');

    // Monitor-grid data: yesterday same-elapsed baseline + oldest-queue ages.
    expect(src).toContain('created_at >= ? AND created_at < ?');
    expect(src.match(/SELECT MIN\(created_at\)/g)).toHaveLength(2);
    expect(src).toContain('vs yesterday');
    expect(src).toContain('<Card title="Fraud flags">');
    expect(src).toContain('<Card title="Low stock">');
    expect(src).toContain('0 flagged');
    // Recent-orders share bars (3px track along the row edge).
    expect(src).toContain('shareOf(order.total_paisa)');
    expect(src).toContain('h-[3px]');

    // Desktop recent-orders table is a real data table.
    expect(src).toContain('<caption class="sr-only">Recent orders</caption>');
    expect(src.match(/<th scope="col"/g)).toHaveLength(5);

    // Status text is crash-proof in both mobile and desktop branches.
    expect(src.match(/String\(order\.status \?\? ""\)\.replace/g)).toHaveLength(2);
    expect(src).not.toContain('order.status.replace');

    // "View all" is a 44px target with an SVG arrow, not a text arrow.
    expect(src).toContain('press tap-44 inline-flex items-center gap-1 text-sm font-bold text-brand');
    expect(src).not.toContain('View all ->');
    expect(src).toContain('aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14m-6-6 6 6-6 6"');

    // Desktop order links and flagged-order links are 44px no-wrap targets
    // (the quick-action pills are already tap-44).
    expect(src).toContain('tap-44 inline-flex items-center whitespace-nowrap font-bold text-brand no-underline');
    expect(src).toContain('tap-44 inline-flex shrink-0 items-center whitespace-nowrap font-bold text-brand no-underline');
  });

  it('staff shell components avoid inline scripts and inline style attributes that fight CSP', () => {
    const shellFiles = [
      'src/layouts/StaffLayout.astro',
      'src/components/staff/layout/Navbar.astro',
      'src/components/staff/layout/Sidebar.astro',
      'src/components/primitives/Toast.astro',
    ];

    for (const file of shellFiles) {
      const src = read(file);
      expect(src, file).not.toContain('is:inline');
      expect(src, file).not.toMatch(/style=/);
    }
  });
});
