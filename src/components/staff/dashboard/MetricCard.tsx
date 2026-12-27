import React from 'react';
import {
  AlertTriangle,
  Banknote,
  ClipboardCheck,
  Clock,
  Package,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

type MetricIcon = 'revenue' | 'orders' | 'pending' | 'packing';

const ICONS: Record<MetricIcon, React.ComponentType<{ size?: number; strokeWidth?: number; 'aria-hidden'?: boolean | 'true' }>> = {
  revenue: Banknote,
  orders: ShoppingBag,
  pending: ClipboardCheck,
  packing: Package,
};

interface MetricCardProps {
  title: string;
  value: string | number;
  /** Exact value shown as tooltip when `value` is compact. */
  valueTitle?: string;
  icon?: MetricIcon;
  /** One-word-baseline delta, e.g. "▼ 25% vs yesterday" (text passed in full). */
  delta?: {
    text: string;
    direction?: 'up' | 'down' | 'flat';
    /** Meaning-coloured problem state (warm/red), never colour alone. */
    problem?: boolean;
    /** Screen-reader wording; visible text is then aria-hidden. */
    srText?: string;
  };
  /** Tiny-base fallback shown instead of a percent, e.g. "was ৳1,500". */
  baseline?: string;
  /** Secondary fact, e.g. oldest queue item age; warm + linked on breach. */
  fact?: { text: string; warm?: boolean; href?: string; actionLabel?: string };
}

export const MetricCard: React.FC<MetricCardProps> = ({
  title,
  value,
  valueTitle,
  icon,
  delta,
  baseline,
  fact,
}) => {
  const Icon = icon ? ICONS[icon] : null;
  const DeltaIcon = delta?.problem
    ? AlertTriangle
    : delta?.direction === 'down'
      ? TrendingDown
      : delta?.direction === 'up'
        ? TrendingUp
        : null;

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="m-0 text-sm font-medium text-muted">{title}</p>
        {Icon && (
          <span className="shrink-0 rounded-lg bg-surface-soft p-2 text-muted">
            <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
          </span>
        )}
      </div>
      <p
        title={valueTitle}
        className="m-0 mt-1 break-words text-3xl font-semibold tracking-tight tabular-nums text-ink"
      >
        {value}
      </p>
      {(delta || baseline || fact) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
          {delta && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                delta.problem ? 'bg-danger/10 text-danger' : 'bg-surface-soft text-muted'
              }`}
            >
              {DeltaIcon && <DeltaIcon size={12} strokeWidth={1.5} aria-hidden="true" />}
              {delta.srText ? (
                <>
                  <span className="sr-only">{delta.srText}</span>
                  <span aria-hidden="true">{delta.text}</span>
                </>
              ) : (
                delta.text
              )}
            </span>
          )}
          {baseline && <span className="text-xs tabular-nums text-muted">{baseline}</span>}
          {fact &&
            (fact.warm && fact.href ? (
              <a
                href={fact.href}
                className="tap-44 inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-warning no-underline hover:underline"
              >
                <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
                {fact.text}
                {fact.actionLabel ? ` · ${fact.actionLabel}` : ''}
              </a>
            ) : (
              <span
                className={`inline-flex items-center gap-1 text-xs tabular-nums ${
                  fact.warm ? 'font-semibold text-warning' : 'text-muted'
                }`}
              >
                <Clock size={12} strokeWidth={1.5} aria-hidden="true" />
                {fact.text}
              </span>
            ))}
        </div>
      )}
    </div>
  );
};
