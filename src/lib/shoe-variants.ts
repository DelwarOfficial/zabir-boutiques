type ShoeVariant = { size?: string | null; color?: string | null };

export function validateShoeVariants(variants: ShoeVariant[]): string | null {
  if (!variants.length) return 'At least one shoe size and colour variant is required';
  const seen = new Set<string>();
  for (const [index, variant] of variants.entries()) {
    const size = typeof variant.size === 'string' ? variant.size.trim() : '';
    const color = typeof variant.color === 'string' ? variant.color.trim() : '';
    if (!size || size.toLowerCase() === 'one size') return `Variant ${index + 1}: Shoe size is required`;
    if (!color || color.toLowerCase() === 'default') return `Variant ${index + 1}: Shoe colour is required`;
    const key = JSON.stringify([size.toLowerCase(), color.toLowerCase()]);
    if (seen.has(key)) return 'Duplicate shoe size and colour combination';
    seen.add(key);
  }
  return null;
}

/** Direct-buy entry must use an explicitly supplied, available shoe variant. */
export async function availableShoeVariant(db: D1Database, productId: string, variantId: string | null): Promise<boolean> {
  if (!variantId) return false;
  const row = await db.prepare(
    `SELECT v.size, v.color
     FROM product_variants v
     JOIN inventory_items i ON i.variant_id = v.id
     WHERE v.id = ?1 AND v.product_id = ?2 AND v.is_deleted = 0
       AND i.quantity - i.reserved_quantity - i.sold_quantity > 0`
  ).bind(variantId, productId).first<ShoeVariant>();
  return !!row && validateShoeVariants([row]) === null;
}
