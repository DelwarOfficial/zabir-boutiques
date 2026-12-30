import { useState, useEffect } from 'react';

type VariantOption = {
  id: string;
  size: string;
  color: string;
  availableQuantity: number;
  pricePaisa: number;
};

type Props = {
  productId: string;
  baseVariantId: string;
  baseVariantLabel: string;
  basePricePaisa: number;
  baseAvailableQuantity: number;
  requireSelection?: boolean;
};

export function VariantSelector(props: Props) {
  // Parse base size and color
  let baseSize = 'One Size';
  let baseColor = 'Default';

  if (props.baseVariantLabel && props.baseVariantLabel.includes('/')) {
    const parts = props.baseVariantLabel.split('/');
    baseSize = parts[0].trim();
    baseColor = parts[1].trim();
  } else if (props.baseVariantLabel && props.baseVariantLabel !== 'One Size') {
    baseSize = props.baseVariantLabel.trim();
  }

  // RT-07: only real D1 variants are selectable. The snapshot base variant
  // renders immediately; the variants API then replaces the list with the
  // product's actual published variants. No option is ever fabricated —
  // a synthetic id here can only fail at checkout.
  const baseOption: VariantOption = {
    id: props.baseVariantId,
    size: baseSize,
    color: baseColor,
    availableQuantity: props.baseAvailableQuantity,
    pricePaisa: props.basePricePaisa,
  };
  const [variants, setVariants] = useState<VariantOption[]>([baseOption]);
  const [selectedSize, setSelectedSize] = useState(props.requireSelection ? '' : baseSize);
  const [selectedColor, setSelectedColor] = useState(baseColor);
  const [loaded, setLoaded] = useState(!props.requireSelection);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/products/variants?productId=${encodeURIComponent(props.productId)}`)
      .then((r) => {
        if (!r.ok) throw new Error('Variants unavailable');
        return r.json();
      })
      .then((data: unknown) => {
        const variants = (data as { variants?: VariantOption[] })?.variants;
        if (cancelled) return;
        if (!Array.isArray(variants) || variants.length === 0) {
          setLoadFailed(true);
          return;
        }
        setVariants(variants);
        setLoaded(true);
        const base = variants.find((v) => v.id === props.baseVariantId);
        if (base) {
          if (!props.requireSelection) setSelectedSize(base.size);
          setSelectedColor(base.color);
        } else if (props.requireSelection) {
          setSelectedColor(variants[0].color);
        }
      })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.productId]);

  // List unique colors and sizes
  const uniqueColors = Array.from(new Set(variants.map(v => v.color)));
  const uniqueSizes = Array.from(new Set(variants.map(v => v.size)));

  // Find currently active variant option
  const activeVariant = loaded ? variants.find(
    v => v.size === selectedSize && v.color === selectedColor
  ) : undefined;

  // Notify other islands (AddToCart, BuyNow, PriceDisplay) about the variant change
  useEffect(() => {
    if (!activeVariant) {
      window.dispatchEvent(new CustomEvent('zb-variant-changed', {
        detail: {
          productId: props.productId, variantId: '', variantLabel: 'Choose a size',
          availableQuantity: 0, pricePaisa: props.basePricePaisa,
        },
      }));
      return;
    }
    // The label the cart shows: a size on its own unless there is a real colour.
    const label = activeVariant.size === 'One Size'
      ? activeVariant.size
      : activeVariant.color === 'Default'
        ? activeVariant.size
        : `${activeVariant.size} / ${activeVariant.color}`;

    // Dispatch custom DOM event
    window.dispatchEvent(
      new CustomEvent('zb-variant-changed', {
        detail: {
          productId: props.productId,
          variantId: activeVariant.id,
          variantLabel: label,
          availableQuantity: activeVariant.availableQuantity,
          pricePaisa: activeVariant.pricePaisa
        }
      })
    );
  }, [selectedSize, selectedColor, activeVariant]);

  if (variants.length <= 1 && !props.requireSelection) return null;

  const picked = 'border-[var(--ink)] bg-[var(--primary)] text-[var(--primary-text)]';
  const open = 'border-[var(--line-strong)] bg-[var(--bg)] text-[var(--ink)] hover:border-[var(--ink)]';

  return (
    <div id="variant-selection" lang="en" className="mt-6 grid scroll-mt-24 gap-4">
      {props.requireSelection && (
        <p role="status" className="text-base text-[var(--ink)]">
          {loadFailed ? 'Sizes could not be loaded. Please reload this page to try again.'
            : !loaded ? 'Loading available sizes…' : 'Choose an available size before adding to your cart.'}
        </p>
      )}
      {/* Colors */}
      {uniqueColors.length > 1 && (
        <div className="grid gap-2">
          <span className="text-base font-semibold text-[var(--ink)]">
            Colour: <span lang="en" className="font-bold">{selectedColor}</span>
          </span>
          <div className="flex flex-wrap gap-2">
            {uniqueColors.map(color => (
              <button
                key={color}
                type="button"
                onClick={() => {
                  setSelectedColor(color);
                  if (props.requireSelection) setSelectedSize('');
                }}
                aria-pressed={selectedColor === color}
                className={`tap-44 flex h-11 cursor-pointer items-center rounded-lg border px-5 text-base font-semibold transition ${selectedColor === color ? picked : open}`}
              >
                {color}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Sizes */}
      {(uniqueSizes.length > 1 || props.requireSelection) && (
        <div className="grid gap-2">
          <span className="text-base font-semibold text-[var(--ink)]">
            Size: <span lang="en" className="font-bold">{selectedSize || 'Choose a size'}</span>
          </span>
          <div className="flex flex-wrap gap-2">
            {uniqueSizes.map(size => {
              // Check if this size is available in the current color
              const option = variants.find(v => v.size === size && v.color === selectedColor);
              const outOfStock = !loaded || !option || option.availableQuantity <= 0 || (props.requireSelection && (!option.size.trim() || option.size === 'One Size'));

              return (
                <button
                  key={size}
                  type="button"
                  disabled={outOfStock}
                  aria-pressed={selectedSize === size}
                  onClick={() => !outOfStock && setSelectedSize(size)}
                  className={`tap-44 flex h-11 min-w-[3.5rem] cursor-pointer items-center justify-center rounded-lg border px-4 text-base font-semibold transition ${
                    outOfStock
                      ? 'cursor-not-allowed border-[var(--line)] text-[var(--muted)] line-through'
                      : selectedSize === size ? picked : open
                  }`}
                >
                  {size}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
