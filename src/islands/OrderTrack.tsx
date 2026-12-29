import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { formatPaisa, type Paisa } from "../lib/money";
import { formatOrderDate, orderStatusLabel } from "../lib/order-status-text";

type Found = { order_number: string; status: string; total_paisa: number; created_at: string };

const FIELD = "h-12 w-full rounded-lg border border-[var(--line-strong)] bg-[var(--bg)] px-5 text-base text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--brand)]";
const LABEL = "mb-1 block text-[13px] font-semibold text-[var(--ink-secondary)]";

// The order number the Track order link brings: /order-track?order_number=…
function orderNumberFromAddress(): string {
  if (typeof window === "undefined") return "";
  return (new URLSearchParams(window.location.search).get("order_number") ?? "").trim().toUpperCase();
}

/**
 * Asks the shop for an order and shows the answer on the page. The form used to
 * post straight to the JSON endpoint, and the customer was left looking at a
 * line of raw JSON instead of the order's status.
 */
export function OrderTrack({ helpId }: { helpId: string }) {
  const [phone, setPhone] = useState("");
  const [orderNumber, setOrderNumber] = useState(orderNumberFromAddress);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const answerRef = useRef<HTMLDivElement>(null);

  // The answer takes focus, so it is read out and brought into view wherever on the page the button was pressed.
  useEffect(() => {
    if (found || problem) answerRef.current?.focus();
  }, [found, problem]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setFound(null);
    setProblem(null);
    try {
      const response = await fetch("/api/orders/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), order_number: orderNumber.trim().toUpperCase() }),
      });
      const data = (await response.json().catch(() => ({}))) as { order?: Found; error?: string };
      if (response.ok && data.order) {
        setFound(data.order);
      } else if (response.status === 429) {
        setProblem("Too many tries in a minute. Wait a moment and try again.");
      } else if (response.status === 404) {
        setProblem("We couldn't find an order with that number and phone number. Check both and try again.");
      } else {
        setProblem(data.error && data.error !== "Invalid request body" ? data.error : "That didn't work. Try again.");
      }
    } catch {
      setProblem("Network problem. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div lang="en">
      <form className="mt-8 grid gap-4" onSubmit={submit}>
        <label className="block">
          <span className={LABEL}>Phone number</span>
          <input
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={FIELD}
            placeholder="017XXXXXXXX"
          />
        </label>
        <label className="block">
          <span className={LABEL}>Order number</span>
          <input
            name="order_number"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            required
            aria-describedby={helpId}
            value={orderNumber}
            onChange={(e) => setOrderNumber(e.target.value.toUpperCase())}
            className={FIELD}
            placeholder="ZB-20260606-A1B2C3"
          />
          <span id={helpId} className="mt-2 block text-[13px] text-[var(--ink-secondary)]">You'll find this on your order confirmation.</span>
        </label>
        <button
          type="submit"
          disabled={busy}
          className="press tap-44 flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--primary)] px-6 text-base font-bold text-[var(--primary-text)] hover:bg-[var(--primary-hover)] disabled:cursor-wait disabled:opacity-60"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
          {busy ? "Looking it up" : "Find my order"}
        </button>
      </form>

      {found ? (
        <div ref={answerRef} tabIndex={-1} role="status" className="mt-8 grid gap-4 outline-none">
          <h2 className="font-heading text-3xl font-extrabold tracking-tight text-[var(--ink)]">Order {found.order_number}</h2>
          <dl className="grid gap-4 text-[var(--ink)]">
            <div>
              <dt className={LABEL}>Status</dt>
              <dd className="font-semibold">{orderStatusLabel(found.status)}</dd>
            </div>
            <div>
              <dt className={LABEL}>Total</dt>
              <dd className="font-semibold tabular">{formatPaisa(found.total_paisa as Paisa)}</dd>
            </div>
            <div>
              <dt className={LABEL}>Placed</dt>
              <dd className="font-semibold">{formatOrderDate(found.created_at)}</dd>
            </div>
          </dl>
        </div>
      ) : null}

      {problem ? (
        <div ref={answerRef} tabIndex={-1} role="alert" className="mt-6 flex gap-3 bg-[var(--danger)]/10 px-5 py-4 text-base font-semibold text-[var(--danger)] outline-none">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{problem}</p>
        </div>
      ) : null}
    </div>
  );
}
