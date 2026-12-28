/**
 * One voice for stock, read from the real quantity only. Nothing here invents
 * scarcity: a product with plenty simply says it is in stock.
 */
export const LOW_STOCK = 3;

export const IN_STOCK = "স্টকে আছে";
export const SOLD_OUT = "স্টকে নেই";

/**
 * The stock words for a quantity. `inStockLabel` is what to say while the
 * product is in stock and not running low; a product card passes nothing,
 * because it has nothing to add there.
 */
export function stockLabel(quantity: number, inStockLabel = ""): string {
  if (quantity <= 0) return SOLD_OUT;
  if (quantity <= LOW_STOCK) return `মাত্র ${quantity}টি আছে`;
  return inStockLabel;
}
