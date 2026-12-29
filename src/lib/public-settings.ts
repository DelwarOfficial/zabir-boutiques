/**
 * Public store settings [storefront redesign, page 1]
 *
 * Prerendered pages (home, header, footer) cannot read D1 at request time,
 * so they render a fallback and hydrate the live values from
 * /api/public/settings in the browser. The fallback used to be copied into
 * each page, which let phone numbers, WhatsApp links and delivery charges
 * drift from the database. This module is now the single copy: the API serves
 * it when a row is missing, and the pages render it until hydration runs.
 */
import { formatPaisa, type Paisa } from "./money";
import { DELIVERY_CHARGE_PAISA } from "./delivery-charges";
import { COD_LIMIT_DEFAULT_PAISA, COD_LIMIT_SETTING_KEY } from "./cod-limit";

export const PUBLIC_SETTINGS_DEFAULTS: Record<string, string> = {
  "store.name": "Zabir Boutiques",
  "store.tagline": "Premium Pakistani & Indian Fashion",
  "store.phone": "+8801968551989",
  "store.email": "zabirboutiques@gmail.com",
  "store.address":
    "Shop 10 (Ground Floor), A.K Famous Tower, 41 Rankin Street, Wari, Dhaka-1203, Bangladesh [Aarong Building]",
  "store.social_facebook": "https://facebook.com/zabirboutiques",
  "store.social_instagram": "https://instagram.com/zabirboutiques",
  "store.social_whatsapp": "https://wa.me/8801985516000",
  announcement_message: "",
  announcement_url: "",
  // In paisa, the unit checkout charges in (see DELIVERY_DEFAULTS in
  // lib/checkout-pricing and lib/delivery-charges.ts).
  delivery_inside_dhaka_paisa: String(DELIVERY_CHARGE_PAISA.inside),
  delivery_outside_dhaka_paisa: String(DELIVERY_CHARGE_PAISA.outside),
  // The total, delivery included, that checkout lets a customer pay on delivery
  // (see lib/cod-limits.ts, which enforces the same setting).
  [COD_LIMIT_SETTING_KEY]: String(COD_LIMIT_DEFAULT_PAISA),
};

export type PublicSettings = Record<string, string | undefined>;

export type DeliveryZone = "inside" | "outside";

const DELIVERY_KEYS: Record<DeliveryZone, string> = {
  inside: "delivery_inside_dhaka_paisa",
  outside: "delivery_outside_dhaka_paisa",
};

const DELIVERY_AREA: Record<DeliveryZone, string> = {
  inside: "within Dhaka",
  outside: "outside Dhaka",
};

const DELIVERY_UNKNOWN = "Delivery charge shown at checkout";

// Migration 0037 seeded 70 and 150 under keys labelled "paisa": seventy paisa,
// under one taka. No courier charges that little, so a charge below this floor
// is read as a units mistake, not as a price. The storefront then points to
// checkout, where the server computes the charge, instead of printing "৳0".
const IMPLAUSIBLE_DELIVERY_PAISA = 1000;

const WHATSAPP_URL = /^(?:https?:\/\/)?(?:www\.)?wa\.me\/(\d+)\/?$/i;
const PHONE_NUMBER = /^\+?[\d\s()-]+$/;

/**
 * The owner may store the WhatsApp setting as a full link or as a bare
 * number. Return one safe https://wa.me link, or null for anything that is
 * neither, so a typo can never become a `javascript:` href.
 */
export function whatsappHref(value: string | undefined): string | null {
  const raw = value?.trim() ?? "";
  if (!raw) return null;
  const url = raw.match(WHATSAPP_URL);
  if (url) return `https://wa.me/${url[1]}`;
  if (PHONE_NUMBER.test(raw)) return `https://wa.me/${raw.replace(/\D/g, "")}`;
  return null;
}

/**
 * One true sentence about the delivery charge for a zone. Never guesses:
 * a missing, blank, negative or non-integer setting, or one too small to be a
 * real fee, yields the fallback that points the customer to checkout, where
 * the server computes the charge.
 */
export function deliveryNote(settings: Record<string, string | undefined>, zone: DeliveryZone): string {
  const raw = settings[DELIVERY_KEYS[zone]];
  if (raw === undefined || raw.trim() === "") return DELIVERY_UNKNOWN;
  const paisa = Number(raw);
  if (!Number.isSafeInteger(paisa) || paisa < 0 || (paisa > 0 && paisa < IMPLAUSIBLE_DELIVERY_PAISA)) return DELIVERY_UNKNOWN;
  const area = DELIVERY_AREA[zone];
  if (paisa === 0) return `Free delivery ${area}`;
  return `Delivery ${area} ${formatPaisa(paisa as Paisa)}`;
}

/**
 * A delivery charge as integer paisa for a zone, or `fallback` when the
 * setting is missing or not a non-negative whole number. This is what an
 * estimate shows and what checkout will charge; it is never adjusted here.
 * Safe in the browser as well as on the server.
 */
export function deliveryPaisa(settings: PublicSettings, zone: DeliveryZone, fallback: number): number {
  const raw = settings[DELIVERY_KEYS[zone]];
  // A blank row is not a setting: Number('') is 0, which would read as free delivery.
  if (raw === undefined || raw.trim() === '') return fallback;
  const paisa = Number(raw);
  return Number.isSafeInteger(paisa) && paisa >= 0 ? paisa : fallback;
}

/**
 * The highest order total, delivery included, that can be paid cash on
 * delivery, in paisa; or null when the setting is missing or not a positive
 * whole number. Then the storefront says nothing and checkout decides.
 */
export function codLimitPaisa(settings: PublicSettings): number | null {
  const raw = settings[COD_LIMIT_SETTING_KEY];
  if (raw === undefined || raw.trim() === "") return null;
  const paisa = Number(raw);
  return Number.isSafeInteger(paisa) && paisa > 0 ? paisa : null;
}

/** One true sentence about the cash-on-delivery limit, or "" when it is not known. */
export function codLimitNote(settings: PublicSettings): string {
  const paisa = codLimitPaisa(settings);
  return paisa === null ? "" : `Cash on delivery is available for orders up to ${formatPaisa(paisa as Paisa)} in total, delivery included.`;
}
