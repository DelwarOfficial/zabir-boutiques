import { Check, ShoppingBag } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocalCart } from "../hooks/useLocalCart";
import type { Paisa } from "../lib/money";
import { trackFunnel } from "../lib/funnel-client";

type Props = {
  productId: string;
  variantId: string;
  title: string;
  imageUrl: string;
  variantLabel: string;
  unitPricePaisa: Paisa;
  availableQuantity: number;
};

function tryVibrate() {
  if (typeof navigator !== "undefined" && "vibrate" in navigator) {
    try { navigator.vibrate(8); } catch { /* no-op */ }
  }
}

export function AddToCartButton(props: Props) {
  const cart = useLocalCart();
  const [added, setAdded] = useState(false);
  const [pulse, setPulse] = useState(false);

  const [activeVariantId, setActiveVariantId] = useState(props.variantId);
  const [activeVariantLabel, setActiveVariantLabel] = useState(props.variantLabel);
  const [activeQty, setActiveQty] = useState(props.availableQuantity);
  const [activePrice, setActivePrice] = useState(props.unitPricePaisa);

  useEffect(() => {
    function handleVariantChange(e: Event) {
      const customEvent = e as CustomEvent<{
        productId: string;
        variantId: string;
        variantLabel: string;
        availableQuantity: number;
        pricePaisa: number;
      }>;
      if (customEvent.detail.productId === props.productId) {
        setActiveVariantId(customEvent.detail.variantId);
        setActiveVariantLabel(customEvent.detail.variantLabel);
        setActiveQty(customEvent.detail.availableQuantity);
        setActivePrice(customEvent.detail.pricePaisa);
      }
    }
    window.addEventListener('zb-variant-changed', handleVariantChange);
    return () => window.removeEventListener('zb-variant-changed', handleVariantChange);
  }, [props.productId]);

  const disabled = activeQty <= 0;

  function add() {
    if (disabled) return;
    cart.addItem({
      productId: props.productId,
      variantId: activeVariantId,
      title: props.title,
      imageUrl: props.imageUrl,
      variantLabel: activeVariantLabel,
      unitPricePaisa: activePrice,
      quantity: 1,
      availableQuantity: activeQty,
    });
    trackFunnel('add_to_cart', activePrice / 100);
    tryVibrate();
    setAdded(true);
    setPulse(true);

    if (typeof (window as any).showToast === 'function') {
      (window as any).showToast(`Added ${props.title} (${activeVariantLabel}) to cart!`, 'success');
    }

    window.setTimeout(() => setAdded(false), 1400);
    window.setTimeout(() => setPulse(false), 600);
  }

  return (
    <button
      type="button"
      onClick={add}
      disabled={disabled}
      className={`press tap-44 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-semibold transition-colors duration-200 ${
        disabled
          ? "cursor-not-allowed border border-[var(--line)] bg-[var(--surface-soft)] text-[var(--muted)]"
          : added
            ? "border border-[var(--success)] bg-[var(--success)]/10 text-[var(--success)]"
            : "border border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)] hover:border-[var(--brand)] hover:text-[var(--brand)] hover:bg-[var(--brand-light)]"
      } ${pulse ? "pop" : ""}`}
    >
      {added ? <Check className="h-4 w-4" aria-hidden="true" /> : <ShoppingBag className="h-4 w-4" aria-hidden="true" />}
      {disabled ? "Out of stock" : added ? "Added" : "Add to cart"}
    </button>
  );
}
