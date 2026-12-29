import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Every word a shopper reads is English, on the way to paying.
describe('money-path copy is English', () => {
  it('homepage promise and action are English', () => {
    const home = readFileSync('src/pages/index.astro', 'utf8');
    expect(home).toContain('Explore Collection');
    expect(home).toContain('Cash on delivery');
  });

  it('cart CTA is English', () => {
    const cart = readFileSync('src/islands/CartContent.tsx', 'utf8');
    expect(cart).toContain('Checkout');
  });

  it('checkout success + express flow is English', () => {
    const island = readFileSync('src/islands/GuestCheckout.tsx', 'utf8');
    expect(island).toContain('Order placed!');
    expect(island).toContain('Track order');
    expect(island).toContain('Ordered before?');
  });

  it('no Bangla letters remain in the storefront (the taka sign is not a letter)', () => {
    const files = [
      'src/pages/index.astro', 'src/islands/CartContent.tsx', 'src/islands/CartDrawer.tsx', 'src/islands/GuestCheckout.tsx',
      'src/islands/BuyNowLandingForm.tsx', 'src/islands/MobileMenu.tsx', 'src/islands/VariantSelector.tsx',
      'src/layouts/RootLayout.astro', 'src/components/shell/Header.astro', 'src/components/shell/Footer.astro',
      'src/components/shell/BottomNav.astro', 'src/components/product/ProductCard.astro', 'src/components/product/PurchaseInfo.astro',
      'src/components/product/PhotoCredit.astro', 'src/components/product/PriceDisplay.astro', 'src/components/product/OtherCollections.astro',
      'src/pages/products/[slug].astro', 'src/pages/categories/[slug].astro', 'src/pages/collections/[slug].astro',
      'src/pages/buy-now/[slug].astro', 'src/pages/cart.astro', 'src/pages/checkout.astro', 'src/pages/about.astro',
      'src/pages/order-track.astro', 'src/pages/orders.astro', 'src/pages/terms.astro', 'src/pages/privacy.astro',
      'src/pages/return-policy.astro', 'src/pages/404.astro', 'src/pages/500.astro',
      'src/pages/blog/index.astro', 'src/pages/blog/[slug].astro', 'src/components/blog/PostEntry.astro', 'src/data/blog-posts.ts',
      'src/lib/public-settings.ts', 'src/lib/stock-text.ts', 'src/lib/catalog-sort.ts', 'src/lib/phone.ts', 'src/lib/whatsapp-order.ts',
      'src/scripts/catalog-view.ts',
    ];
    for (const file of files) {
      const letters = readFileSync(file, 'utf8');
      expect(letters, `${file}: Bangla left`).not.toMatch(/[\u0980-\u09F2\u09F4-\u09FF\u0964]/);
    }
  });
});
