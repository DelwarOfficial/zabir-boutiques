/**
 * The shop's delivery charges, confirmed by the owner on 2026-12-28:
 * ৳70 inside Dhaka and ৳120 outside it.
 *
 * Money is counted in integer paisa everywhere in this system, so a charge
 * of ৳70 is 7000 here. Migration 0037 once seeded 70 and 150 under the keys
 * named "_paisa", which the server read as seventy paisa, under one taka;
 * migration 0079 corrects the stored values to these numbers.
 *
 * One source for the storefront defaults and for what checkout charges when
 * a setting is missing or unreadable.
 */
export const DELIVERY_CHARGE_PAISA = { inside: 7000, outside: 12000 } as const;

export type DeliveryChargeZone = keyof typeof DELIVERY_CHARGE_PAISA;
