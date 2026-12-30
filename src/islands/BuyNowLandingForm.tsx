import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { addPaisa, formatPaisa, type Paisa } from "../lib/money";
import { normalizeBangladeshPhone, phoneHelperText } from "../lib/phone";
import { normalizeEmail } from "../lib/email-address";

type DeliveryZone = "inside_dhaka" | "outside_dhaka";
type SubmitStatus =
  | { type: "idle" }
  | { type: "success"; orderNumber: string; redirectUrl?: string }
  | { type: "error"; code: string; message: string };

type Variant = {
  id: string;
  size: string | null;
  color: string | null;
  pricePaisa: Paisa;
  availableQuantity?: number;
};

type Props = {
  sessionId: string;
  productName: string;
  productImageUrl: string;
  variantLabel: string;
  unitPricePaisa: Paisa;
  quantity: number;
  insideDhakaPaisa: Paisa;
  outsideDhakaPaisa: Paisa;
  initialDraft: { name?: string; phone?: string; address?: string; shippingZone?: string } | null;
  variants: Variant[];
  selectedVariantId: string;
  turnstileSiteKey?: string;
};

// The storefront draws its own round fields; the shared .control class has its own corners.
const FIELD =
  "h-12 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-5 text-base text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--brand)]";
const LABEL = "mb-1 block text-[13px] font-semibold text-[var(--ink-secondary)]";
const HELP = "mt-1 block text-[13px] font-semibold";
const CHIP = "tap-44 flex h-11 min-w-[3.5rem] cursor-pointer items-center justify-center rounded-lg px-4 text-base font-semibold transition";
const PICKED = "bg-[var(--primary)] text-[var(--primary-text)]";
const OPEN = "bg-[var(--surface-soft)] text-[var(--ink)] hover:bg-[var(--brand-light)]";

export function BuyNowLandingForm({
  sessionId,
  productName,
  productImageUrl,
  variantLabel: initialVariantLabel,
  unitPricePaisa,
  quantity: initialQty,
  insideDhakaPaisa,
  outsideDhakaPaisa,
  initialDraft,
  variants,
  selectedVariantId: initialVariantId,
  turnstileSiteKey,
}: Props) {
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState(initialDraft?.name ?? "");
  const [phone, setPhone] = useState(initialDraft?.phone ?? "");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState(initialDraft?.address ?? "");
  const [note, setNote] = useState("");
  const [zone, setZone] = useState<DeliveryZone>(
    initialDraft?.shippingZone === "outside_dhaka" ? "outside_dhaka" : "inside_dhaka"
  );
  const [status, setStatus] = useState<SubmitStatus>({ type: "idle" });
  const [selectedVariantId, setSelectedVariantId] = useState(initialVariantId || (variants[0]?.id ?? ''));
  const [qty, setQty] = useState(initialQty || 1);
  const idempotencyKeyRef = useRef<string | null>(null);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetId = useRef<string | null>(null);

  useEffect(() => {
    void import('../lib/funnel-client').then(({ trackFunnel }) => trackFunnel('begin_checkout', totalPaisa / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!turnstileSiteKey) return;
    const id = 'cf-turnstile-script';
    if (document.getElementById(id)) return;
    const s = document.createElement('script');
    s.id = id;
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=turnstileOnLoad&render=explicit';
    s.async = true;
    s.defer = true;
    document.head.appendChild(s);
  }, [turnstileSiteKey]);

  useEffect(() => {
    if (!turnstileSiteKey || !turnstileRef.current) return;
    if (turnstileWidgetId.current) return;
    const win = window as any;
    const render = () => {
      if (!win.turnstile || !turnstileRef.current) { setTimeout(render, 100); return; }
      turnstileWidgetId.current = win.turnstile.render(turnstileRef.current, { sitekey: turnstileSiteKey });
    };
    render();
    return () => {
      if (turnstileWidgetId.current && win.turnstile) {
        try { win.turnstile.remove(turnstileWidgetId.current); } catch {}
        turnstileWidgetId.current = null;
      }
    };
  }, [turnstileSiteKey]);

  const normalizedPhone = useMemo(() => normalizeBangladeshPhone(phone), [phone]);
  // Required for every order: a COD order can be escalated to partial_prepay
  // server-side, and the payment provider rejects a charge without an email.
  const normalizedEmail = useMemo(() => normalizeEmail(email), [email]);
  const selectedVariant = useMemo(() => variants.find(v => v.id === selectedVariantId) ?? variants[0], [variants, selectedVariantId]);
  const unitPrice = selectedVariant?.pricePaisa ?? unitPricePaisa;
  const shippingPaisa = zone === "inside_dhaka" ? insideDhakaPaisa : outsideDhakaPaisa;
  const subtotalPaisa = unitPrice * qty;
  const totalPaisa = addPaisa([subtotalPaisa, shippingPaisa]);

  const contactValid = name.trim().length >= 2 && normalizedPhone.ok && normalizedEmail.ok;
  const deliveryValid = address.trim().length >= 8;
  const stockAvailable = selectedVariant?.availableQuantity === undefined || selectedVariant.availableQuantity >= qty;
  const canSubmit = contactValid && deliveryValid && stockAvailable && !isPending;

  function submitOrder() {
    if (!canSubmit || !normalizedPhone.ok) return;
    const phoneE164 = normalizedPhone.phone;
    setStatus({ type: "idle" });

    startTransition(async () => {
      try {
        if (!idempotencyKeyRef.current) {
          idempotencyKeyRef.current = crypto.randomUUID();
        }
        const idempotencyKey = idempotencyKeyRef.current;

        const response = await fetch("/api/buy-now/submit", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({
            session_id: sessionId,
            variant_id: selectedVariantId,
            quantity: qty,
            name: name.trim(),
            phone: phoneE164,
            email: normalizedEmail.ok ? normalizedEmail.email : "",
            address: address.trim(),
            shipping_zone: zone,
            payment_method: "cod",
            note: note.trim() || undefined,
            turnstile: turnstileWidgetId.current ? (window as any).turnstile?.getResponse(turnstileWidgetId.current) ?? "" : "",
          }),
        });

        const payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: string;
          message?: string;
          order_number?: string;
          checkout_url?: string;
        };

        if (response.status === 202) {
          setStatus({
            type: "error",
            code: "CHECKOUT_PROCESSING",
            message: "Your order is being processed. Please wait a moment.",
          });
          return;
        }

        if (!response.ok || !payload.ok) {
          setStatus({
            type: "error",
            code: payload.code || "CHECKOUT_FAILED",
            message: payload.message || "Your order could not be placed. Please try again.",
          });
          return;
        }

        idempotencyKeyRef.current = null;
        void import('../lib/funnel-client').then(({ trackFunnel }) => trackFunnel('purchase', totalPaisa / 100));
        setStatus({ type: "success", orderNumber: payload.order_number || "Pending", redirectUrl: payload.checkout_url });
        if (payload.checkout_url) {
          window.setTimeout(() => { window.location.href = payload.checkout_url as string; }, 2000);
        }
      } catch {
        setStatus({ type: "error", code: "NETWORK_ERROR", message: "Network problem. Please try again." });
      }
    });
  }

  // ── SUCCESS STATE ──
  // The server has created the order and queued its confirmation email. The
  // shop's own practice, confirmed by the owner, is to confirm each order by
  // phone or WhatsApp; nothing else is promised.
  if (status.type === "success") {
    return (
      <div role="status" lang="en" className="bg-[var(--surface-soft)] px-6 py-8 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--success)]" aria-hidden="true" />
        <h2 className="mt-4 font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Order received</h2>
        <p className="mt-4 text-[13px] font-semibold text-[var(--ink-secondary)]">Order number</p>
        <p className="mt-1 font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{status.orderNumber}</p>
        <p className="mt-4 text-base leading-relaxed text-[var(--ink)]">Your receipt is on its way to your email. We'll call or message you on WhatsApp to confirm your order.</p>
        {status.redirectUrl && (
          <p className="mt-2 text-base text-[var(--ink-secondary)]">Taking you to the payment page…</p>
        )}
      </div>
    );
  }

  const variantName = (variant: Variant) =>
    // "Default" is a placeholder for "no colour", not a colour a shopper can pick.
    [variant.size, variant.color !== "Default" ? variant.color : null].filter(Boolean).join(" - ") || "Standard";

  // ── ORDER FORM ──
  return (
    <form
      className="grid gap-6"
      onSubmit={(e) => { e.preventDefault(); submitOrder(); }}
    >
      {/* Error alert */}
      {status.type === "error" && (
        <div role="alert" lang="en" className="flex gap-3 bg-[var(--danger)]/10 px-5 py-4 text-base font-semibold text-[var(--danger)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{status.message}</span>
        </div>
      )}

      {/* ── What is being ordered (from sm up; a phone already has it right above the form) ── */}
      <div className="hidden gap-4 sm:flex">
        <div className="aspect-square w-20 shrink-0 bg-[var(--surface-soft)]">
          <img src={productImageUrl} alt={productName} width="80" height="80" className="h-full w-full object-cover object-top" />
        </div>
        <div className="min-w-0 flex-1">
          <p lang="en" className="text-base font-bold leading-snug text-[var(--ink)]">{productName}</p>
          <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
            {selectedVariant ? [selectedVariant.size, selectedVariant.color !== "Default" ? selectedVariant.color : null].filter(Boolean).join(" / ") : initialVariantLabel}
          </p>
          <p className="mt-1 font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{formatPaisa(unitPrice)}</p>
        </div>
      </div>

      {/* ── Size / Variant Selection ── */}
      {variants && variants.length > 1 && (
        <div className="grid gap-2">
          <span lang="en" className={LABEL}>Size</span>
          <div className="flex flex-wrap gap-2">
            {variants.map((v) => (
              <button
                key={v.id}
                type="button"
                disabled={v.availableQuantity !== undefined && v.availableQuantity < 1}
                onClick={() => setSelectedVariantId(v.id)}
                aria-pressed={v.id === selectedVariantId}
                className={`${CHIP} ${v.id === selectedVariantId ? PICKED : OPEN} disabled:cursor-not-allowed disabled:opacity-40`}
              >
                {variantName(v)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Billing fields ── */}
      <div lang="en" className="grid gap-4">
        <h3 className="text-base font-bold text-[var(--ink)]">Your details</h3>
        <label className="block">
          <span className={LABEL}>Your name *</span>
          <input className={FIELD} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Enter your name" />
        </label>
        <label className="block">
          <span className={LABEL}>Phone number *</span>
          <input
            className={`${FIELD} ${phone && !normalizedPhone.ok ? "border-[var(--danger)]" : ""}`}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputMode="tel"
            autoComplete="tel"
            placeholder="017XXXXXXXX"
          />
          <span className={`${HELP} ${normalizedPhone.ok ? "text-[var(--success)]" : phone ? "text-[var(--danger)]" : "text-[var(--ink-secondary)]"}`}>
            {phoneHelperText(phone)}
          </span>
        </label>
        <label className="block">
          <span className={LABEL}>Email *</span>
          <input
            className={`${FIELD} ${email && !normalizedEmail.ok ? "border-[var(--danger)]" : ""}`}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
          />
          <span className={`${HELP} ${normalizedEmail.ok ? "text-[var(--success)]" : email ? "text-[var(--danger)]" : "text-[var(--ink-secondary)]"}`}>
            {normalizedEmail.ok ? "Your receipt will be sent to this address." : email ? normalizedEmail.reason : "Used for your receipt and payment confirmation."}
          </span>
        </label>
        <label className="block">
          <span className={LABEL}>Delivery address *</span>
          <textarea className={`${FIELD} min-h-28 py-3 leading-relaxed`} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="House, road, area, district" />
        </label>
        <label className="block">
          <span className={LABEL}>Note (optional)</span>
          <input className={FIELD} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Any special instructions for this order" />
        </label>
      </div>

      {/* ── Quantity (after the details, before the total) ── */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <span lang="en" className="block text-base font-bold text-[var(--ink)]">Quantity</span>
          <span lang="en" className="block text-[13px] text-[var(--ink-secondary)]">How many would you like?</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Decrease quantity"
            onClick={() => setQty(q => Math.max(1, q - 1))}
            disabled={qty <= 1}
            className={`tap-44 flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg text-base font-bold disabled:cursor-not-allowed disabled:opacity-40 ${qty <= 1 ? "bg-[var(--surface-soft)] text-[var(--muted)]" : OPEN}`}
          >
            <span aria-hidden="true">-</span>
          </button>
          <span lang="en" className="w-8 text-center font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{qty}</span>
          <button
            type="button"
            aria-label="Increase quantity"
            onClick={() => setQty(q => q + 1)}
            className={`tap-44 flex h-11 w-11 cursor-pointer items-center justify-center rounded-lg text-base font-bold ${OPEN}`}
          >
            <span aria-hidden="true">+</span>
          </button>
        </div>
      </div>

      {/* ── Delivery area ── */}
      <fieldset lang="en">
        <legend className={LABEL}>Delivery area</legend>
        <div className="grid grid-cols-2 gap-3">
          {([
            ["inside_dhaka", "Inside Dhaka city", insideDhakaPaisa],
            ["outside_dhaka", "Outside Dhaka city", outsideDhakaPaisa],
          ] as const).map(([value, label, price]) => (
            <button
              key={value}
              type="button"
              onClick={() => setZone(value)}
              aria-pressed={zone === value}
              className={`tap-44 flex min-h-11 cursor-pointer flex-col items-center rounded-lg px-3 py-3 text-center transition ${zone === value ? PICKED : OPEN}`}
            >
              <span className="text-[13px] font-semibold">{label}</span>
              <span className="mt-1 text-xl font-extrabold tabular">{formatPaisa(price)}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {/* ── Order summary ── */}
      <div lang="en" className="grid gap-3 bg-[var(--surface-soft)] px-5 py-4 tabular">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-base text-[var(--ink)]">{productName} × {qty}</span>
          <strong className="text-base font-bold text-[var(--ink)]">{formatPaisa(subtotalPaisa)}</strong>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-base text-[var(--ink)]">Delivery</span>
          <strong className="text-base font-bold text-[var(--ink)]">{formatPaisa(shippingPaisa)}</strong>
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <span className="font-heading text-3xl font-extrabold text-[var(--ink)]">Total</span>
          <strong className="font-heading text-3xl font-extrabold text-[var(--ink)]">{formatPaisa(totalPaisa)}</strong>
        </div>
      </div>

      <p lang="en" className="text-base text-[var(--ink)]"><strong className="font-bold">Cash on delivery</strong>: pay when your parcel arrives</p>

      {/* ── Turnstile ── */}
      {turnstileSiteKey ? <div ref={turnstileRef} className="flex justify-center"></div> : null}

      {/* ── Submit ── */}
      <button
        type="submit"
        lang="en"
        disabled={!canSubmit}
        className="press tap-44 flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        {isPending ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}
        {isPending ? "Placing your order…" : `Confirm order · ${formatPaisa(totalPaisa)}`}
      </button>
    </form>
  );
}
