/**
 * An order's status and date in words a customer reads [order lookup]
 *
 * The shop's status names (lib/order-state-machine.ts) are for staff. Safe in
 * the browser as well as on the server.
 */
const STATUS_TEXT: Readonly<Record<string, string>> = {
  pending_review: "Received. We will confirm it by phone or WhatsApp.",
  pending_payment: "Waiting for payment",
  payment_verified: "Payment received",
  paid_over_allocated: "Payment received",
  staff_confirmed: "Confirmed",
  packing: "Being packed",
  shipped: "On its way",
  delivered: "Delivered",
  returned: "Returned",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

export function orderStatusLabel(status: string): string {
  return STATUS_TEXT[status] ?? "In progress";
}

/**
 * "2026-12-29 06:13:41", the database's UTC, as "29 December 2026". The date
 * is taken in Dhaka time, where the customer is: an order placed late in the
 * evening there is still the previous day in UTC.
 */
export function formatOrderDate(sqlUtc: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(sqlUtc);
  if (!match) return sqlUtc;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6] ?? 0));
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Dhaka" }).format(new Date(utc));
}
