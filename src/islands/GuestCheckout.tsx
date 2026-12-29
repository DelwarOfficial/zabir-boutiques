import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, Loader2, Minus, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useLocalCart } from "../hooks/useLocalCart";
import { CartImage } from "./CartImage";
import { applyOutOfStockUpdate, fetchCartFromServer, readCart, readCartSessionId, writeVersion } from "../lib/cart-store";
import { captureCartVersion, reconcileCartState } from "../lib/cart-reconcile";
import { buildWhatsAppOrderUrl } from "../lib/whatsapp-order";
import { addPaisa, formatPaisa, type Paisa } from "../lib/money";
import { DELIVERY_CHARGE_PAISA } from "../lib/delivery-charges";
import { calculateVatPaisa } from "../lib/vat";
import { trackFunnel } from "../lib/funnel-client";
import { normalizeBangladeshPhone, phoneHelperText } from "../lib/phone";
import { normalizeEmail } from "../lib/email-address";
import { codLimitNote, codLimitPaisa } from "../lib/public-settings";
import { usePublicSettings } from "../hooks/usePublicSettings";
import { resolveShippingZone } from "../lib/checkout-pricing";

type DeliveryZone = "inside_dhaka" | "outside_dhaka";
type PaymentMethod = "cod" | "uddoktapay";
type CheckoutStatus =
  | { type: "idle" }
  | { type: "success"; orderNumber: string; totalPaisa?: number; redirectUrl?: string }
  | { type: "error"; code: string; message: string };

type StoredCoupon = {
  code?: string;
  discountPaisa?: number;
};

type CouponValidationResponse = {
  ok?: boolean;
  code?: string;
  discountPaisa?: number;
};


export function GuestCheckout({ turnstileSiteKey, insideDhakaPaisa, outsideDhakaPaisa, vatRatePercent, freeDeliveryThresholdPaisa, waNumber }: { turnstileSiteKey?: string; insideDhakaPaisa?: number; outsideDhakaPaisa?: number; vatRatePercent?: number; freeDeliveryThresholdPaisa?: number; waNumber?: string }) {
  const cart = useLocalCart();
  const publicSettings = usePublicSettings();
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [zone, setZone] = useState<DeliveryZone>("inside_dhaka");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cod");
  const [status, setStatus] = useState<CheckoutStatus>({ type: "idle" });
  const refusalRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (status.type === "error") refusalRef.current?.focus();
  }, [status]);
  const [couponCode, setCouponCode] = useState("");
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [removedNotice, setRemovedNotice] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentState, setConsentState] = useState<{ type: "idle" | "saved" }>({ type: "idle" });

  // Express checkout (C3): phone OTP → autofill last delivery profile.
  const [expressPhone, setExpressPhone] = useState("");
  const [expressCode, setExpressCode] = useState("");
  const [expressPending, setExpressPending] = useState(false);
  const [expressState, setExpressState] = useState<{ type: "idle" | "code" | "done" | "error"; message?: string }>({ type: "idle" });

  async function startExpress() {
    if (!expressPhone.trim()) return;
    setExpressPending(true);
    try {
      const res = await fetch("/api/me/verify-phone/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: expressPhone }),
      });
      const data = (await res.json().catch(() => null)) as null | { ok?: boolean; dev_code?: string; code?: string };
      if (data?.ok) {
        setExpressState({ type: "code" });
        if (data.dev_code) setExpressCode(String(data.dev_code));
      } else {
        setExpressState({ type: "error", message: data?.code === 'RATE_LIMITED' ? 'Too many attempts — try in a few minutes.' : 'Could not send the code.' });
      }
    } catch {
      setExpressState({ type: "error", message: 'Network problem — try again.' });
    } finally {
      setExpressPending(false);
    }
  }

  async function verifyExpress() {
    setExpressPending(true);
    try {
      const confirmRes = await fetch("/api/me/verify-phone/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: expressPhone, code: expressCode }),
      });
      const confirmData = (await confirmRes.json().catch(() => null)) as null | { ok?: boolean; token?: string; code?: string };
      if (!confirmData?.ok || !confirmData.token) {
        setExpressState({ type: "error", message: confirmData?.code === 'EXPIRED' ? 'Code expired — resend.' : confirmData?.code === 'TOO_MANY_ATTEMPTS' ? 'Too many attempts.' : 'Wrong code — check and retry.' });
        return;
      }
      const profileRes = await fetch("/api/me/checkout-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${confirmData.token}` },
        body: JSON.stringify({ phone: expressPhone }),
      });
      const profile = (await profileRes.json().catch(() => null)) as null | { ok?: boolean; found?: boolean; profile?: { name?: string; email?: string; address?: string; shippingZone?: string } };
      if (!profileRes.ok || !profile?.ok || !profile.found) {
        setExpressState({ type: "done" });
        return;
      }
      setName(profile.profile?.name || name);
      setEmail(profile.profile?.email || email);
      setAddress(profile.profile?.address || address);
      if (profile.profile?.shippingZone === 'outside_dhaka') setZone('outside_dhaka'); else setZone('inside_dhaka');
      setExpressState({ type: "done" });
    } catch {
      setExpressState({ type: "error", message: 'Network problem — try again.' });
    } finally {
      setExpressPending(false);
    }
  }

  // Server-cart reconciliation on mount [design F2/F3/F7]: the CartDO is the
  // order-ready source; remove unorderable rows (enrichItems 'Unknown'),
  // seed it from the local cart only when the server cart is empty, and
  // capture the DO version so later mutations don't 409. Never replace_all.
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/cart", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ action: "get" }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          items?: Array<{ variantId: string; quantity: number; title?: string }>;
          currentVersion?: number;
        };
        if (!data.ok || !Array.isArray(data.items)) return;
        const version = captureCartVersion(data);
        if (version !== null) writeVersion(version);
        const { unknownOnServer } = reconcileCartState(readCart(), data.items);
        // Post-removal emptiness, not pre-removal length: a ghost-only server
        // cart becomes empty after the removes below, and the local cart must
        // seed it then (otherwise fetchCartFromServer wipes local-only items).
        const orderableOnServer = data.items.filter((item) => !unknownOnServer.includes(item.variantId));
        let removed = 0;
        for (const variantId of unknownOnServer) {
          const r = await fetch("/api/cart", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ action: "remove", variantId }),
          });
          if (r.ok) removed++;
        }
        const localItems = readCart();
        if (orderableOnServer.length === 0 && localItems.length > 0) {
          for (const item of localItems) {
            await fetch("/api/cart", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ action: "add", variantId: item.variantId, quantity: item.quantity }),
            });
          }
        }
        if (removed > 0) {
          setRemovedNotice(`Removed ${removed} unavailable item${removed === 1 ? "" : "s"} from your cart.`);
        }
        void fetchCartFromServer();
      } catch {
        // Offline/stale: keep whatever the local cart shows; submit still
        // re-validates everything server-side.
      }
    })();
    void import('../lib/funnel-client').then(({ trackFunnel }) => trackFunnel('begin_checkout', cart.subtotalPaisa / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const shippingCosts = useMemo<Record<DeliveryZone, Paisa>>(() => ({
    inside_dhaka: (Number.isSafeInteger(insideDhakaPaisa) && insideDhakaPaisa! >= 0 ? insideDhakaPaisa! : 7000) as Paisa,
    outside_dhaka: (Number.isSafeInteger(outsideDhakaPaisa) && outsideDhakaPaisa! >= 0 ? outsideDhakaPaisa! : DELIVERY_CHARGE_PAISA.outside) as Paisa,
  }), [insideDhakaPaisa, outsideDhakaPaisa]);
  const freeDeliveryThreshold = (Number.isSafeInteger(freeDeliveryThresholdPaisa) && freeDeliveryThresholdPaisa! > 0 ? freeDeliveryThresholdPaisa! : 0);
  const idempotencyKeyRef = useRef<string | null>(null);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const turnstileWidgetId = useRef<string | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem('zb-coupon');
    if (saved) {
      try {
        const parsed = JSON.parse(saved) as StoredCoupon;
        if (parsed && parsed.code && typeof parsed.discountPaisa === 'number') {
          setCouponCode(parsed.code);
          setCouponDiscount(parsed.discountPaisa);
        }
      } catch {}
    }
  }, []);

  useEffect(() => {
    if (!couponCode) return;
    fetch('/api/checkout/validate-coupon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: couponCode, subtotalPaisa: cart.subtotalPaisa })
    })
      .then(res => res.json() as Promise<CouponValidationResponse>)
      .then(data => {
        if (data.ok && typeof data.code === "string" && typeof data.discountPaisa === "number") {
          setCouponDiscount(data.discountPaisa);
          localStorage.setItem('zb-coupon', JSON.stringify({ code: data.code, discountPaisa: data.discountPaisa }));
        } else {
          setCouponCode("");
          setCouponDiscount(0);
          localStorage.removeItem('zb-coupon');
        }
      })
      .catch(() => {});
  }, [cart.subtotalPaisa, couponCode]);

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
  // Required for every order: a COD order over the prepayment threshold is
  // escalated to partial_prepay server-side, and the payment provider will
  // not accept a charge without a real email.
  const normalizedEmail = useMemo(() => normalizeEmail(email), [email]);
  // The selection is only an estimate until an address is entered. Match the
  // server's address rule; a selected area must not promise a different total.
  const resolvedZone = address.trim() ? resolveShippingZone(address) : zone;
  const shippingPaisa = (freeDeliveryThreshold > 0 && cart.subtotalPaisa >= freeDeliveryThreshold ? 0 : shippingCosts[resolvedZone]) as Paisa;
  // Server parity: /api/checkout computes VAT on the discounted consideration
  // (Math.max(0, subtotal - discount)) with the same canonical function, so
  // the displayed total matches the authoritative charge even with coupons.
  const vatPaisa = calculateVatPaisa(Math.max(0, cart.subtotalPaisa - couponDiscount), vatRatePercent ?? 0);
  const totalPaisa = Math.max(0, addPaisa([cart.subtotalPaisa, shippingPaisa, vatPaisa]) - couponDiscount);
  // Checkout refuses cash on delivery above this total (lib/cod-limits.ts).
  const codLimit = codLimitPaisa(publicSettings);
  const codNote = codLimitNote(publicSettings);
  const codOverLimit = codLimit !== null && totalPaisa > codLimit;
  const totalQuantity = cart.items.reduce((sum, i) => sum + i.quantity, 0);
  const prepaymentRequired = totalQuantity > 2 && paymentMethod === "cod";
  const advancePaisa = prepaymentRequired ? ((totalPaisa + 1) >> 1) : 0;

  // RT-25: keep the CartDO contact current so abandoned-cart recovery has
  // a phone/email to work with (debounced; fire-and-forget is fine here).
  useEffect(() => {
    if (!normalizedPhone.ok) return;
    const t = setTimeout(() => {
      void fetch('/api/cart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'contact',
          customerContact: {
            name: name.trim(),
            phone: normalizedPhone.phone,
            email: normalizedEmail.ok ? normalizedEmail.email : '',
            consent_status: consentChecked ? 'allowed' : 'unknown',
          },
        }),
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(t);
  }, [name, normalizedPhone, normalizedEmail, consentChecked]);

  const contactValid = name.trim().length >= 2 && normalizedPhone.ok && normalizedEmail.ok;
  const deliveryValid = address.trim().length >= 8;
  const canSubmit = cart.items.length > 0 && contactValid && deliveryValid && !isPending;

  // What is still missing, in the order the fields are read. After Place order is pressed the
  // list appears at the top of the form and takes focus, and each field says it about itself.
  const problems = [
    ...(name.trim().length < 2 ? [{ id: "checkout-name", message: "Enter your full name" }] : []),
    ...(!normalizedPhone.ok ? [{ id: "checkout-phone", message: phone ? phoneHelperText(phone) : "Enter your phone number" }] : []),
    ...(!normalizedEmail.ok ? [{ id: "checkout-email", message: email ? normalizedEmail.reason : "Enter your email address" }] : []),
    ...(address.trim().length < 8 ? [{ id: "checkout-address", message: "Enter your full address" }] : []),
  ];
  // Zero until the first attempt. Each further attempt brings the list back into view.
  const [attempts, setAttempts] = useState(0);
  const summaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (attempts > 0 && problems.length > 0) summaryRef.current?.focus();
  }, [attempts]);
  const invalid = (isInvalid: boolean) => attempts > 0 && isInvalid;

  function submitCheckout() {
    if (!canSubmit || !normalizedPhone.ok) {
      setAttempts((count) => count + 1);
      return;
    }
    const phoneE164 = normalizedPhone.phone;
    setStatus({ type: "idle" });

    startTransition(async () => {
      try {
        if (!idempotencyKeyRef.current) {
          idempotencyKeyRef.current = crypto.randomUUID();
        }
        const idempotencyKey = idempotencyKeyRef.current;

        async function postCheckout(method: PaymentMethod | "partial_prepay") {
          const turnstile = turnstileWidgetId.current ? (window as any).turnstile?.getResponse(turnstileWidgetId.current) ?? "" : "";
          const sessionId = readCartSessionId();
          return fetch("/api/checkout", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": idempotencyKey,
            },
            body: JSON.stringify({
              session_id: sessionId,
              customer: {
                name: name.trim(),
                phone: phoneE164,
                email: normalizedEmail.ok ? normalizedEmail.email : "",
                address: address.trim(),
              },
              coupon_code: couponCode || undefined,
              payment_method: method,
              shipping_zone: resolvedZone,
              turnstile,
            }),
          });
        }

        let response = await postCheckout(paymentMethod);
        let payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          code?: string;
          message?: string;
          order_number?: string;
          total_paisa?: number;
          checkout_url?: string;
          failed_cart_index?: number;
          available_quantity?: number;
        };

        if (response.status === 402 && payload.code === "PREPAYMENT_REQUIRED") {
          response = await postCheckout("partial_prepay");
          payload = (await response.json().catch(() => ({}))) as typeof payload;
        }

        if (response.status === 202) {
          setStatus({
            type: "error",
            code: "CHECKOUT_PROCESSING",
            message: "Your order is still processing. Please wait a moment and try again.",
          });
          return;
        }

        if (!response.ok || !payload.ok) {
          if (payload.code === "OUT_OF_STOCK" && typeof payload.failed_cart_index === "number" && payload.failed_cart_index >= 0) {
            const failedLine = cart.items[payload.failed_cart_index];
            if (failedLine) {
              applyOutOfStockUpdate(failedLine.variantId, payload.available_quantity ?? 0);
            }
            setStatus({
              type: "error",
              code: "OUT_OF_STOCK",
              message: payload.message || "One cart item just went out of stock. We updated your cart with the latest available quantity.",
            });
            return;
          }
          setStatus({ type: "error", code: payload.code || "CHECKOUT_FAILED", message: payload.message || "Checkout failed. Please try again." });
          return;
        }

        idempotencyKeyRef.current = null;
        cart.clear();
        localStorage.removeItem('zb-coupon');
        trackFunnel('purchase', totalPaisa / 100);
        setStatus({ type: "success", orderNumber: payload.order_number || "Pending", totalPaisa: payload.total_paisa, redirectUrl: payload.checkout_url });
        if (payload.checkout_url) {
          window.setTimeout(() => { window.location.href = payload.checkout_url as string; }, 1500);
        }
      } catch {
        setStatus({ type: "error", code: "NETWORK_ERROR", message: "Network problem. Your cart is still saved offline on this device." });
      }
    });
  }

  if (status.type === "success") {
    // The server has created the order and queued its confirmation email; nothing else is promised.
    return (
      <section lang="en" className="py-6">
        <CheckCircle2 className="h-10 w-10 text-[var(--success)]" aria-hidden="true" />
        <h1 className="mt-4 font-heading text-[clamp(2.75rem,5.2vw,4.5rem)] font-extrabold leading-[1.02] tracking-tight text-[var(--ink)]">Order placed!</h1>
        <p className="mt-4 text-base font-semibold text-[var(--ink-secondary)]">Your order number</p>
        <p className="mt-1 font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{status.orderNumber}</p>
        {Number.isSafeInteger(status.totalPaisa) && status.totalPaisa! >= 0 ? (
          <p className="mt-4 text-xl font-semibold tabular text-[var(--ink)]">Order total <span>{formatPaisa(status.totalPaisa as Paisa)}</span></p>
        ) : null}
        <p className="mt-4 max-w-md text-xl leading-relaxed text-[var(--ink)]">Your cart has been cleared. Your receipt is on its way to your email.</p>
    {/* The shop's own practice, confirmed by the owner: each order is confirmed by phone or WhatsApp. */}
    <p className="mt-2 max-w-md text-base leading-relaxed text-[var(--ink-secondary)]">We may call or message you on WhatsApp to confirm your order.</p>

        {consentState.type === "idle" ? (
          <div className="mt-6 max-w-md bg-[var(--surface-soft)] p-5 sm:p-6">
            <label className="flex items-start gap-3 text-base leading-relaxed text-[var(--ink)]">
              <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} className="mt-1 h-5 w-5 accent-[var(--brand)]" />
              <span>Would you like news of new arrivals and offers by WhatsApp/SMS? You can opt out at any time.</span>
            </label>
            <button
              type="button"
              disabled={!consentChecked || consentSaving}
              onClick={async () => {
                setConsentSaving(true);
                try {
                  const res = await fetch("/api/me/consent", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ phone, order_number: status.orderNumber, granted: true }),
                  });
                  setConsentState(res.ok ? { type: "saved" } : { type: "idle" });
                } catch {
                  setConsentState({ type: "idle" });
                } finally {
                  setConsentSaving(false);
                }
              }}
              className="press tap-44 mt-4 inline-flex h-12 cursor-pointer items-center rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {consentSaving ? "Saving…" : "Yes, save my number"}
            </button>
          </div>
        ) : (
          <p role="status" className="mt-4 text-base font-semibold text-[var(--success)]">Saved.</p>
        )}
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <a href={`/order-track?order_number=${status.orderNumber}`} className="press tap-44 inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] no-underline hover:bg-[var(--primary-hover)]">
            Track order <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
          <a href="/" className="press tap-44 inline-flex h-12 items-center justify-center rounded-lg bg-[var(--surface-soft)] px-6 text-base font-bold text-[var(--ink)] no-underline hover:bg-[var(--brand-light)]">
            Continue shopping
          </a>
        </div>
        {status.redirectUrl && (
          <p className="mt-4 text-base text-[var(--ink-secondary)]">Taking you to the payment page…</p>
        )}
      </section>
    );
  }

  const insideLabel = "Inside Dhaka city";
  const outsideLabel = "Outside Dhaka city";
  const zoneLabel = resolvedZone === "inside_dhaka" ? insideLabel : outsideLabel;
  const paymentLabel = paymentMethod === "cod" ? "Cash on delivery" : "Online payment (UddoktaPay)";

  // The storefront draws its own round fields; the shared .control class has its own corners.
  const FIELD = "h-12 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-5 text-base text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--brand)]";
  const LABEL = "mb-1 block text-[13px] font-semibold text-[var(--ink-secondary)]";
  const HELP = "mt-1 block text-base font-semibold";
  const PICKED = "bg-[var(--primary)] text-[var(--primary-text)]";
  const OPEN = "bg-[var(--surface-soft)] text-[var(--ink)] hover:bg-[var(--brand-light)]";

  return (
    <section className="grid gap-8">
      <header>
        <h1 lang="en" className="font-heading text-[clamp(2.75rem,5.2vw,4.5rem)] font-extrabold leading-[1.02] tracking-tight text-[var(--ink)]">Place your order</h1>
        <p lang="en" className="mt-3 max-w-md text-xl leading-relaxed text-[var(--ink)]">No login or account needed. Order now and pay when your parcel arrives.</p>
        <a href="/orders" lang="en" className="tap-44 mt-3 inline-flex items-center gap-1 text-base font-semibold text-[var(--brand)] underline underline-offset-4 hover:text-[var(--brand-strong)]">
          My orders <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </a>
      </header>

      {removedNotice ? (
        <div role="status" className="flex gap-3 bg-[var(--brand-light)] px-5 py-4 text-base font-semibold text-[var(--ink)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
          <span>{removedNotice}</span>
        </div>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <form
          className="grid gap-8"
          onSubmit={(event) => {
            event.preventDefault();
            submitCheckout();
          }}
        >
          {attempts > 0 && problems.length > 0 ? (
            <div
              ref={summaryRef}
              role="alert"
              tabIndex={-1}
              aria-labelledby="checkout-problems-title"
              className="grid gap-2 bg-[var(--danger)]/10 px-5 py-4 outline-none"
            >
              <h2 id="checkout-problems-title" lang="en" className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">There is a problem</h2>
              <ul lang="en" className="grid gap-1 text-base font-semibold text-[var(--danger)]">
                {problems.map((problem) => (
                  <li key={problem.id}>
                    <a
                      href={`#${problem.id}`}
                      className="tap-44 inline-flex items-center underline underline-offset-4 hover:text-[var(--brand-strong)]"
                      onClick={(event) => {
                        event.preventDefault();
                        document.getElementById(problem.id)?.focus();
                      }}
                    >
                      {problem.message}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
      {/* Returning-customer express autofill (C3): phone OTP -> profile. */}
      <section lang="en" className="bg-[var(--surface-soft)] p-5 sm:p-6">
          <h2 className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Ordered before?</h2>
          <p className="mt-1 text-base text-[var(--ink-secondary)]">Send a code to the phone number from your last order and we'll fill in your name, address and email.</p>
        {expressState.type === "idle" ? (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              value={expressPhone}
              onChange={(e) => setExpressPhone(e.target.value)}
              inputMode="tel"
              placeholder="017XXXXXXXX"
              autoComplete="tel"
              className={`${FIELD} sm:max-w-xs`}
              aria-label="Phone number from a previous order"
            />
            <button type="button" onClick={startExpress} disabled={expressPending} className="press tap-44 inline-flex h-12 cursor-pointer items-center justify-center rounded-lg bg-[var(--bg)] px-6 text-base font-bold text-[var(--ink)] hover:bg-[var(--brand-light)] disabled:cursor-not-allowed disabled:opacity-50">
              {expressPending ? "Sending…" : "Send code"}
            </button>
          </div>
        ) : expressState.type === "code" ? (
          <div className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              value={expressCode}
              onChange={(e) => setExpressCode(e.target.value)}
              inputMode="numeric"
              placeholder="6-digit code"
              autoComplete="one-time-code"
              className={`${FIELD} sm:max-w-[12rem]`}
              aria-label="Verification code"
            />
            <button type="button" onClick={verifyExpress} disabled={expressPending} className="press tap-44 inline-flex h-12 cursor-pointer items-center justify-center rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-50">
              {expressPending ? "Verifying…" : "Fill in my details"}
            </button>
          </div>
        ) : expressState.type === "done" ? (
          <p role="status" className="mt-3 text-base font-semibold text-[var(--success)]">Your details were filled in from your last order. Please check them below.</p>
        ) : (
          <p role="alert" className="mt-3 text-base font-semibold text-[var(--danger)]">{expressState.message}</p>
        )}
      </section>

          <section lang="en" className="grid gap-4">
              <h2 className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Contact</h2>
              <label className="block">
                <span className={LABEL}>Full name *</span>
                <input
                  id="checkout-name"
                  className={`${FIELD} ${invalid(name.trim().length < 2) ? "border-[var(--danger)]" : ""}`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="name"
                  placeholder="Enter your name"
                  aria-invalid={invalid(name.trim().length < 2)}
                  aria-describedby="checkout-name-help"
                />
                <span id="checkout-name-help" className={`${HELP} ${invalid(name.trim().length < 2) ? "text-[var(--danger)]" : "text-[var(--ink-secondary)]"}`}>
                  {invalid(name.trim().length < 2) ? "Enter your full name." : ""}
                </span>
              </label>
              <label className="block">
                <span className={LABEL}>Phone number *</span>
                <input
                  id="checkout-phone"
                  className={`${FIELD} ${phone && !normalizedPhone.ok ? "border-[var(--danger)]" : ""}`}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  inputMode="tel"
                  autoComplete="tel"
                  aria-label="Phone number"
                  aria-invalid={invalid(!normalizedPhone.ok)}
                  aria-describedby="checkout-phone-help"
                  placeholder="017XXXXXXXX"
                />
                <span id="checkout-phone-help" className={`${HELP} ${normalizedPhone.ok ? "text-[var(--success)]" : phone || invalid(!normalizedPhone.ok) ? "text-[var(--danger)]" : "text-[var(--ink-secondary)]"}`}>
                  {attempts > 0 && !phone ? "Enter your phone number." : phoneHelperText(phone)}
                </span>
              </label>
              <label className="block">
                <span className={LABEL}>Email *</span>
                <input
                  id="checkout-email"
                  className={`${FIELD} ${email && !normalizedEmail.ok ? "border-[var(--danger)]" : ""}`}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="ayesha@example.com"
                  aria-invalid={invalid(!normalizedEmail.ok)}
                  aria-describedby="checkout-email-help"
                />
                <span id="checkout-email-help" className={`${HELP} ${normalizedEmail.ok ? "text-[var(--success)]" : email || invalid(!normalizedEmail.ok) ? "text-[var(--danger)]" : "text-[var(--ink-secondary)]"}`}>
                  {attempts > 0 && !email ? "Enter your email address." : normalizedEmail.ok ? "Your receipt will be sent to this address." : email ? normalizedEmail.reason : "Used for your receipt and payment confirmation."}
                </span>
              </label>
            </section>

          <section lang="en" className="grid gap-4">
              <h2 className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Delivery</h2>
              <label className="block">
                <span className={LABEL}>Delivery address *</span>
                <textarea
                  id="checkout-address"
                  className={`${FIELD} min-h-28 resize-none py-3 leading-relaxed ${invalid(address.trim().length < 8) ? "border-[var(--danger)]" : ""}`}
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder="House, road, area, district"
                  aria-invalid={invalid(address.trim().length < 8)}
                  aria-describedby="checkout-address-help"
                />
                <span id="checkout-address-help" className={`${HELP} ${invalid(address.trim().length < 8) ? "text-[var(--danger)]" : "text-[var(--ink-secondary)]"}`}>
                  {invalid(address.trim().length < 8) ? "Enter your full address." : ""}
                </span>
              </label>

              <fieldset>
                <legend className={LABEL}>Delivery area</legend>
                <p aria-live="polite" className="mb-3 text-[13px] text-[var(--ink-secondary)]">
                  {address.trim() ? `Delivery area is based on your address: ${zoneLabel}. The total below includes this charge.` : "Enter your address to calculate the delivery charge."}
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {([
                    ["inside_dhaka", insideLabel],
                    ["outside_dhaka", outsideLabel],
                  ] as const).map(([value, label]) => { const price = shippingCosts[value]; return (
                    <button
                      key={String(value)}
                      type="button"
                      onClick={() => setZone(value as DeliveryZone)}
                      disabled={!!address.trim()}
                      aria-pressed={resolvedZone === value}
                      className={`tap-44 flex min-h-11 cursor-pointer disabled:cursor-default flex-col items-center rounded-lg px-3 py-3 text-center transition ${resolvedZone === value ? PICKED : OPEN}`}
                    >
                      <span className="text-[13px] font-semibold">{label}</span>
                      <span className="mt-1 text-xl font-extrabold tabular">{formatPaisa(price as Paisa)}</span>
                    </button>
                  )})}
                </div>
              </fieldset>
            </section>

          <section lang="en" className="grid gap-4">
              <h2 className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Payment</h2>
              <fieldset>
                <legend className="sr-only">Payment method</legend>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    ["cod", "Cash on delivery"],
                    ["uddoktapay", "Online payment (UddoktaPay)"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setPaymentMethod(value as PaymentMethod)}
                      aria-pressed={paymentMethod === value}
                      className={`tap-44 flex min-h-12 cursor-pointer items-center justify-center rounded-lg px-4 py-3 text-center text-base font-bold leading-snug transition ${paymentMethod === value ? PICKED : OPEN}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>

              {codNote ? <p className="text-base leading-relaxed text-[var(--ink-secondary)]">{codNote}</p> : null}
              {codOverLimit ? (
                <div role="status" className="flex gap-3 bg-[var(--brand-light)] px-5 py-4 text-base font-semibold text-[var(--ink)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                  <p>This total is above the cash-on-delivery limit of {formatPaisa(codLimit as Paisa)}. Pay online to confirm.</p>
                </div>
              ) : null}

              {prepaymentRequired ? (
                <div role="status" className="flex gap-3 bg-[var(--brand-light)] px-5 py-4 text-base font-semibold text-[var(--ink)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                  <div>
                    <p>Orders of three or more items need a 50% advance to confirm. The rest is paid on delivery.</p>
                    <p className="mt-2 tabular">Advance: {formatPaisa(advancePaisa)} · Balance (cash on delivery): {formatPaisa(totalPaisa - advancePaisa)}</p>
                  </div>
                </div>
              ) : null}
            </section>

          <section lang="en" className="grid gap-4">
              <h2 className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Review and place order</h2>

              <dl className="grid gap-4 text-[var(--ink)]">
                <div>
                  <dt className="text-[13px] font-semibold text-[var(--ink-secondary)]">Name</dt>
                  <dd className="font-semibold">{name || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[13px] font-semibold text-[var(--ink-secondary)]">Phone</dt>
                  <dd className="font-semibold tabular">{normalizedPhone.ok ? normalizedPhone.phone : "—"}</dd>
                </div>
                <div>
                  <dt className="text-[13px] font-semibold text-[var(--ink-secondary)]">Address</dt>
                  <dd className="font-semibold">{address || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[13px] font-semibold text-[var(--ink-secondary)]">Area</dt>
                  <dd className="font-semibold">{zoneLabel}</dd>
                </div>
                <div>
                  <dt className="text-[13px] font-semibold text-[var(--ink-secondary)]">Payment</dt>
                  <dd className="font-semibold">{paymentLabel}</dd>
                </div>
              </dl>

              {turnstileSiteKey ? <div ref={turnstileRef} className="mb-3"></div> : null}

              {status.type === "error" ? (
                <div ref={refusalRef} tabIndex={-1} role="alert" className="flex gap-3 bg-[var(--danger)]/10 px-5 py-4 text-base font-semibold text-[var(--danger)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{status.message}</span>
                </div>
              ) : null}
            </section>

              <p className="text-[13px] text-[var(--ink-secondary)]">After you order, we may call or message you on WhatsApp to confirm it.</p>

              {/* On a phone the order button stays in reach from the top of the form: it is a child of the
                  form itself, so it can stick to the bottom of the screen while the form is in view. It takes
                  the place of the bottom navigation on this page. */}
              <div className="sticky bottom-0 z-30 -mx-4 bg-[var(--bg)] px-4 py-3 sm:mx-0 sm:p-0 md:static md:bg-transparent">
                <button
                  type="submit"
                  lang="en"
                  disabled={cart.items.length === 0 || isPending}
                  className="press tap-44 flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isPending ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}
                  {isPending ? "Placing your order…" : `Place order · ${formatPaisa(totalPaisa)}`}
                </button>
              </div>
          </form>

        <aside lang="en" className="bg-[var(--surface-soft)] p-5 sm:p-6 lg:sticky lg:top-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Your cart</h2>
            <span className="text-base text-[var(--ink-secondary)]">{cart.itemCount} {cart.itemCount === 1 ? 'item' : 'items'}</span>
          </div>
          {cart.items.length === 0 ? (
            <p className="mt-4 text-xl leading-relaxed text-[var(--ink)]">Your cart is empty.</p>
          ) : (
            <ul className="mt-5 grid gap-5">
              {cart.items.map((item) => (
                <li key={item.variantId} className="grid grid-cols-[56px_1fr_auto] gap-3">
                  <div className="aspect-square overflow-hidden bg-[var(--bg)]">
                    <CartImage src={item.imageUrl} title={item.title} />
                  </div>
                  <div className="min-w-0">
                    <p lang="en" className="line-clamp-2 text-base font-bold leading-snug text-[var(--ink)]">{item.title}</p>
                    <p className="text-[13px] font-semibold text-[var(--ink-secondary)]">{item.variantLabel}</p>
                    <p className="mt-1 tabular text-base font-bold text-[var(--ink)]">{formatPaisa(item.unitPricePaisa * item.quantity)}</p>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <button
                      type="button"
                      className="tap-44 grid h-10 w-10 cursor-pointer place-items-center rounded-lg bg-[var(--bg)] text-[var(--ink)] hover:bg-[var(--brand-light)] disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => cart.updateQuantity(item.variantId, item.quantity + 1)}
                      disabled={typeof item.availableQuantity === "number" && item.availableQuantity > 0 && item.quantity >= item.availableQuantity}
                      aria-label={typeof item.availableQuantity === "number" && item.quantity >= item.availableQuantity ? "No more available" : "Increase quantity"}
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="font-heading text-3xl font-extrabold tabular text-[var(--ink)]">{item.quantity}</span>
                    <button
                      type="button"
                      className="tap-44 grid h-10 w-10 cursor-pointer place-items-center rounded-lg bg-[var(--bg)] text-[var(--ink)] hover:bg-[var(--brand-light)]"
                      onClick={() => cart.updateQuantity(item.variantId, item.quantity - 1)}
                      aria-label={item.quantity > 1 ? "Decrease quantity" : "Remove item"}
                    >
                      {item.quantity > 1 ? <Minus className="h-4 w-4" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-5 grid gap-2 tabular text-[var(--ink)]">
            <div className="flex items-baseline justify-between gap-4"><span>Subtotal</span><strong className="font-bold">{formatPaisa(cart.subtotalPaisa)}</strong></div>
            <div className="flex items-baseline justify-between gap-4"><span>Delivery</span><strong className="font-bold">{formatPaisa(shippingPaisa)}</strong></div>
            {vatPaisa > 0 && (
              <div className="flex items-baseline justify-between gap-4"><span>VAT ({vatRatePercent}%)</span><strong className="font-bold">{formatPaisa(vatPaisa)}</strong></div>
            )}
            {couponDiscount > 0 && (
              <div className="flex items-baseline justify-between gap-4 font-semibold text-[var(--success)]">
                <span>Coupon discount ({couponCode})</span>
                <span>-{formatPaisa(couponDiscount)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-4"><span className="font-heading text-3xl font-extrabold">Total</span><strong className="font-heading text-3xl font-extrabold">{formatPaisa(totalPaisa)}</strong></div>
          </div>
        </aside>
      </div>

      {(() => {
        const wa = buildWhatsAppOrderUrl({ items: cart.items.map((i) => ({ title: i.title, quantity: i.quantity, variantLabel: i.variantLabel, unitPricePaisa: i.unitPricePaisa })), subtotalPaisa: cart.subtotalPaisa, waNumber: waNumber ?? '' });
        return wa ? (
          <a href={wa} target="_blank" rel="noopener noreferrer" lang="en" className="press tap-44 flex h-12 items-center justify-center gap-2 rounded-lg bg-[var(--surface-soft)] px-6 text-base font-bold text-[var(--ink)] no-underline hover:bg-[var(--brand-light)]">
            Send this order on WhatsApp
          </a>
        ) : null;
      })()}
    </section>
  );
}
