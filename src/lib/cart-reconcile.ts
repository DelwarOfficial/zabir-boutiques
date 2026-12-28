/**
 * Server-cart reconciliation for /checkout [design F2/F3/F7]
 *
 * On load the checkout page must make the server cart (CartDO) the single
 * order-ready source without ever destructively overwriting it:
 * - server rows the client cannot vouch for (sentinel 'Unknown' title from
 *   enrichItems, or variants absent from the local cart) are REMOVED from the
 *   server cart, because /api/checkout charges exactly what the DO holds —
 *   leaving them in place dead-locks checkout behind VARIANT_UNAVAILABLE.
 * - when the server cart is EMPTY and the local cart has items, the local
 *   items are seeded server-side (per-item add — never replace_all).
 * - any other divergence is left alone: the server cart wins and is displayed.
 */

export type ReconcileLocalItem = { variantId: string; quantity: number };
export type ReconcileServerItem = { variantId: string; quantity: number; title?: string };

export type ReconcileResult = {
  unknownOnServer: string[];
  missingOnServer: Array<{ variantId: string; quantity: number }>;
};

export function reconcileCartState(local: ReconcileLocalItem[], server: ReconcileServerItem[]): ReconcileResult {
  const unknownOnServer: string[] = [];
  for (const item of server) {
    // The only reliable unorderable signal is the enrichItems sentinel: a
    // variant that no longer exists in D1 comes back with title 'Unknown'.
    // Local-cart absence is NOT unorderable (cross-device sync, purged
    // localStorage — design F3 makes the server cart the source of truth).
    if (item.title === 'Unknown') {
      unknownOnServer.push(item.variantId);
    }
  }

  const serverIds = new Set(server.map((item) => item.variantId));
  const missingOnServer = server.length === 0 ? local.map(({ variantId, quantity }) => ({ variantId, quantity })) : [];

  return { unknownOnServer, missingOnServer };
}

/** DO cart versions are non-negative integers; anything else means "unknown". */
export function captureCartVersion(data: { currentVersion?: number }): number | null {
  const v = data?.currentVersion;
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
