import { describe, expect, it } from 'vitest';
import { buildWhatsAppOrderUrl, extractWaDigits } from '../src/lib/whatsapp-order';

const ITEMS = [
  { title: 'Embroidered Three-Piece', quantity: 2, variantLabel: 'M / Maroon', unitPricePaisa: 485000 },
  { title: 'Gold Tone Set', quantity: 1, unitPricePaisa: 345000 },
];

describe('extractWaDigits', () => {
  it('accepts a wa.me URL, raw digits, and local formats', () => {
    expect(extractWaDigits('https://wa.me/8801985516000')).toBe('8801985516000');
    expect(extractWaDigits('+880 1985-516000')).toBe('8801985516000');
    expect(extractWaDigits('01968-551989')).toBe('01968551989');
  });
  it('returns null for junk', () => {
    expect(extractWaDigits('abc')).toBeNull();
    expect(extractWaDigits('')).toBeNull();
  });
});

describe('buildWhatsAppOrderUrl', () => {
  it('builds a wa.me URL with the item list and subtotal', () => {
    const url = buildWhatsAppOrderUrl({ items: ITEMS, subtotalPaisa: 1315000, waNumber: 'https://wa.me/8801985516000' });
    expect(url).not.toBeNull();
    expect(url!.startsWith('https://wa.me/8801985516000?text=')).toBe(true);
    const decoded = decodeURIComponent(url!.split('?text=')[1]);
    expect(decoded).toContain('Embroidered Three-Piece');
    expect(decoded).toContain('× 2');
    expect(decoded).toContain('৳13,150');
    expect(decoded).toContain('৳9,700');
  });

  it('returns null when the cart is empty or the number is invalid', () => {
    expect(buildWhatsAppOrderUrl({ items: [], subtotalPaisa: 0, waNumber: '8801985516000' })).toBeNull();
    expect(buildWhatsAppOrderUrl({ items: ITEMS, subtotalPaisa: 1, waNumber: 'abc' })).toBeNull();
  });

  it('builds the abandoned-recovery deep link and reports sending config honestly (L2)', async () => {
    const { buildAbandonedRecoveryUrl, isWhatsAppSendingConfigured } = await import('../src/lib/whatsapp-order');
    const url = buildAbandonedRecoveryUrl({ items: [{ title: 'Kurti', quantity: 1 }], waNumber: '8801985516000' });
    expect(url).toContain('wa.me/8801985516000?text=');
    expect(decodeURIComponent(url!.split('?text=')[1])).toContain('আমার কার্টে এই পোশাকগুলো ছিল');
    expect(isWhatsAppSendingConfigured({})).toBe(false);
    expect(isWhatsAppSendingConfigured({ WA_BUSINESS_API_TOKEN: 'x' })).toBe(true);
  });
});
