/**
 * POST /api/buy-now/submit — Submit Direct Order [Master Plan §10.7]
 *
 * Validates the Buy Now form and submits through the same secure checkout engine.
 * Must NOT implement a separate weak order creation path.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { normalizeBangladeshPhone } from '../../../lib/phone';
import { normalizeEmail } from '../../../lib/email-address';
import { releaseReservedVariants, reserveVariants } from '../../../lib/inventory';
import { insertReservedOrderWithRetry } from '../../../lib/orders';
import { upsertCustomerFromOrder } from '../../../lib/customers';
import { nowSql } from '../../../lib/dates';
import { checkIdempotency, claimIdempotency, completeIdempotency, failIdempotency, hashIdempotencyPayload, recordOrderInProgress } from '../../../lib/idempotency';
import { doClaim, doComplete, doFail, doPeek, resolveDirectCheckoutStub } from '../../../lib/do-client';
import { assertPaisa } from '../../../lib/money';
import {
  loadVariantSnapshots,
  calculateAuthoritativeSubtotal,
  calculateDeliveryPaisa,
  resolveShippingZone,
} from '../../../lib/checkout-pricing';
import { checkFraudBD, decideFraudRisk } from '../../../lib/fraud';
import { calculatePrepayment } from '../../../lib/prepayment';
import { checkCodLimits } from '../../../lib/cod-limits';
import { createPaymentCheckout } from '../../../lib/integrations/payments';
import { verifyTurnstile } from '../../../lib/turnstile';
import { clientIp } from '../../../lib/audit';
import { safeLog } from '../../../lib/pii-scrubber';
import { enqueueFraudAudit, enqueueOrderEmail } from '../../../queues/consumers';
import { readBuyNowSessionCookie, readBuyNowBindingCookie, sha256Hex } from '../../../lib/buy-now-cookies';
import { getVatRatePercent, calculateVatPaisa as calculateVatPaisaCanonical, allocateVatByLargestRemainder } from '../../../lib/vat';

export async function POST(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  const now = nowSql();

  let body: Record<string, unknown>;
  try {
    body = await context.request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  // Session identity comes from the HttpOnly binding cookies, never from
  // the request body — a client-supplied session_id would let an attacker
  // probe/replay arbitrary session IDs (RT-005, S-02). The state-changing
  // Origin check happens separately, below.
  const sessionId = readBuyNowSessionCookie(context.request) ?? '';
  const bindingSecret = readBuyNowBindingCookie(context.request) ?? '';
  if (!sessionId) {
    return Response.json({ ok: false, code: 'MISSING_SESSION', message: 'Session ID required.' }, { status: 400 });
  }

  const requestOrigin = context.request.headers.get('Origin');
  if (requestOrigin && requestOrigin !== new URL(context.request.url).origin) {
    return Response.json({ ok: false, code: 'ORIGIN_MISMATCH', message: 'Request rejected.' }, { status: 403 });
  }

  let sessionData: {
    ok?: boolean;
    session?: { productId: string; variantId: string; quantity: number; expiresAt: string };
    error?: string;
  } | null = null;

  if (env.DIRECT_CHECKOUT_DO) {
    const stub = await resolveDirectCheckoutStub(env.DIRECT_CHECKOUT_DO, sessionId);
    const sessionRes = await stub.fetch('https://do/get', { method: 'POST', body: JSON.stringify({ sessionId, bindingSecret }) });
    sessionData = (await sessionRes.json().catch(() => null)) as typeof sessionData;
  } else {
    // Database fallback
    const bindingHash = bindingSecret ? await sha256Hex(bindingSecret) : null;
    const dbSession = await env.DB.prepare(
      `SELECT sessionId, productId, variantId, quantity, createdAt, deletedAt
       FROM checkout_sessions WHERE sessionId = ?1 AND (bindingHash IS NULL OR bindingHash = ?2)`
    ).bind(sessionId, bindingHash).first<{
      sessionId: string;
      productId: string;
      variantId: string;
      quantity: number;
      createdAt: string;
      deletedAt: string | null;
    }>();

    if (dbSession && !dbSession.deletedAt) {
      const createdAt = new Date(dbSession.createdAt);
      const expiresAt = new Date(createdAt.getTime() + 30 * 60 * 1000);
      if (expiresAt > new Date()) {
        sessionData = {
          ok: true,
          session: {
            productId: dbSession.productId,
            variantId: dbSession.variantId,
            quantity: dbSession.quantity,
            expiresAt: expiresAt.toISOString(),
          }
        };
      } else {
        sessionData = { ok: false, error: 'SESSION_EXPIRED' };
      }
    } else {
      sessionData = { ok: false, error: 'SESSION_NOT_FOUND' };
    }
  }

  if (!sessionData?.ok || !sessionData.session) {
    return Response.json({
      ok: false,
      code: sessionData?.error === 'SESSION_EXPIRED' ? 'SESSION_EXPIRED' : 'SESSION_NOT_FOUND',
      message: 'Session expired or invalid. Please try again.',
    }, { status: 410 });
  }

  const session = sessionData.session;

  // Validate customer form fields
  const nameInput = (body.name ?? '').toString().trim();
  const phoneInput = (body.phone ?? '').toString();
  const addressInput = (body.address ?? '').toString().trim();
  const shippingZoneHint = typeof body.shipping_zone === 'string' ? body.shipping_zone : 'inside_dhaka';
  const paymentMethodRaw = typeof body.payment_method === 'string' ? body.payment_method : 'cod';
  const paymentMethod = (paymentMethodRaw === 'uddoktapay' || paymentMethodRaw === 'partial_prepay')
    ? paymentMethodRaw
    : 'cod';

  if (!nameInput || nameInput.length < 2) {
    return Response.json({ ok: false, code: 'INVALID_NAME', message: 'Name is required.' }, { status: 400 });
  }

  const phoneResult = normalizeBangladeshPhone(phoneInput);
  if (!phoneResult.ok) {
    return Response.json({ ok: false, code: 'INVALID_PHONE', message: 'Valid Bangladeshi phone required.' }, { status: 400 });
  }

  // N-28: validated here, but only *required* once we know the order is
  // prepaid — see the resolvedPaymentMethod gate below, since a COD order can
  // still be escalated to partial_prepay server-side.
  const emailResult = normalizeEmail(body.email);
  const customerEmail = emailResult.ok ? emailResult.email : null;

  if (!addressInput || addressInput.length < 8) {
    return Response.json({ ok: false, code: 'INVALID_ADDRESS', message: 'Delivery address is required.' }, { status: 400 });
  }

  // Build cart items from session (supporting variant and quantity overrides)
  const variantIdInput = typeof body.variant_id === 'string' ? body.variant_id : '';
  const quantityInput = Number(body.quantity) || 0;

  const targetVariantId = variantIdInput || session.variantId;
  const targetQuantity = (quantityInput >= 1 && Number.isSafeInteger(quantityInput)) ? quantityInput : session.quantity;

  // Validate that the variant actually belongs to the product in the session.
  // A direct order always names a real variant; a product id in its place is
  // refused, because no inventory row backs it.
  const variantResult = await env.DB.prepare(
    `SELECT v.id FROM product_variants v WHERE v.id = ?1 AND v.product_id = ?2 AND v.is_deleted = 0`
  ).bind(targetVariantId, session.productId).first();

  if (!variantResult) {
    return Response.json({ ok: false, code: 'VARIANT_UNAVAILABLE', message: 'Selected variant is not available.' }, { status: 409 });
  }

  const items: Array<{ variantId: string; qty: number; reservationId?: string }> = [
    { variantId: targetVariantId, qty: targetQuantity },
  ];

  // Idempotency
  const headerKey = context.request.headers.get('Idempotency-Key');
  const bodyKey = typeof body.idempotency_key === 'string' ? body.idempotency_key : null;
  const idempotencyKey = (headerKey || bodyKey)?.trim() || null;
  if (!idempotencyKey) {
    return Response.json({ ok: false, code: 'MISSING_IDEMPOTENCY_KEY', message: 'Please try again.' }, { status: 400 });
  }

  // Turnstile (RT-28: fail closed outside local dev when unconfigured)
  const isLocalSite = (env.PUBLIC_SITE_URL ?? '').includes('localhost') || (env.PUBLIC_SITE_URL ?? '').includes('127.0.0.1');
  if (!env.TURNSTILE_SECRET_KEY && !isLocalSite) {
    return Response.json({ ok: false, code: 'TURNSTILE_NOT_CONFIGURED', message: 'Bot protection is not configured. Please try again later.' }, { status: 503 });
  }
  if (env.TURNSTILE_SECRET_KEY) {
    const token = typeof body.turnstile === 'string' ? body.turnstile : context.request.headers.get('CF-Turnstile-Token');
    if (!token) {
      return Response.json({ ok: false, code: 'TURNSTILE_REQUIRED', message: 'Bot check required.' }, { status: 403 });
    }
    const r = await verifyTurnstile(env, token, clientIp(context.request) ?? undefined);
    if (!r.ok) {
      return Response.json({ ok: false, code: 'TURNSTILE_FAILED', message: 'Bot check failed.' }, { status: 403 });
    }
  }

  // RT-18: bind the key to this payload (item/customer/payment).
  const payloadHash = await hashIdempotencyPayload({
    sessionId,
    variantId: targetVariantId,
    quantity: targetQuantity,
    name: nameInput,
    phone: phoneResult.ok ? phoneResult.phone : phoneInput,
    email: customerEmail,
    address: addressInput,
    payment_method: paymentMethodRaw,
    shipping_zone: shippingZoneHint,
  });

  // Peek idempotency
  const peek = await doPeek(env, sessionId, idempotencyKey, payloadHash);
  if (peek.code === 'PAYLOAD_MISMATCH') {
    return Response.json({ ok: false, code: 'IDEMPOTENCY_PAYLOAD_MISMATCH', message: 'This request key was already used for a different order.' }, { status: 409 });
  }
  if (peek.replay && peek.responseBody) {
    try { return Response.json(JSON.parse(peek.responseBody), { status: 200 }); } catch {
      return Response.json({ ok: false, code: 'DUPLICATE' }, { status: 409 });
    }
  }
  if (peek.code === 'PROCESSING') {
    return Response.json({ ok: false, code: 'CHECKOUT_PROCESSING' }, { status: 202 });
  }

  const existing = await checkIdempotency(env.DB, idempotencyKey);
  if (existing.exists && existing.status !== 'failed' && existing.payloadHash && existing.payloadHash !== payloadHash) {
    return Response.json({ ok: false, code: 'IDEMPOTENCY_PAYLOAD_MISMATCH', message: 'This request key was already used for a different order.' }, { status: 409 });
  }
  if (existing.exists && existing.status === 'complete' && existing.responseBody) {
    try { return Response.json(JSON.parse(existing.responseBody), { status: 200 }); } catch {
      return Response.json({ ok: false, code: 'DUPLICATE' }, { status: 409 });
    }
  }

  // Authoritative pricing
  let snapshots, subtotalPaisa, deliveryPaisa;
  let resolvedShippingZone: 'inside_dhaka' | 'outside_dhaka' = 'outside_dhaka';
  try {
    snapshots = await loadVariantSnapshots(env.DB, items);
    if (snapshots.size !== items.length) {
      return Response.json({ ok: false, code: 'VARIANT_UNAVAILABLE', message: 'Product unavailable.' }, { status: 409 });
    }
    subtotalPaisa = calculateAuthoritativeSubtotal(items, snapshots);
    resolvedShippingZone = resolveShippingZone(addressInput, shippingZoneHint);
    deliveryPaisa = await calculateDeliveryPaisa(env.DB, resolvedShippingZone, subtotalPaisa);
  } catch {
    return Response.json({ ok: false, code: 'PRICING_ERROR', message: 'Could not price your order.' }, { status: 409 });
  }

  // §11.7: rate from D1 tax_rates, not VAT_RATE_PERCENT (retired, D-19).
  // No coupon/discount on Buy Now, so subtotal is the taxable base directly.
  const vatRatePercent = await getVatRatePercent(env.DB, 'goods', now);
  const vatPaisa = assertPaisa(calculateVatPaisaCanonical(subtotalPaisa, vatRatePercent), 'vat_paisa');
  const totalPaisa = assertPaisa(Math.max(0, subtotalPaisa + deliveryPaisa + vatPaisa), 'total_paisa');

  // COD quantity rule [Master Plan §12.1 step 9]: uses SUM(quantity)
  const totalQuantity = items.reduce((sum, i) => sum + i.qty, 0);
  const prepayDecision = calculatePrepayment(totalQuantity, totalPaisa, paymentMethod);
  // S-04: quantity threshold alone lets one high-value item ship COD, and
  // does not stop repeated COD orders from the same phone/address. Same
  // check as /api/checkout — the Buy Now flow must use the same rules,
  // not a separate weaker path.
  const codLimitResult = paymentMethod === 'cod'
    ? await checkCodLimits(env.DB, {
        totalPaisa,
        normalizedPhone: phoneResult.phone,
        normalizedAddress: addressInput.toLowerCase().trim(),
      })
    : { ok: true as const };
  const resolvedPaymentMethod = paymentMethod === 'cod' && (prepayDecision.required || !codLimitResult.ok)
    ? 'partial_prepay'
    : paymentMethod;

  if (resolvedPaymentMethod !== 'cod' && !emailResult.ok) {
    return Response.json({ ok: false, code: 'INVALID_EMAIL', message: emailResult.reason }, { status: 400 });
  }

  let advancePaisa = 0;
  let balancePaisa = totalPaisa;
  if (resolvedPaymentMethod === 'uddoktapay') {
    advancePaisa = totalPaisa;
    balancePaisa = 0;
  } else if (resolvedPaymentMethod === 'partial_prepay') {
    const split = calculatePrepayment(totalQuantity, totalPaisa, resolvedPaymentMethod);
    advancePaisa = split.advancePaisa;
    balancePaisa = split.balancePaisa;
  }

  // Claim idempotency
  const doClaimRes = await doClaim(env, sessionId, idempotencyKey, payloadHash);
  if (doClaimRes.code === 'PAYLOAD_MISMATCH') {
    return Response.json({ ok: false, code: 'IDEMPOTENCY_PAYLOAD_MISMATCH', message: 'This request key was already used for a different order.' }, { status: 409 });
  }
  if (doClaimRes.replay && doClaimRes.responseBody) {
    try { return Response.json(JSON.parse(doClaimRes.responseBody), { status: 200 }); } catch {
      return Response.json({ ok: false, code: 'DUPLICATE' }, { status: 409 });
    }
  }
  if (!doClaimRes.ok || !doClaimRes.claimed) {
    return Response.json({ ok: false, code: 'CHECKOUT_PROCESSING' }, { status: 202 });
  }

  const d1Claimed = await claimIdempotency(env.DB, idempotencyKey, now, payloadHash);
  if (!d1Claimed) {
    await doFail(env, sessionId, idempotencyKey).catch(() => {});
    return Response.json({ ok: false, code: 'CHECKOUT_PROCESSING' }, { status: 202 });
  }

  let stockReserved = false;
  let createdOrderId: string | null = null;
  let createdOrderNumber: string | null = null;
  let orderPersisted = false;

  try {
    // Fraud check [Master Plan §11.1 step 12]
    const { score } = await checkFraudBD(phoneResult.local, env.FRAUDBD_API_KEY, 1500, 'https://fraudbd.com', env);
    const fraudDecision = decideFraudRisk(score);

    if (fraudDecision === 'blocked') {
      await failIdempotency(env.DB, idempotencyKey);
      await doFail(env, sessionId, idempotencyKey);
      return Response.json({
        ok: false, code: 'FRAUD_BLOCKED',
        message: 'This order has been flagged. Please contact customer support.',
      }, { status: 403 });
    }

    // Reserve stock [Master Plan §11.1 step 14]
    const reserveResult = await reserveVariants(env, items, now);
    if (!reserveResult.ok) {
      await failIdempotency(env.DB, idempotencyKey);
      await doFail(env, sessionId, idempotencyKey);
      return Response.json({
        ok: false, code: 'OUT_OF_STOCK',
        message: 'This item just went out of stock.',
      }, { status: 409 });
    }
    stockReserved = true;

    // §11.7 step 5: largest-remainder per-line VAT (invariant: sum equals orders.vat_paisa).
    const itemIds = items.map(() => crypto.randomUUID());
    const vatAllocation = allocateVatByLargestRemainder(
      items.map((item, i) => ({ id: itemIds[i], linePaisa: snapshots.get(item.variantId)!.price_paisa * item.qty })),
      vatPaisa,
    );
    const orderItems = items.map((item, i) => ({
      itemId: itemIds[i],
      variantId: item.variantId,
      quantity: item.qty,
      unitPricePaisa: snapshots.get(item.variantId)!.price_paisa,
      vatPaisa: assertPaisa(vatAllocation.get(itemIds[i]) ?? 0, 'order_item_vat_paisa'),
      reservationId: item.reservationId,
    }));

    const { orderId, orderNumber } = await insertReservedOrderWithRetry(env.DB, {
      phone: phoneResult.phone,
      name: nameInput,
      email: customerEmail,
      address: addressInput,
      shipping_zone: resolvedShippingZone,
      note: typeof body.note === 'string' ? body.note : undefined,
      subtotal_paisa: subtotalPaisa,
      delivery_paisa: deliveryPaisa,
      discount_paisa: 0,
      vat_paisa: vatPaisa,
      total_paisa: totalPaisa,
      advance_paisa: advancePaisa,
      balance_paisa: balancePaisa,
      payment_method: resolvedPaymentMethod,
      fraud_decision: fraudDecision,
    }, orderItems, now);
    createdOrderId = orderId;
    createdOrderNumber = orderNumber;
    orderPersisted = true;

    await recordOrderInProgress(env.DB, idempotencyKey, orderId);
    await upsertCustomerFromOrder(env.DB, { phone: phoneResult.phone, name: nameInput, email: customerEmail, totalPaisa });

    // Clear the direct checkout session with conversion tracking
    if (env.DIRECT_CHECKOUT_DO) {
      const stub = await resolveDirectCheckoutStub(env.DIRECT_CHECKOUT_DO, sessionId);
      await stub.fetch('https://do/clear', { method: 'POST', body: JSON.stringify({ sessionId, bindingSecret, orderId }) });
    } else {
      const nowStr = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE checkout_sessions SET deletedAt = ?2 WHERE sessionId = ?1`
      ).bind(sessionId, nowStr).run().catch(() => {});
    }

    // Create payment checkout URL for prepaid orders (AUDIT-B-014)
    let checkoutUrl: string | null = null;
    if (advancePaisa > 0) {
      try {
        const paymentInvoiceId = crypto.randomUUID();
        // N-28: local payment row written before the provider call, so a
        // successful charge can never end up with nothing to reconcile
        // against. Same ordering as checkout.ts.
        await env.DB.prepare(
          `INSERT INTO payments (id, order_id, invoice_id, provider, amount_paisa, status, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'uddoktapay', ?4, 'created', ?5, ?5)`
        ).bind(crypto.randomUUID(), orderId, paymentInvoiceId, advancePaisa, now).run();
        const checkout = await createPaymentCheckout(env, {
          paymentId: paymentInvoiceId,
          invoiceId: paymentInvoiceId,
          amountPaisa: advancePaisa,
          customerName: nameInput,
          customerEmail: customerEmail ?? '',
          customerPhone: phoneResult.phone,
          orderId,
          type: resolvedPaymentMethod === 'partial_prepay' ? 'partial_prepay' : 'full',
          // N-28: callback URLs are built only from the trusted configured
          // site origin. The Origin header is caller-controlled and using it
          // here was an open redirect for a paying customer (same fix as K-13
          // in checkout.ts).
          redirectUrl: `${env.PUBLIC_SITE_URL}/api/payments/callback`,
          webhookUrl: `${env.PUBLIC_SITE_URL}/api/payments/webhook`,
          cancelUrl: `${env.PUBLIC_SITE_URL}/buy-now/${sessionId}`,
        });
        if (checkout.ok && checkout.paymentUrl) {
          checkoutUrl = checkout.paymentUrl;
          await env.DB.prepare(
            `UPDATE payments SET provider = ?2, status = 'pending', checkout_url = ?3, updated_at = ?4
              WHERE invoice_id = ?1 AND status = 'created'`
          ).bind(paymentInvoiceId, checkout.provider, checkout.paymentUrl, now).run();
          await env.DB.prepare(
            `UPDATE orders SET payment_status = 'pending', updated_at = ?2 WHERE id = ?1`
          ).bind(orderId, now).run();
        } else {
          await env.DB.prepare(
            `UPDATE payments SET status = 'failed', updated_at = ?2 WHERE invoice_id = ?1 AND status = 'created'`
          ).bind(paymentInvoiceId, now).run();
        }
      } catch {
        // P0-06: Payment creation failed after order persisted with stock reserved.
        // Release stock reservations and cancel the order immediately.
        safeLog.error('[buy-now/submit] payment checkout creation failed', { orderId });
        if (orderPersisted && createdOrderId) {
          await releaseReservedVariants(env, items, now);
          stockReserved = false;
          await env.DB.prepare(
            `UPDATE orders SET status = 'cancelled', updated_at = ?2 WHERE id = ?1`
          ).bind(createdOrderId, now).run().catch(() => {});
          orderPersisted = false;
          checkoutUrl = null;
        }
      }
    }

    // If payment checkout creation failed and order was cancelled, return error
    if (!orderPersisted && createdOrderId) {
      await failIdempotency(env.DB, idempotencyKey).catch(() => {});
      await doFail(env, sessionId, idempotencyKey).catch(() => {});
      return Response.json({
        ok: false, code: 'PAYMENT_INITIATION_FAILED',
        message: 'Payment could not be initiated. Please try again or contact support.',
      }, { status: 502 });
    }

    // Mark direct_checkout_activity as converted
    if (createdOrderId) {
      await env.DB.prepare(
        `UPDATE direct_checkout_activity SET converted_order_id = ?2, updated_at = ?3 WHERE session_id = ?1`
      ).bind(sessionId, createdOrderId, now).run().catch(() => {});
    }

    const response = {
      ok: true,
      order_id: orderId,
      order_number: orderNumber,
      status: 'created',
      advance_paisa: advancePaisa,
      balance_paisa: balancePaisa,
      payment_method: resolvedPaymentMethod,
      checkout_url: checkoutUrl,
    };
    await completeIdempotency(env.DB, idempotencyKey, orderId, JSON.stringify(response));
    await doComplete(env, sessionId, idempotencyKey, orderId, JSON.stringify(response), payloadHash);

    // Enqueue order confirmation email
    await enqueueOrderEmail(env, orderId, 'order_confirmed').catch(() => {});
    await enqueueFraudAudit(env, orderId, phoneResult.local, score === 50 ? 'fraud_check_review' : 'post_checkout_audit').catch(() => {});

    return Response.json(response, { status: 201 });
  } catch (err) {
    if (orderPersisted && createdOrderId && createdOrderNumber) {
      const response = {
        ok: true,
        order_id: createdOrderId,
        order_number: createdOrderNumber,
        status: 'created',
        advance_paisa: advancePaisa,
        balance_paisa: balancePaisa,
        payment_method: resolvedPaymentMethod,
      };
      await env.DB.prepare(
        `UPDATE orders SET advance_paisa = ?2, balance_paisa = ?3, updated_at = ?4 WHERE id = ?1`,
      ).bind(createdOrderId, advancePaisa, balancePaisa, now).run().catch(() => {});
      if (env.DIRECT_CHECKOUT_DO) {
        const stub = await resolveDirectCheckoutStub(env.DIRECT_CHECKOUT_DO, sessionId);
        await stub.fetch('https://do/clear', { method: 'POST', body: JSON.stringify({ sessionId, bindingSecret }) }).catch(() => {});
      } else {
        const nowStr = new Date().toISOString();
        await env.DB.prepare(
          `UPDATE checkout_sessions SET deletedAt = ?2 WHERE sessionId = ?1`
        ).bind(sessionId, nowStr).run().catch(() => {});
      }
      await completeIdempotency(env.DB, idempotencyKey, createdOrderId, JSON.stringify(response)).catch(() => {});
      await doComplete(env, sessionId, idempotencyKey, createdOrderId, JSON.stringify(response), payloadHash).catch(() => {});
      safeLog.error('[buy-now/submit] Recovered after post-order failure', { error: err instanceof Error ? err.message : String(err), orderId: createdOrderId });
      return Response.json(response, { status: 201 });
    }
    if (stockReserved) {
      await releaseReservedVariants(env, items, now);
    }
    await failIdempotency(env.DB, idempotencyKey);
    await doFail(env, sessionId, idempotencyKey);
    safeLog.error('[buy-now/submit] Error', { error: err instanceof Error ? err.message : String(err) });
    return Response.json({ ok: false, code: 'CHECKOUT_FAILED', message: 'Internal error.' }, { status: 500 });
  }
}
