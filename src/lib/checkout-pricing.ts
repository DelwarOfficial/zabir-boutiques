/**
 * Checkout Authoritative Pricing [v6.8B Security Patch]
 *
 * Closes Issue #2 (checkout price tampering): the server NEVER trusts
 * client-supplied money fields. All prices come from D1 (source of truth).
 *
 * Money is always INTEGER paisa. No floating point.
 */
import { assertPaisa, multiplyPaisa, addPaisa, type Paisa } from './money';
import { DELIVERY_CHARGE_PAISA } from './delivery-charges';

export type CheckoutCartItem = {
  variantId: string;
  qty: number;
  reservationId?: string;
};

const MAX_CART_LINE_ITEMS = 10;

export type ParsedCheckoutCart = {
  items: CheckoutCartItem[];
  shippingZone: string | undefined;
  note: string | undefined;
  couponCode: string;
  paymentMethod: 'cod' | 'uddoktapay' | 'partial_prepay' | 'in_store';
};

/**
 * Strict checkout payload parse (Master Plan §6.1 step 3).
 * Extracts ONLY variant_id + quantity from cart lines. All client
 * money fields are ignored by design.
 */
export function parseCheckoutCart(body: Record<string, unknown>): ParsedCheckoutCart | { error: string; code: string } {
  const rawItems: Array<{ variant_id?: string; variantId?: string; quantity?: number; qty?: number }> =
    Array.isArray(body.cart) ? body.cart : (Array.isArray(body.items) ? body.items : []);

  if (!rawItems.length) {
    return { error: 'Cart is empty.', code: 'EMPTY_CART' };
  }
  if (rawItems.length > MAX_CART_LINE_ITEMS) {
    return { error: 'Please place a smaller order.', code: 'CART_TOO_LARGE' };
  }

  const items: CheckoutCartItem[] = rawItems.map((item) => ({
    variantId: (item.variant_id ?? item.variantId ?? '').toString(),
    qty: Number(item.quantity ?? item.qty ?? 0),
  }));

  if (items.some((item) => !item.variantId)) {
    return { error: 'Cart contains an invalid item.', code: 'INVALID_CART' };
  }
  if (items.some((item) => !Number.isSafeInteger(item.qty) || item.qty < 1)) {
    return { error: 'Each item needs a valid quantity.', code: 'INVALID_QUANTITY' };
  }

  const paymentRaw = (body.payment_method ?? 'cod').toString();
  // RT-06: 'in_store' is a staff-only exemption (no prepayment/COD limits).
  // The public parser must reject it outright instead of downgrading or
  // honouring it — staff order creation branches on channel separately.
  if (paymentRaw === 'in_store') {
    return { error: 'Invalid payment method.', code: 'INVALID_PAYMENT_METHOD' };
  }
  const paymentMethod =
    paymentRaw === 'uddoktapay' || paymentRaw === 'partial_prepay'
      ? paymentRaw
      : 'cod';

  const couponCode = typeof body.coupon_code === 'string' ? body.coupon_code.trim() : '';

  return {
    items,
    shippingZone: typeof body.shipping_zone === 'string' ? body.shipping_zone : undefined,
    note: typeof body.note === 'string' ? body.note : undefined,
    couponCode,
    paymentMethod,
  };
}

export type VariantSnapshot = {
  variant_id: string;
  product_id: string;
  product_name: string;
  size: string | null;
  color: string | null;
  sku: string;
  price_paisa: number;
};

type VariantSnapshotRow = {
  variant_id: string;
  product_id: string;
  product_name: string;
  size: string | null;
  color: string | null;
  sku: string;
  price_paisa: number | null;
};

const MAX_CART_ITEMS = 10;

/**
 * Load authoritative variant + product data from D1 in a single SELECT.
 * - Only published products and non-deleted variants are eligible.
 * - Variant price_paisa may be NULL in schema; it falls back to the product price.
 * - Validates each loaded price is a non-negative integer.
 *
 * Throws:
 * - INVALID_CART_SIZE        when 0 or > MAX_CART_ITEMS unique variant ids
 * - INVALID_DB_PRICE:<id>    when a loaded price is not a non-negative integer
 */
export async function loadVariantSnapshots(
  db: D1Database,
  items: CheckoutCartItem[]
): Promise<Map<string, VariantSnapshot>> {
  const uniqueIds = [...new Set(items.map((item) => item.variantId).filter(Boolean))];

  if (uniqueIds.length === 0 || uniqueIds.length > MAX_CART_ITEMS) {
    throw new Error('INVALID_CART_SIZE');
  }

  const placeholders = uniqueIds.map((_, index) => `?${index + 1}`).join(', ');
  const rows = await db.prepare(
    `SELECT v.id AS variant_id,
            v.product_id AS product_id,
            p.name AS product_name,
            v.size AS size,
            v.color AS color,
            v.sku AS sku,
            COALESCE(v.price_paisa, p.price_paisa) AS price_paisa
     FROM product_variants v
     JOIN products p ON p.id = v.product_id
     WHERE v.id IN (${placeholders})
       AND v.is_deleted = 0
       AND p.status = 'published'`
  ).bind(...uniqueIds).all<VariantSnapshotRow>();

  const snapshots = new Map<string, VariantSnapshot>();
  for (const row of rows.results ?? []) {
    const price = row.price_paisa;
    if (price == null || !Number.isSafeInteger(price) || price < 0) {
      throw new Error(`INVALID_DB_PRICE:${row.variant_id}`);
    }
    snapshots.set(row.variant_id, {
      variant_id: row.variant_id,
      product_id: row.product_id,
      product_name: row.product_name,
      size: row.size,
      color: row.color,
      sku: row.sku,
      price_paisa: price
    });
  }

  return snapshots;
}

/**
 * Compute the authoritative subtotal purely from D1 snapshot prices.
 *
 * Throws:
 * - VARIANT_NOT_FOUND:<id>   when a cart item has no matching snapshot
 * - INVALID_QTY              when a quantity is not a positive integer
 */
export function calculateAuthoritativeSubtotal(
  items: CheckoutCartItem[],
  snapshots: Map<string, VariantSnapshot>
): Paisa {
  const lineTotals = items.map((item) => {
    const snapshot = snapshots.get(item.variantId);
    if (!snapshot) throw new Error(`VARIANT_NOT_FOUND:${item.variantId}`);
    if (!Number.isSafeInteger(item.qty) || item.qty < 1) throw new Error('INVALID_QTY');
    return multiplyPaisa(snapshot.price_paisa, item.qty);
  });
  return addPaisa(lineTotals);
}

/**
 * Detect (and warn about) client-supplied money fields. These are NEVER used
 * to compute totals; they are display-only hints from the browser.
 *
 * P1-004 audit fix: in addition to logging, emit an Analytics Engine
 * metric so repeated tampering from the same IP becomes observable
 * in the dashboard. If `env` is provided and the same source sends > 10
 * tamper attempts in 5 minutes, write a low_stock_alerts row so staff
 * see the abuse on the dashboard.
 */
export function assertNoClientMoneyTrust(
  body: Record<string, unknown>,
  env?: { DB?: D1Database; ANALYTICS?: AnalyticsEngineDataset; CACHE?: KVNamespace },
  context?: { ip?: string | null; now?: string },
): void {
  const clientMoneyFields = ['unit_price_paisa', 'subtotal_paisa', 'discount_paisa', 'delivery_paisa', 'vat_paisa', 'total_paisa'];
  const present: string[] = [];

  if (Array.isArray(body.items)) {
    for (const item of body.items) {
      if (item && typeof item === 'object' && 'unit_price_paisa' in item) {
        present.push('items[].unit_price_paisa');
        break;
      }
    }
  }
  for (const field of clientMoneyFields) {
    if (field !== 'unit_price_paisa' && field in body) present.push(field);
  }

  if (present.length === 0) return;

  // Lazy import to avoid pulling the scrubber into every module.
  void (async () => {
    try {
      const { safeLog } = await import('./pii-scrubber');
      safeLog.warn('[checkout] Ignoring client-supplied money fields (server authoritative)', { fields: present.join(', ') });
    } catch {
      // If safeLog is unavailable, fall back to a best-effort non-PII log.
      try { console.warn('[checkout] client money tampering detected (fields omitted)'); } catch {}
    }
  })();

  if (!env) return;

  // Metric for observability. Non-blocking — wrap in try/catch.
  try {
    if (env.ANALYTICS) {
      env.ANALYTICS.writeDataPoint({
        indexes: ['client_money_tampering', context?.ip ?? 'unknown'],
        blobs: present,
        doubles: [1],
      });
    }
  } catch (err) {
    // If even safeLog is unavailable, fall back to a best-effort
    // non-PII log. The data here is structured so no PII leaks.
    void (async () => {
      try {
        const { safeLog } = await import('./pii-scrubber');
        safeLog.warn('[checkout] analytics write failed (non-fatal)', { error: err instanceof Error ? err.message : String(err) });
      } catch {
        // truly nothing left
      }
    })();
  }

  // P1-002 audit fix: atomic tamper counter via D1 ON CONFLICT.
  // The previous KV read-modify-write was racy under concurrency —
  // two requests from the same IP could both read 9 and both write
  // 10, neither seeing the other's increment. The D1 INSERT ... ON
  // CONFLICT DO UPDATE SET count = count + 1 is serialized on the
  // unique (ip, window_id) index. The `RETURNING count` clause
  // gives us the post-increment value, which we compare against
  // the alert threshold (10).
  const ip = context?.ip;
  const db = env?.DB;
  if (!ip || !db) return;
  const windowId = Math.floor(Date.now() / (5 * 60 * 1000));
  const nowStr = context?.now ?? new Date().toISOString().replace('T', ' ').slice(0, 19);
  const ip_ = ip;
  const db_ = db;
  void (async () => {
    try {
      const result = await db_
        .prepare(
          `INSERT INTO tamper_lockout (ip, window_id, count, last_attempt_at, alerted_at)
           VALUES (?1, ?2, 1, ?3, NULL)
           ON CONFLICT (ip, window_id) DO UPDATE SET
             count = count + 1,
             last_attempt_at = excluded.last_attempt_at
           RETURNING count`,
        )
        .bind(ip_, windowId, nowStr)
        .first<{ count: number }>();
      const count = result?.count ?? 0;

      // Alert at the threshold and ONLY if the row was not previously
      // alerted. The `alerted_at IS NULL` guard ensures at most one
      // alert per (ip, window_id) even if 20 concurrent requests
      // race past the threshold. We also bound by `count = 10`
      // exactly so the first request that crosses the threshold is
      // the one that fires the alert.
      if (count === 10) {
        const claimed = await db_
          .prepare(
            `UPDATE tamper_lockout
             SET alerted_at = ?3
             WHERE ip = ?1 AND window_id = ?2 AND alerted_at IS NULL`,
          )
          .bind(ip_, windowId, nowStr)
          .run();
        if (claimed.meta.changes === 1) {
          await db_
            .prepare(
              `INSERT INTO low_stock_alerts (id, variant_id, message, created_at)
               VALUES (?1, 'system', ?2, ?3)`,
            )
            .bind(
              crypto.randomUUID(),
              `client_money_tampering_abuse ip=${ip_} fields=${present.join(',')}`,
              nowStr,
            )
            .run();
        }
      }
    } catch (err) {
      try {
        const { safeLog } = await import('./pii-scrubber');
        safeLog.warn('[checkout] tamper counter write failed (non-fatal)', { error: err instanceof Error ? err.message : String(err) });
      } catch {}
    }
  })();
}

// The owner's charges (lib/delivery-charges.ts): ৳70 inside Dhaka, ৳120 outside.
const DELIVERY_DEFAULTS = {
  insideDhakaPaisa: DELIVERY_CHARGE_PAISA.inside,
  outsideDhakaPaisa: DELIVERY_CHARGE_PAISA.outside
} as const;

const DHAKA_CITY_HINTS = [
  'dhaka', 'ঢাকা', 'gulshan', 'banani', 'dhanmondi', 'mirpur', 'uttara', 'mohammadpur',
  'badda', 'rampura', 'motijheel', 'tejgaon', 'khilgaon', 'bashundhara', 'farmgate',
  'moghbazar', 'shyamoli', 'adabor', 'pallabi', 'cantonment', 'niketon', 'baridhara',
];

const DHAKA_OUTSIDE_CITY_HINTS = [
  'savar', 'dhamrai', 'dohar', 'nawabganj', 'keraniganj', 'gazipur', 'narayanganj', 'munshiganj',
];

export function resolveShippingZone(address: string, shippingZoneHint?: string): 'inside_dhaka' | 'outside_dhaka' {
  const normalizedAddress = address.toLowerCase();
  if (DHAKA_OUTSIDE_CITY_HINTS.some((hint) => normalizedAddress.includes(hint))) {
    return 'outside_dhaka';
  }
  if (DHAKA_CITY_HINTS.some((hint) => normalizedAddress.includes(hint))) {
    return 'inside_dhaka';
  }

  void shippingZoneHint;
  return 'outside_dhaka';
}

/**
 * Compute delivery cost server-side from trusted site settings.
 * The v6.8A migration does not seed shipping rows, so safe integer-paisa
 * defaults are used when settings are absent or invalid.
 *
 * @param shippingZone free-form zone hint; "inside"/"dhaka" maps to inside-Dhaka rate.
 */
export async function calculateDeliveryPaisa(
  db: D1Database,
  shippingZone: string | 'inside_dhaka' | 'outside_dhaka',
  subtotalPaisa: Paisa
): Promise<Paisa> {
  const normalizedZone = shippingZone.toLowerCase();
  const isInsideDhaka = normalizedZone === 'inside_dhaka' || normalizedZone.includes('inside') || normalizedZone === 'dhaka';
  const settingKey = isInsideDhaka ? 'delivery_inside_dhaka_paisa' : 'delivery_outside_dhaka_paisa';
  const fallback = isInsideDhaka ? DELIVERY_DEFAULTS.insideDhakaPaisa : DELIVERY_DEFAULTS.outsideDhakaPaisa;

  async function readSetting(key: string): Promise<number | null> {
    try {
      const row = await db.prepare(`SELECT value FROM site_settings WHERE key = ?1`).bind(key).first<{ value: string }>();
      if (row && row.value !== '') {
        const parsed = Number(row.value);
        if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
      }
    } catch (err) {
      try { const { safeLog } = await import('./pii-scrubber'); safeLog.warn('[checkout] site_settings delivery lookup failed, using default', { error: err instanceof Error ? err.message : String(err) }); } catch {}
    }
    return null;
  }

  const rate = (await readSetting(settingKey)) ?? fallback;

  // Free-delivery threshold (L5): server-authoritative — 0 disables it. When
  // the subtotal meets the threshold the delivery charge is waived entirely,
  // so the cart UI promise and the charged amount always agree.
  const threshold = (await readSetting('commerce.free_delivery_threshold_paisa')) ?? 0;
  if (threshold > 0 && subtotalPaisa >= threshold) {
    return assertPaisa(0, 'delivery_paisa');
  }

  return assertPaisa(rate, 'delivery_paisa');
}
