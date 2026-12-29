/**
 * The highest order total that can be paid cash on delivery [checkout]
 *
 * The server reads it from site_settings under this key and falls back to this
 * value when the row is missing (lib/cod-limits.ts). The storefront reads the
 * same setting, so the customer sees the limit before filling the form.
 * Safe in the browser as well as on the server.
 */
export const COD_LIMIT_SETTING_KEY = "commerce.max_cod_value_paisa";
export const COD_LIMIT_DEFAULT_PAISA = 500_000; // BDT 5,000
