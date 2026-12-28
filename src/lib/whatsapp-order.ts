/**
 * WhatsApp cart hand-off (L1) — the BD-native conversion path.
 *
 * Builds a wa.me deep link whose prefilled message carries the cart contents,
 * so a customer can finish the order in WhatsApp (the store's primary channel).
 * Pure and client-safe; the order_channel='whatsapp' enum already exists in
 * the orders schema for staff to tag the resulting order.
 */

export type WhatsAppOrderItem = {
  title: string;
  quantity: number;
  variantLabel?: string;
  unitPricePaisa?: number;
};

/** Pull the international digits out of a wa.me URL or any local format. */
export function extractWaDigits(input: string): string | null {
  const digits = (input ?? '').replace(/\D+/g, '');
  return digits.length >= 8 ? digits : null;
}

function taka(paisa: number): string {
  return `৳${Math.floor(paisa / 100).toLocaleString('en-IN')}`;
}

export function buildWhatsAppOrderUrl(opts: {
  items: WhatsAppOrderItem[];
  subtotalPaisa: number;
  waNumber: string;
}): string | null {
  const digits = extractWaDigits(opts.waNumber);
  if (!digits || !Array.isArray(opts.items) || opts.items.length === 0) return null;

  const lines: string[] = ['আসসালামু আলাইকুম! আমি এই অর্ডারটি করতে চাই:', ''];
  opts.items.forEach((item, index) => {
    const variant = item.variantLabel ? ` (${item.variantLabel})` : '';
    const price = typeof item.unitPricePaisa === 'number' ? ` — ${taka(item.unitPricePaisa * item.quantity)}` : '';
    lines.push(`${index + 1}) ${item.title}${variant} × ${item.quantity}${price}`);
  });
  lines.push('', `Subtotal: ${taka(opts.subtotalPaisa)}`);
  lines.push('নাম:');
  lines.push('ঠিকানা:');

  return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join('\n'))}`;
}
