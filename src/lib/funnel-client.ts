/**
 * Funnel event client (C4) — fire-and-forget conversion events into the
 * existing Analytics Engine pipeline via /api/analytics/vitals. No PII:
 * only the event name, the amount in taka, and the current page path.
 */

export type FunnelEvent = 'add_to_cart' | 'begin_checkout' | 'purchase';

export function trackFunnel(name: FunnelEvent, valueTaka: number): void {
  if (typeof window === 'undefined') return;
  const payload = JSON.stringify({
    name,
    value: Number.isFinite(valueTaka) && valueTaka > 0 ? Math.round(valueTaka) : 0,
    page: window.location?.pathname ?? 'unknown',
  });
  try {
    // keepalive fetch only: navigator.sendBeacon is avoided because test
    // DOMs (happy-dom) implement it with an unawaited internal fetch whose
    // rejection escapes our control and fails suites.
    void fetch('/api/analytics/vitals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {
      // analytics must never break the purchase path
    });
  } catch {
    // analytics must never break the purchase path
  }
}
