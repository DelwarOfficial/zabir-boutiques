import { ArrowRight, Loader2, Minus, Package, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocalCart } from "../hooks/useLocalCart";
import { formatPaisa } from "../lib/money";
import { buildWhatsAppOrderUrl } from "../lib/whatsapp-order";
import { PUBLIC_SETTINGS_DEFAULTS, codLimitNote } from "../lib/public-settings";
import { usePublicSettings } from "../hooks/usePublicSettings";
import { CartImage } from "./CartImage";

// The shared default, in paisa, until the page hands over the store setting.
const SHIPPING_DEFAULT = Number(PUBLIC_SETTINGS_DEFAULTS["delivery_inside_dhaka_paisa"]);

export function CartContent({ shippingCost: propShippingCost, freeDeliveryThresholdPaisa: propThreshold, waNumber }: { shippingCost?: number; freeDeliveryThresholdPaisa?: number; waNumber?: string }) {
  const cart = useLocalCart();
  const publicSettings = usePublicSettings();
  const whatsappUrl = useMemo(
    () => buildWhatsAppOrderUrl({ items: cart.items, subtotalPaisa: cart.subtotalPaisa, waNumber: waNumber ?? '' }),
    [cart.items, cart.subtotalPaisa, waNumber],
  );
  const [mounted, setMounted] = useState(false);
  const shippingCost = (Number.isSafeInteger(propShippingCost) && propShippingCost! >= 0 ? propShippingCost! : SHIPPING_DEFAULT);
  // Server-authoritative (L5): 0 or unset disables free delivery — no more
  // hardcoded promise the checkout never honored.
  const freeDeliveryThreshold = (Number.isSafeInteger(propThreshold) && propThreshold! > 0 ? propThreshold! : 0);

  useEffect(() => { setMounted(true); }, []);

  if (!mounted) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-[var(--muted)]" aria-hidden="true" />
        <span className="sr-only" >Loading your cart</span>
      </div>
    );
  }

  if (cart.items.length === 0) {
    return (
      <section lang="en" className="mx-auto max-w-md py-6">
        <h1 className="font-heading text-[clamp(2.75rem,5.2vw,4.5rem)] font-extrabold leading-[1.02] tracking-tight text-[var(--ink)]">Your cart is empty</h1>
        <p className="mt-3 max-w-md text-xl leading-relaxed text-[var(--ink)]">You haven't added anything yet. Browse the collections and pick something you like.</p>
        <a
          href="/#collections"
          className="press tap-44 mt-6 inline-flex h-12 items-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] no-underline hover:bg-[var(--primary-hover)]"
        >
          Browse collections <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </a>
      </section>
    );
  }

  const subtotal = cart.subtotalPaisa;
  const freeShipping = freeDeliveryThreshold > 0 && subtotal >= freeDeliveryThreshold;
  const remainingForFree = Math.max(0, freeDeliveryThreshold - subtotal);
  const total = freeShipping ? subtotal : subtotal + shippingCost;
  const codNote = codLimitNote(publicSettings);

  return (
    <section className="mx-auto max-w-2xl">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 lang="en" className="font-heading text-[clamp(2.75rem,5.2vw,4.5rem)] font-extrabold leading-[1.02] tracking-tight text-[var(--ink)]">Cart</h1>
          <p lang="en" className="mt-2 text-base text-[var(--ink-secondary)]">{cart.itemCount} {cart.itemCount === 1 ? 'item' : 'items'}</p>
        </div>
        <button
          type="button"
          onClick={() => cart.clear()}
          lang="en"
          className="tap-44 inline-flex h-12 cursor-pointer items-center gap-2 rounded-lg bg-[var(--surface-soft)] px-5 text-base font-bold text-[var(--danger)] hover:opacity-90"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" /> Clear cart
        </button>
      </header>

      <ul className="mt-8 grid gap-8">
        {cart.items.map((item) => (
          <li key={item.variantId} className="flex gap-4">
            <div className="aspect-square h-24 w-24 shrink-0 overflow-hidden bg-[var(--surface-soft)] sm:h-32 sm:w-32">
              <CartImage src={item.imageUrl} title={item.title} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
              <div>
                <p lang="en" className="line-clamp-2 text-base font-bold leading-snug text-[var(--ink)]">{item.title}</p>
                <p className="mt-0.5 text-[13px] font-semibold text-[var(--ink-secondary)]">{item.variantLabel}</p>
                <p className="mt-1 tabular text-base font-bold text-[var(--ink)]">{formatPaisa(item.unitPricePaisa * item.quantity)}</p>
              </div>
              <div lang="en" className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => cart.updateQuantity(item.variantId, item.quantity - 1)}
                  aria-label={item.quantity > 1 ? 'Decrease quantity' : 'Remove item'}
                  className="tap-44 grid h-11 w-11 cursor-pointer place-items-center rounded-lg bg-[var(--surface-soft)] text-[var(--ink)] hover:bg-[var(--brand-light)]"
                >
                  {item.quantity > 1 ? <Minus className="h-4 w-4" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
                </button>
                <span className="w-8 text-center font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{item.quantity}</span>
                <button
                  type="button"
                  onClick={() => cart.updateQuantity(item.variantId, item.quantity + 1)}
                  aria-label="Increase quantity"
                  className="tap-44 grid h-11 w-11 cursor-pointer place-items-center rounded-lg bg-[var(--surface-soft)] text-[var(--ink)] hover:bg-[var(--brand-light)]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div lang="en" className="mt-10 grid gap-6 bg-[var(--surface-soft)] p-6 sm:p-8">
        <div className="grid gap-3 tabular">
          <div className="flex items-baseline justify-between gap-4 text-base text-[var(--ink)]">
            <span>Subtotal</span>
            <strong className="font-bold">{formatPaisa(subtotal)}</strong>
          </div>
          <div className="flex items-baseline justify-between gap-4 text-base text-[var(--ink)]">
            <span>Delivery (inside Dhaka)</span>
            <strong className="font-bold text-[var(--ink)]">{freeShipping ? 'Free' : formatPaisa(shippingCost)}</strong>
          </div>
          {freeDeliveryThreshold > 0 && !freeShipping && (
            <div>
              <p className="text-base text-[var(--ink)]">
                Add {formatPaisa(remainingForFree)} more to your order to get free delivery (on orders of {formatPaisa(freeDeliveryThreshold)} or more).
              </p>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-lg bg-[var(--line)]" role="progressbar" aria-label="Progress towards free delivery" aria-valuemin={0} aria-valuemax={freeDeliveryThreshold} aria-valuenow={Math.min(subtotal, freeDeliveryThreshold)}>
                <div className="h-full rounded-lg bg-[var(--ink)]" style={{ width: `${Math.min(100, Math.round((subtotal / freeDeliveryThreshold) * 100))}%` }}></div>
              </div>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-4">
            <span className="font-heading text-3xl font-extrabold text-[var(--ink)]">Total</span>
            <strong className="font-heading text-3xl font-extrabold text-[var(--ink)]">{formatPaisa(total)}</strong>
          </div>
          <p className="text-[13px] text-[var(--ink-secondary)]">Delivery outside Dhaka costs more. The exact charge is shown at checkout.</p>
          {codNote ? <p className="text-[13px] text-[var(--ink-secondary)]">{codNote}</p> : null}
        </div>
        <div className="grid gap-3">
          <a
            href="/checkout"
            className="press tap-44 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] no-underline hover:bg-[var(--primary-hover)]"
          >
            <Package className="h-4 w-4" aria-hidden="true" /> Checkout
          </a>
          {whatsappUrl ? (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="press tap-44 flex h-12 w-full items-center justify-center rounded-lg bg-[var(--bg)] px-6 text-base font-bold text-[var(--ink)] no-underline hover:opacity-90"
            >
              Send this order on WhatsApp
            </a>
          ) : null}
        </div>
      </div>
    </section>
  );
}
