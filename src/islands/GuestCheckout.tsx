import { AlertTriangle, ArrowRight, CheckCircle2, ChevronRight, Loader2, Minus, Package, Plus, ShieldCheck, Sparkles, Trash2, Truck, User } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useLocalCart } from "../hooks/useLocalCart";
import { applyOutOfStockUpdate, fetchCartFromServer, readCart, readCartSessionId, writeVersion } from "../lib/cart-store";
import { captureCartVersion, reconcileCartState } from "../lib/cart-reconcile";
import { buildWhatsAppOrderUrl } from "../lib/whatsapp-order";
import { addPaisa, formatPaisa, type Paisa } from "../lib/money";
import { calculateVatPaisa } from "../lib/vat";
import { trackFunnel } from "../lib/funnel-client";
import { normalizeBangladeshPhone, phoneHelperText } from "../lib/phone";
import { normalizeEmail } from "../lib/email-address";

type DeliveryZone = "inside_dhaka" | "outside_dhaka";
type PaymentMethod = "cod" | "uddoktapay";
type CheckoutStatus =
  | { type: "idle" }
  | { type: "success"; orderNumber: string; redirectUrl?: string }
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
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [zone, setZone] = useState<DeliveryZone>("inside_dhaka");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cod");
  const [status, setStatus] = useState<CheckoutStatus>({ type: "idle" });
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
    outside_dhaka: (Number.isSafeInteger(outsideDhakaPaisa) && outsideDhakaPaisa! >= 0 ? outsideDhakaPaisa! : 13000) as Paisa,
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
  const shippingPaisa = (freeDeliveryThreshold > 0 && cart.subtotalPaisa >= freeDeliveryThreshold ? 0 : shippingCosts[zone]) as Paisa;
  // Server parity: /api/checkout computes VAT on the discounted consideration
  // (Math.max(0, subtotal - discount)) with the same canonical function, so
  // the displayed total matches the authoritative charge even with coupons.
  const vatPaisa = calculateVatPaisa(Math.max(0, cart.subtotalPaisa - couponDiscount), vatRatePercent ?? 0);
  const totalPaisa = Math.max(0, addPaisa([cart.subtotalPaisa, shippingPaisa, vatPaisa]) - couponDiscount);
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

  function submitCheckout() {
    if (!canSubmit || !normalizedPhone.ok) return;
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
              shipping_zone: zone,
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
        setStatus({ type: "success", orderNumber: payload.order_number || "Pending", redirectUrl: payload.checkout_url });
        if (payload.checkout_url) {
          window.setTimeout(() => { window.location.href = payload.checkout_url as string; }, 1500);
        }
      } catch {
        setStatus({ type: "error", code: "NETWORK_ERROR", message: "Network problem. Your cart is still saved offline on this device." });
      }
    });
  }

  if (status.type === "success") {
    return (
      <section className="max-w-xl mx-auto text-center py-12 fade-up">
        <div className="relative mx-auto h-24 w-24 grid place-items-center rounded-full bg-[var(--success)]/10 pop">
          <div className="absolute inset-0 rounded-full pulse-ring" aria-hidden="true"></div>
          <CheckCircle2 className="h-12 w-12 text-[var(--success)]" aria-hidden="true" />
        </div>
          <h1 className="mt-6 text-3xl font-extrabold tracking-tight">অর্ডার সফল!</h1>
        <p className="mt-2 text-sm text-[var(--muted)]">আপনার অর্ডার নম্বর</p>
        <p className="mt-1 font-mono text-xl font-bold text-[var(--brand)] tracking-wider">{status.orderNumber}</p>
        <p className="mt-4 text-sm text-[var(--muted)]">কার্ট খালি রাখা হয়েছে। কনফার্মেশন এসএমএস/WhatsApp-এ পৌঁছে যাবে।</p>

        {consentState.type === "idle" ? (
          <div className="mt-6 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4 text-left">
            <label className="flex items-start gap-2 text-sm font-semibold">
              <input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--brand)]" />
              <span>নতুন পোশাক ও অফারের খবর WhatsApp/SMS-এ চান? যখন চান বন্ধ করাতে পারবেন।</span>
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
              className="press mt-3 inline-flex h-10 items-center rounded-full bg-[var(--brand)] px-5 text-xs font-bold text-white disabled:opacity-40"
            >
              {consentSaving ? "সেভ হচ্ছে…" : "হ্যাঁ, নম্বরটি সেভ করুন"}
            </button>
          </div>
        ) : (
          <p className="mt-4 text-xs font-bold text-[var(--success)]">✓ সেভ হয়েছে — নতুন কালেকশনের খবর সবার আগে পাবেন।</p>
        )}
        <div className="mt-8 flex flex-col sm:flex-row gap-2 justify-center">
          <a href={`/order-track?number=${status.orderNumber}`} className="press inline-flex items-center justify-center gap-2 rounded-full bg-[var(--brand)] text-white px-6 h-12 text-sm font-bold">
            অর্ডার ট্র্যাক করুন <ArrowRight className="h-4 w-4" />
          </a>
          <a href="/" className="press inline-flex items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-6 h-12 text-sm font-semibold text-[var(--ink)]">
            আরও কিনুন
          </a>
        </div>
        {status.redirectUrl && (
          <p className="mt-4 text-xs text-[var(--muted)]">
            <span className="dots" aria-hidden="true"><span></span><span></span><span></span></span> Redirecting to payment…
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-5 fade-up">
      <header className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-[var(--brand)] flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Guest checkout
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">Place order without login</h1>
          <p className="mt-1 text-sm text-[var(--muted)]">Cash on Delivery by default · No OTP, no account.</p>
        </div>
        <a href="/orders" className="chip press tap-44 inline-flex items-center">My orders <ChevronRight className="h-3 w-3" aria-hidden="true" /></a>
      </header>

      {removedNotice ? (
        <div className="flex gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-soft)] p-3 text-sm font-semibold text-[var(--ink)] fade-in" role="status">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
          <span>{removedNotice}</span>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <form
          className="shell-card space-y-4 p-4 sm:p-5"
          onSubmit={(event) => {
            event.preventDefault();
            submitCheckout();
          }}
        >
      {/* Returning-customer express autofill (C3): phone OTP → profile. */}
      <section className="rounded-xl border border-[var(--line)] bg-[var(--surface-soft)] p-4">
          <h2 className="text-sm font-extrabold flex items-center gap-2"><Sparkles className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" /> আগে অর্ডার করেছেন?</h2>
        {expressState.type === "idle" ? (
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              value={expressPhone}
              onChange={(e) => setExpressPhone(e.target.value)}
              inputMode="tel"
              placeholder="017XXXXXXXX"
              autoComplete="tel"
              className="control sm:max-w-xs"
              aria-label="Phone used for a previous order"            />
            <button type="button" onClick={startExpress} disabled={expressPending} className="press tap-44 inline-flex h-11 items-center rounded-full border border-[var(--brand)] px-5 text-sm font-bold text-[var(--brand)] disabled:opacity-50">
              {expressPending ? "পাঠানো হচ্ছে…" : "কোড পাঠান"}
            </button>
          </div>
        ) : expressState.type === "code" ? (
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              value={expressCode}
              onChange={(e) => setExpressCode(e.target.value)}
              inputMode="numeric"
              placeholder="6-digit code"
              autoComplete="one-time-code"
              className="control sm:max-w-[12rem]"
              aria-label="Verification code"
            />
            <button type="button" onClick={verifyExpress} disabled={expressPending} className="press tap-44 inline-flex h-11 items-center rounded-full bg-[var(--brand)] px-5 text-sm font-bold text-white disabled:opacity-50">
              {expressPending ? "যাচাই হচ্ছে…" : "ডিটেইলস অটোফিল করুন"}
            </button>
          </div>
        ) : expressState.type === "done" ? (
          <p className="mt-2 text-xs font-bold text-[var(--success)]">✓ শেষ অর্ডার থেকে ডিটেইলস ভরা হয়েছে — নিচে মিলিয়ে নিন।</p>
        ) : (
          <p className="mt-2 text-xs font-bold text-[var(--danger)]">{expressState.message}</p>
        )}
      </section>

          <section className="space-y-4 fade-in">
              <h2 className="text-base font-extrabold flex items-center gap-2"><User className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" /> Contact</h2>
              <label className="block">
                <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Customer Name</span>
                <input className="control" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" placeholder="Ayesha Rahman" />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Phone Number</span>
                <input
                  className={`control ${phone && !normalizedPhone.ok ? "border-[var(--danger)]" : ""}`}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  inputMode="tel"
                  autoComplete="tel"
                  aria-label="Customer phone"
                  placeholder="017XXXXXXXX"
                />
                <span className={`mt-1 block text-xs font-semibold ${normalizedPhone.ok ? "text-[var(--success)]" : phone ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
                  {phoneHelperText(phone)}
                </span>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Email Address</span>
                <input
                  className={`control ${email && !normalizedEmail.ok ? "border-[var(--danger)]" : ""}`}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="ayesha@example.com"
                />
                <span className={`mt-1 block text-xs font-semibold ${normalizedEmail.ok ? "text-[var(--success)]" : email ? "text-[var(--danger)]" : "text-[var(--muted)]"}`}>
                  {normalizedEmail.ok ? "Receipt will be sent here." : email ? normalizedEmail.reason : "Used for your receipt and payment confirmation."}
                </span>
              </label>
            </section>

          <section className="space-y-4 fade-in">
              <h2 className="text-base font-extrabold flex items-center gap-2"><Truck className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" /> Delivery</h2>
              <label className="block">
                <span className="mb-1 block text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Shipping Address</span>
                <textarea className="control min-h-28 resize-none py-3" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="House, road, area, district" />
              </label>

              <fieldset>
                <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Estimated Delivery Zone</legend>
                <p className="mb-2 text-xs font-semibold text-[var(--muted)]">Final delivery charge is confirmed from your address at order time.</p>
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--surface-soft)] p-1">
                  {([
                    ["inside_dhaka", "Inside Dhaka"],
                    ["outside_dhaka", "Outside Dhaka"],
                  ] as const).map(([value, label]) => { const price = shippingCosts[value]; return (
                    <button
                      key={String(value)}
                      type="button"
                      onClick={() => setZone(value as DeliveryZone)}
                      className={`press tap-44 rounded-lg px-3 py-3 text-left text-sm font-bold transition ${
                        zone === value ? "bg-[var(--surface)] text-[var(--brand)] shadow-sm" : "bg-[var(--surface-soft)] text-[var(--muted)]"
                      }`}
                    >
                      {label}
                      <span className="block text-xs font-bold tabular">{formatPaisa(price as Paisa)}</span>
                    </button>
                  )})}
                </div>
              </fieldset>
            </section>

          <section className="space-y-4 fade-in">
              <h2 className="text-base font-extrabold flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" /> Payment</h2>
              <fieldset>
                <legend className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">Payment Method</legend>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ["cod", "Cash on Delivery"],
                    ["uddoktapay", "UddoktaPay"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setPaymentMethod(value as PaymentMethod)}
                      className={`press tap-44 min-h-14 rounded-xl border px-3 text-sm font-bold transition ${
                        paymentMethod === value ? "border-[var(--brand)] bg-[var(--brand)] text-white shadow-sm" : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>

              {prepaymentRequired ? (
                <div className="flex gap-2 rounded-xl border border-[var(--brand)] bg-[var(--brand-light)] p-3 text-sm font-semibold text-[var(--ink)] fade-in">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
                  <div>
                    <p>Orders with more than two items require a 50% advance to confirm. Balance is paid on delivery.</p>
                    <p className="mt-2 font-extrabold tabular">Advance: {formatPaisa(advancePaisa)} · Balance (COD): {formatPaisa(totalPaisa - advancePaisa)}</p>
                  </div>
                </div>
              ) : null}
            </section>

          <section className="space-y-4 fade-in">
              <h2 className="text-base font-extrabold flex items-center gap-2"><Package className="h-4 w-4 text-[var(--brand)]" aria-hidden="true" /> Review &amp; Place Order</h2>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                <div className="rounded-xl bg-[var(--surface-soft)] p-3">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">Name</dt>
                  <dd className="font-semibold">{name || "—"}</dd>
                </div>
                <div className="rounded-xl bg-[var(--surface-soft)] p-3">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">Phone</dt>
                  <dd className="font-semibold tabular">{normalizedPhone.ok ? normalizedPhone.phone : "—"}</dd>
                </div>
                <div className="rounded-xl bg-[var(--surface-soft)] p-3 sm:col-span-2">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">Address</dt>
                  <dd className="font-semibold">{address || "—"}</dd>
                </div>
                <div className="rounded-xl bg-[var(--surface-soft)] p-3">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">Zone</dt>
                  <dd className="font-semibold">{zone === "inside_dhaka" ? "Inside Dhaka" : "Outside Dhaka"}</dd>
                </div>
                <div className="rounded-xl bg-[var(--surface-soft)] p-3">
                  <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">Payment</dt>
                  <dd className="font-semibold">{paymentMethod === "cod" ? "Cash on Delivery" : "UddoktaPay"}</dd>
                </div>
              </dl>

              {turnstileSiteKey ? <div ref={turnstileRef} className="mb-3"></div> : null}

              {status.type === "error" ? (
                <div className="flex gap-2 rounded-xl border border-[var(--danger)] bg-[var(--danger)]/10 p-3 text-sm font-semibold text-[var(--danger)] fade-in">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{status.message}</span>
                </div>
              ) : null}

              <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 -mx-4 flex justify-end gap-2 border-t border-[var(--border-storefront)] bg-[var(--bg-storefront)]/95 px-4 py-3 backdrop-blur-sm sm:mx-0 sm:rounded-xl sm:border sm:px-4 md:static md:border-0 md:bg-transparent md:backdrop-blur-none">
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="press tap-44 inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[var(--brand)] text-white px-5 h-12 text-sm font-extrabold shadow-[0_8px_24px_rgba(161,98,7,0.25)] disabled:opacity-50"
                >
                  {isPending ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
                  {isPending ? "Reserving stock…" : `Place Order · ${formatPaisa(totalPaisa)}`}
                </button>
              </div>
            </section>
          </form>

        <aside className="shell-card h-fit p-4 sm:p-5 lg:sticky lg:top-32 fade-in">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold">Cart Summary</h2>
            <span className="chip tabular">{cart.itemCount} item{cart.itemCount === 1 ? "" : "s"}</span>
          </div>
          {cart.items.length === 0 ? (
            <p className="mt-3 rounded-xl border border-dashed border-[var(--line)] p-4 text-center text-sm font-semibold text-[var(--muted)]">Your offline cart is empty.</p>
          ) : (
            <ul className="mt-4 space-y-3 stagger">
              {cart.items.map((item) => (
                <li key={item.variantId} className="grid grid-cols-[56px_1fr_auto] gap-3">
                  <div className="aspect-square overflow-hidden rounded-lg bg-[var(--surface-soft)]">
                    <img src={item.imageUrl} alt="" width="56" height="56" loading="lazy" className="h-full w-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <p className="line-clamp-2 text-sm font-bold">{item.title}</p>
                    <p className="text-[11px] font-semibold text-[var(--muted)] truncate">{item.variantLabel}</p>
                    <p className="mt-1 text-sm font-extrabold tabular">{formatPaisa(item.unitPricePaisa * item.quantity)}</p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <button
                      type="button"
                      className="press tap-44 grid place-items-center h-7 w-7 rounded-md border border-[var(--line)] disabled:opacity-40 disabled:cursor-not-allowed"
                      onClick={() => cart.updateQuantity(item.variantId, item.quantity + 1)}
                      disabled={typeof item.availableQuantity === "number" && item.availableQuantity > 0 && item.quantity >= item.availableQuantity}
                      aria-label={typeof item.availableQuantity === "number" && item.quantity >= item.availableQuantity ? "Maximum available quantity" : "Increase quantity"}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <span className="text-xs font-extrabold tabular">{item.quantity}</span>
                    <button
                      type="button"
                      className="press tap-44 grid place-items-center h-7 w-7 rounded-md border border-[var(--line)]"
                      onClick={() => cart.updateQuantity(item.variantId, item.quantity - 1)}
                      aria-label={item.quantity > 1 ? "Decrease quantity" : "Remove item"}
                    >
                      {item.quantity > 1 ? <Minus className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 space-y-1.5 border-t border-[var(--line)] pt-3 text-sm tabular">
            <div className="flex justify-between gap-3"><span className="text-[var(--muted)]">Subtotal</span><strong>{formatPaisa(cart.subtotalPaisa)}</strong></div>
            <div className="flex justify-between gap-3"><span className="text-[var(--muted)]">Shipping</span><strong>{formatPaisa(shippingPaisa)}</strong></div>
            {vatPaisa > 0 && (
              <div className="flex justify-between gap-3"><span className="text-[var(--muted)]">VAT ({vatRatePercent}%)</span><strong>{formatPaisa(vatPaisa)}</strong></div>
            )}
            {couponDiscount > 0 && (
              <div className="flex justify-between gap-3 text-[var(--success)] font-semibold">
                <span>Discount ({couponCode})</span>
                <span>-{formatPaisa(couponDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between gap-3 border-t border-[var(--line)] pt-2 text-base"><span>Total</span><strong className="text-[var(--brand-storefront)]">{formatPaisa(totalPaisa)}</strong></div>
          </div>
        </aside>
      </div>

      {/* Trust strip — /buy-now-style reassurance band */}
      <section className="grid gap-2 sm:grid-cols-3 stagger">
        {[
          { icon: <ShieldCheck className="h-4 w-4" aria-hidden="true" />, title: "COD by default", sub: "Pay cash when your parcel arrives." },
          { icon: <Truck className="h-4 w-4" aria-hidden="true" />, title: "Inside Dhaka ৳70 · Outside ৳130", sub: "Confirmed from your address." },
          { icon: <Package className="h-4 w-4" aria-hidden="true" />, title: "In-store pickup", sub: "Shop 10, A.K Famous Tower, Wari." },
        ].map(({ icon, title, sub }) => (
          <div key={title} className="flex items-start gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--brand-light)] text-[var(--brand)]">{icon}</span>
            <div className="min-w-0">
              <p className="text-[12px] font-extrabold leading-tight">{title}</p>
              <p className="text-[11px] text-[var(--muted)] leading-snug">{sub}</p>
            </div>
          </div>
        ))}
      </section>
      {(() => {
        const wa = buildWhatsAppOrderUrl({ items: cart.items.map((i) => ({ title: i.title, quantity: i.quantity, variantLabel: i.variantLabel, unitPricePaisa: i.unitPricePaisa })), subtotalPaisa: cart.subtotalPaisa, waNumber: waNumber ?? '' });
        return wa ? (
          <a href={wa} target="_blank" rel="noopener noreferrer" className="press flex items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-5 h-11 text-sm font-bold text-[var(--ink)] hover:border-[var(--brand)]">
            💬 WhatsApp-এ এই অর্ডার পাঠান
          </a>
        ) : null;
      })()}
    </section>
  );
}
