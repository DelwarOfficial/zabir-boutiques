// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MetricCard } from '../src/components/staff/dashboard/MetricCard';

function relativeLuminance(hex: string): number {
  const channels = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function blendOn(fgHex: string, bgHex: string, alpha: number): string {
  const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const fg = rgb(fgHex);
  const bg = rgb(bgHex);
  return fg
    .map((v, i) => Math.round(alpha * v + (1 - alpha) * bg[i]).toString(16).padStart(2, '0'))
    .join('');
}

function themeToken(css: string, name: string): string {
  const match = css.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`));
  if (!match) throw new Error(`token ${name} not found in global.css`);
  return match[1].toLowerCase();
}

describe('staff dashboard MetricCard (dashboard-design skill KPI tile)', () => {
  it('renders the value as a paragraph, not a heading, with a monochrome icon', () => {
    const { container } = render(
      <MetricCard title="Today's orders" value={12} icon="orders" />
    );
    expect(screen.getByText('12').tagName).toBe('P');
    expect(container.querySelector('h1, h2, h3')).toBeNull();
    expect(container.querySelector('.min-w-0')).not.toBeNull();
    const icon = container.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows a neutral delta pill with screen-reader wording', () => {
    const { container } = render(
      <MetricCard
        title="Today's orders"
        value={12}
        icon="orders"
        delta={{ text: '+3 vs yesterday', direction: 'up', srText: 'Orders up 3 versus yesterday' }}
      />
    );
    expect(screen.getByText(/Orders up 3 versus yesterday/)).toBeInTheDocument();
    const pill = container.querySelector('.rounded-full.bg-surface-soft');
    expect(pill?.textContent).toContain('+3 vs yesterday');
  });

  it('shows a problem delta with icon, not colour alone', () => {
    const { container } = render(
      <MetricCard
        title="Revenue"
        icon="revenue"
        value="৳7.2K"
        valueTitle="৳7,200"
        delta={{ text: '-64% vs yesterday', direction: 'down', problem: true, srText: 'Revenue down 64 percent versus yesterday' }}
      />
    );
    expect(screen.getByText(/Revenue down 64 percent/)).toBeInTheDocument();
    const pill = container.querySelector('.bg-danger\\/10');
    expect(pill).not.toBeNull();
    expect(pill?.className).toContain('text-danger');
    expect(pill?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // Compact value carries the exact figure in its tooltip.
    expect(screen.getByTitle('৳7,200')).toBeInTheDocument();
  });

  it('shows a tiny-base baseline instead of a percent', () => {
    render(<MetricCard title="Revenue" icon="revenue" value="৳0" baseline="was ৳1,500" />);
    expect(screen.getByText('was ৳1,500')).toBeInTheDocument();
  });

  it('renders a breached oldest-age fact as a warm 44px action link', () => {
    render(
      <MetricCard
        title="Pending review"
        icon="pending"
        value={3}
        fact={{ text: 'oldest 3h', warm: true, href: '/staff/orders', actionLabel: 'Review' }}
      />
    );
    const link = screen.getByRole('link', { name: /oldest 3h/ });
    expect(link.getAttribute('href')).toBe('/staff/orders');
    expect(link.className).toContain('tap-44');
    expect(link.className).toContain('text-warning');
  });

  it('semantic utility tokens pass WCAG AA for small text on their own 10% tint', () => {
    const css = readFileSync(resolve('src/styles/global.css'), 'utf8');
    const lightBlock = css.split('/* ─── Semantic Design Tokens (Dark) ─── */')[0];
    const darkBlock = css.slice(css.indexOf('[data-theme="dark"]'));

    // Light mode: token text on token tint over white surface.
    for (const name of ['--color-success', '--color-warning', '--color-danger']) {
      const fg = themeToken(lightBlock, name);
      const tint = blendOn(fg, 'ffffff', 0.1);
      expect(contrastRatio(fg, tint), `${name} light`).toBeGreaterThanOrEqual(4.5);
    }
    // Dark mode: token text on token tint over the dark surface (#262320).
    for (const name of ['--color-success', '--color-warning', '--color-danger']) {
      const fg = themeToken(darkBlock, name);
      const tint = blendOn(fg, '262320', 0.1);
      expect(contrastRatio(fg, tint), `${name} dark`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
