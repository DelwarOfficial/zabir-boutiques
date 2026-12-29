import { useEffect, useState, useRef } from 'react';
import { useLocalCart } from '../hooks/useLocalCart';
import { formatPaisa } from '../lib/money';
import { PUBLIC_SETTINGS_DEFAULTS, codLimitNote, deliveryPaisa, type PublicSettings } from '../lib/public-settings';
import { CartImage } from './CartImage';

type CouponState = {
  code: string;
  discountPaisa: number;
  error?: string;
  loading: boolean;
};

type CouponValidationResponse = {
  ok?: boolean;
  code?: string;
  discountPaisa?: number;
  message?: string;
};

// The shared default until the page's settings request has answered.
const INSIDE_DHAKA_DEFAULT = Number(PUBLIC_SETTINGS_DEFAULTS['delivery_inside_dhaka_paisa']);

export function CartDrawer() {
  const cart = useLocalCart();
  const [isOpen, setIsOpen] = useState(false);
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [coupon, setCoupon] = useState<CouponState>({ code: '', discountPaisa: 0, loading: false });
  const [insideDhakaPaisa, setInsideDhakaPaisa] = useState(INSIDE_DHAKA_DEFAULT);
  const [codNote, setCodNote] = useState(() => codLimitNote(PUBLIC_SETTINGS_DEFAULTS));
  const drawerRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // The delivery estimate follows the store setting. The storefront script
  // fetches the settings once per page and hands them on (zb-settings).
  useEffect(() => {
    const cached = (window as unknown as { __zbSettings?: PublicSettings }).__zbSettings;
    if (cached) {
      setInsideDhakaPaisa(deliveryPaisa(cached, 'inside', INSIDE_DHAKA_DEFAULT));
      setCodNote(codLimitNote(cached));
    }
    const apply = (event: Event) => {
      const settings = (event as CustomEvent<PublicSettings>).detail;
      if (settings) {
        setInsideDhakaPaisa(deliveryPaisa(settings, 'inside', INSIDE_DHAKA_DEFAULT));
        setCodNote(codLimitNote(settings));
      }
    };
    window.addEventListener('zb-settings', apply);
    return () => window.removeEventListener('zb-settings', apply);
  }, []);

  // Sync coupon with localStorage on mount & cart total changes
  useEffect(() => {
    const saved = localStorage.getItem('zb-coupon');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as { code: string };
        if (parsed && parsed.code) {
          validateCouponOnServer(parsed.code, cart.subtotalPaisa);
        }
      } catch {}
    }
  }, []);

  // Recalculate coupon discount if cart total changes
  useEffect(() => {
    if (coupon.code && !coupon.error && coupon.discountPaisa > 0) {
      validateCouponOnServer(coupon.code, cart.subtotalPaisa, true);
    }
  }, [cart.subtotalPaisa]);

  // Open/Close listeners
  useEffect(() => {
    function handleOpen() {
      previousFocusRef.current = document.activeElement as HTMLElement;
      setIsOpen(true);
    }
    function handleClose() {
      setIsOpen(false);
      if (previousFocusRef.current) {
        previousFocusRef.current.focus();
      }
    }
    window.addEventListener('zb-cart-open', handleOpen);
    window.addEventListener('zb-cart-close', handleClose);
    return () => {
      window.removeEventListener('zb-cart-open', handleOpen);
      window.removeEventListener('zb-cart-close', handleClose);
    };
  }, []);

  // Escape key to close
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Focus trap inside drawer
  useEffect(() => {
    if (!isOpen || !drawerRef.current) return;
    const focusableElements = drawerRef.current.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex="0"]'
    );
    const firstElement = focusableElements[0] as HTMLElement;
    const lastElement = focusableElements[focusableElements.length - 1] as HTMLElement;

    if (firstElement) firstElement.focus();

    function handleTab(e: KeyboardEvent) {
      if (e.key !== 'Tab') return;
      if (e.shiftKey) {
        if (document.activeElement === firstElement) {
          lastElement.focus();
          e.preventDefault();
        }
      } else {
        if (document.activeElement === lastElement) {
          firstElement.focus();
          e.preventDefault();
        }
      }
    }

    window.addEventListener('keydown', handleTab);
    return () => window.removeEventListener('keydown', handleTab);
  }, [isOpen]);

  async function validateCouponOnServer(code: string, subtotal: number, silent = false) {
    if (subtotal <= 0) return;
    if (!silent) setCoupon(prev => ({ ...prev, loading: true, error: undefined }));

    try {
      const res = await fetch('/api/checkout/validate-coupon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.toUpperCase().trim(), subtotalPaisa: subtotal })
      });
      const data = (await res.json().catch(() => ({}))) as CouponValidationResponse;
      if (res.ok && data.ok && typeof data.code === 'string' && typeof data.discountPaisa === 'number') {
        setCoupon({
          code: data.code,
          discountPaisa: data.discountPaisa,
          loading: false
        });
        localStorage.setItem('zb-coupon', JSON.stringify({ code: data.code, discountPaisa: data.discountPaisa }));
      } else {
        setCoupon({ code: '', discountPaisa: 0, error: data.message || 'This coupon is invalid or has expired.', loading: false });
        localStorage.removeItem('zb-coupon');
      }
    } catch {
      if (!silent) setCoupon({ code: '', discountPaisa: 0, error: 'Network problem. Please try again.', loading: false });
    }
  }

  function handleApplyCoupon(e: React.FormEvent) {
    e.preventDefault();
    if (!couponCodeInput.trim()) return;
    validateCouponOnServer(couponCodeInput, cart.subtotalPaisa);
  }

  function handleRemoveCoupon() {
    setCoupon({ code: '', discountPaisa: 0, loading: false });
    setCouponCodeInput('');
    localStorage.removeItem('zb-coupon');
  }

  const shippingCost = insideDhakaPaisa;
  const subtotal = cart.subtotalPaisa;
  const discount = coupon.discountPaisa;
  const total = Math.max(0, subtotal + shippingCost - discount);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end max-sm:items-end" role="dialog" aria-modal="true" aria-labelledby="cart-title">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40"
        onClick={() => setIsOpen(false)}
      />

      {/* Drawer Body */}
      <div
        ref={drawerRef}
        className="relative sheet-up flex max-sm:max-h-[88dvh] max-sm:w-full max-sm:rounded-t-3xl h-full w-full max-w-md flex-col bg-[var(--surface)]"
      >
        {/* Header */}
        <div lang="en" className="flex h-16 items-center justify-between px-5">
          <div className="flex items-center gap-2">
            <svg className="h-5 w-5 text-[var(--brand)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/>
            </svg>
            <h2 id="cart-title" className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Cart</h2>
            <span className="tabular text-base font-semibold text-[var(--ink-secondary)]">{cart.itemCount}</span>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="tap-44 -mr-2 cursor-pointer rounded-lg p-2 text-[var(--ink)] hover:bg-[var(--surface-soft)]"
            aria-label="Close cart"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>

        {/* Scrollable list */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {cart.items.length === 0 ? (
            <div className="flex flex-col items-center py-16 text-center">
              <svg className="h-10 w-10 text-[var(--muted)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/>
              </svg>
              <h3 lang="en" className="mt-4 font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Your cart is empty</h3>
              <p lang="en" className="mt-2 max-w-[16rem] text-base leading-relaxed text-[var(--ink-secondary)]">Browse the collections to add something.</p>
              <a href="/#collections" className="tap-44 mt-5 inline-flex h-12 items-center rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] no-underline hover:bg-[var(--primary-hover)]">Browse collections</a>
            </div>
          ) : (
            <ul className="grid gap-6">
              {cart.items.map((item) => (
                <li key={item.variantId} className="flex gap-4">
                  <div className="h-20 w-20 shrink-0 overflow-hidden bg-[var(--surface-soft)]">
                    <CartImage src={item.imageUrl} title={item.title} />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                    <div>
                      <h4 lang="en" className="line-clamp-2 text-base font-bold leading-snug text-[var(--ink)]">{item.title}</h4>
                      <p className="mt-0.5 text-[13px] font-semibold text-[var(--ink-secondary)]">{item.variantLabel}</p>
                      <p className="mt-1 tabular text-base font-bold text-[var(--ink)]">{formatPaisa(item.unitPricePaisa * item.quantity)}</p>
                    </div>
                    <div lang="en" className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => cart.updateQuantity(item.variantId, item.quantity - 1)}
                        aria-label={item.quantity > 1 ? 'Decrease quantity' : 'Remove item'}
                        className="tap-44 flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg bg-[var(--surface-soft)] text-[var(--ink)] hover:bg-[var(--brand-light)]"
                      >
                        {item.quantity > 1 ? (
                          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M20 12H4"/></svg>
                        ) : (
                          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                        )}
                      </button>
                      <span className="w-8 text-center font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={() => cart.updateQuantity(item.variantId, item.quantity + 1)}
                        aria-label="Increase quantity"
                        className="tap-44 flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg bg-[var(--surface-soft)] text-[var(--ink)] hover:bg-[var(--brand-light)]"
                      >
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Footer actions */}
        {cart.items.length > 0 && (
          <div lang="en" className="grid gap-4 bg-[var(--surface-soft)] p-5">
            {/* Coupon Code section */}
            <form onSubmit={handleApplyCoupon} className="flex gap-2">
              <label htmlFor="cart-coupon" className="sr-only">Coupon code</label>
              <input
                id="cart-coupon"
                type="text"
                placeholder="Coupon code"
                disabled={coupon.code !== '' || coupon.loading}
                value={coupon.code || couponCodeInput}
                onChange={(e) => setCouponCodeInput(e.target.value)}
                className={`tap-44 h-12 min-w-0 flex-1 rounded-lg border px-5 text-base outline-none transition ${coupon.code ? 'border-[var(--success)] bg-[var(--bg)] font-bold text-[var(--success)]' : 'border-[var(--line-strong)] bg-[var(--bg)] text-[var(--ink)] focus:border-[var(--brand)]'}`}
              />
              {coupon.code ? (
                <button
                  type="button"
                  onClick={handleRemoveCoupon}
                  className="tap-44 h-12 cursor-pointer rounded-lg bg-[var(--bg)] px-5 text-base font-bold text-[var(--danger)] hover:opacity-90"
                >
                  Remove
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={coupon.loading || !couponCodeInput.trim()}
                  className="tap-44 h-12 cursor-pointer rounded-lg bg-[var(--ink)] px-5 text-base font-bold text-[var(--bg)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {coupon.loading ? 'Checking' : 'Apply'}
                </button>
              )}
            </form>
            {coupon.error && <p role="alert" className="text-[13px] font-semibold text-[var(--danger)]">{coupon.error}</p>}

            {/* Price Calculations */}
            <div className="grid gap-2 tabular">
              <div className="flex items-baseline justify-between gap-4 text-base text-[var(--ink)]">
                <span>Subtotal</span>
                <span className="font-bold">{formatPaisa(subtotal)}</span>
              </div>
              <div className="flex items-baseline justify-between gap-4 text-base text-[var(--ink)]">
                <span>Delivery (inside Dhaka)</span>
                <span className="font-bold">{formatPaisa(shippingCost)}</span>
              </div>
              {discount > 0 && (
                <div className="flex items-baseline justify-between gap-4 font-semibold text-[var(--success)]">
                  <span>Coupon discount ({coupon.code})</span>
                  <span className="tabular">-{formatPaisa(discount)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-heading text-3xl font-extrabold text-[var(--ink)]">Total</span>
                <span className="font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{formatPaisa(total)}</span>
              </div>
              <p className="text-[13px] text-[var(--ink-secondary)]">Delivery outside Dhaka costs more. The exact charge is shown at checkout.</p>
              {codNote ? <p className="text-[13px] text-[var(--ink-secondary)]">{codNote}</p> : null}
            </div>

            {/* Checkout CTA */}
            <a
              href="/checkout"
              className="press tap-44 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[var(--primary)] text-base font-bold text-[var(--primary-text)] no-underline hover:bg-[var(--primary-hover)]"
            >
              Checkout
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
