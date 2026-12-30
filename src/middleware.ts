/**
 * Astro Middleware [v6.8A + Master_Prompt v7.0]
 * CSRF Protection: All non-GET staff/admin mutations must pass CSRF.
 * Includes /api/staff/*, /staff/* SSR form posts, and Astro actions that
 * mutate product, order, payment, fraud, or staff state.
 *
 * Also issues a per-request CSP nonce and sets strict-dynamic + nonce CSP
 * for script-src.
 */
import type { MiddlewareHandler } from 'astro';
import { generateRandomHex } from './lib/security';
import { getCurrentStaffUser, can } from './lib/rbac';
import { getCspScriptHashes, getCspStyleHashes } from './lib/csp-hashes';
import { safeLog } from './lib/pii-scrubber';
import { isLocalHttpDev } from './lib/staff-cookies';
import { validateCsrfDoubleSubmit } from './lib/csrf';
import { getRequiredStaffPermission } from './lib/staff-route-rbac';
import { trackMetric } from './lib/analytics';
import { nowSql } from './lib/dates';
import { env as cloudflareEnv } from 'cloudflare:workers';
import { generatePublicCSP, generateStaffCSP } from './lib/security/csp';
import { CSP_SERVED_SCRIPT_HASHES, CSP_SERVED_STYLE_HASHES } from './generated/csp-served-hashes';

const STAFF_MUTATION_PATHS = new RegExp('^(?:/api/staff/|/staff/)');
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_EXEMPT_PATHS = new Set(['/api/staff/login', '/api/staff/forgot-password', '/api/staff/reset-password']);
const AUTH_EXEMPT_PATHS = new Set(['/staff/login', '/api/staff/login', '/staff/forgot-password', '/api/staff/forgot-password', '/staff/reset-password', '/api/staff/reset-password']);
// Matches /staff, /staff/, /staff/*, and /api/staff/* for the auth guard.
const STAFF_PROTECTED = /^(?:\/api\/staff\/|\/staff(?:\/|$))/;
const RATE_LIMITS: Array<{ pattern: RegExp; limit: number; windowSeconds: number; critical?: boolean }> = [
  { pattern: /^\/api\/checkout$/, limit: 20, windowSeconds: 60, critical: true },
  { pattern: /^\/api\/orders\/track$/, limit: 30, windowSeconds: 60 },
  { pattern: /^\/api\/staff\/login$/, limit: 10, windowSeconds: 60, critical: true },
  { pattern: /^\/api\/staff\/forgot-password$/, limit: 5, windowSeconds: 300, critical: false },
  { pattern: /^\/api\/payments\/create$/, limit: 20, windowSeconds: 60, critical: true },
  { pattern: /^\/api\/fraud\/check$/, limit: 30, windowSeconds: 60 },
  { pattern: /^\/api\/staff\/fraud\/override$/, limit: 10, windowSeconds: 60 },
  { pattern: /^\/api\/staff\/api-keys$/, limit: 20, windowSeconds: 60 },
  // N-24: unauthenticated, unrate-limited endpoint writing arbitrary
  // client-controlled strings into Analytics Engine. Generous per-IP
  // limit — a real page fires this a handful of times per load (one per
  // Core Web Vitals metric), not dozens.
  { pattern: /^\/api\/analytics\/vitals$/, limit: 60, windowSeconds: 60 },
  { pattern: /^\/api\/me\/consent$/, limit: 10, windowSeconds: 60 },
  { pattern: /^\/api\/me\/checkout-profile$/, limit: 15, windowSeconds: 60 },
  { pattern: /^\/api\/products\/[^/]+\/reviews$/, limit: 5, windowSeconds: 60 },
  // RT-27: buy-now/cart/OTP surfaces previously had no middleware limit.
  { pattern: /^\/api\/buy-now\/submit$/, limit: 20, windowSeconds: 60, critical: true },
  { pattern: /^\/api\/buy-now\/session$/, limit: 30, windowSeconds: 60 },
  { pattern: /^\/api\/cart$/, limit: 120, windowSeconds: 60 },
  { pattern: /^\/api\/me\/verify-phone\/send$/, limit: 10, windowSeconds: 60 },
  { pattern: /^\/api\/me\/verify-phone\/confirm$/, limit: 20, windowSeconds: 60 },
  { pattern: /^\/api\/checkout\/validate-coupon$/, limit: 30, windowSeconds: 60 },
  // v1 agent API (API-key-authenticated; generous but bounded):
  { pattern: /^\/api\/v1\/products/, limit: 60, windowSeconds: 60 },
  { pattern: /^\/api\/v1\/media$/, limit: 30, windowSeconds: 60 },
  { pattern: /^\/api\/v1\/inventory\/adjust$/, limit: 30, windowSeconds: 60 },
  { pattern: /^\/api\/v1\/orders$/, limit: 60, windowSeconds: 60 },
  { pattern: /^\/api\/v1\/settings$/, limit: 60, windowSeconds: 60 },
];

export const onRequest: MiddlewareHandler = async (context, next) => {
  const { request } = context;
  const url = new URL(request.url);
  const runtimeEnv = cloudflareEnv as { CACHE?: KVNamespace; PUBLIC_SITE_URL?: string; SESSION_SECRET?: string; DB?: D1Database };

  // Per-request CSP nonce. Available on context.locals.cspNonce so pages
  // can stamp inline scripts.
  const cspNonce = generateRandomHex(16);
  context.locals.cspNonce = cspNonce;

  if (url.hostname === 'www.zabirboutiques.com') {
    url.hostname = 'zabirboutiques.com';
    url.protocol = 'https:';
    return withSecurityHeaders(Response.redirect(url.toString(), 301), cspNonce, request, url.pathname);
  }

  if (url.pathname === '/api/staff/login' && !SAFE_METHODS.has(request.method) && !originAllowed(request, runtimeEnv?.PUBLIC_SITE_URL)) {
    return withSecurityHeaders(Response.json({ error: 'Invalid origin' }, { status: 403 }), cspNonce, request, url.pathname);
  }

  const limited = await rateLimit(context, url.pathname);
  if (limited) return withSecurityHeaders(limited, cspNonce, request, url.pathname);

  // Central authentication guard. Resolves the staff session exactly once and
  // caches it on locals so getCurrentStaffUser does not re-query D1.
  if (STAFF_PROTECTED.test(url.pathname) && !AUTH_EXEMPT_PATHS.has(url.pathname)) {
    const user = await getCurrentStaffUser(context);
    context.locals.staffUser = user;
    context.locals.staffUserResolved = true;
    if (!user) {
      if (url.pathname.startsWith('/api/')) {
        return withSecurityHeaders(Response.json({ ok: false, code: 'UNAUTHENTICATED', error: 'Authentication required' }, { status: 401 }), cspNonce, request, url.pathname);
      }
      return withSecurityHeaders(context.redirect('/staff/login'), cspNonce, request, url.pathname);
    }

    // RBAC enforcement for /api/staff/*.
    if (url.pathname.startsWith('/api/staff/')) {
      const required = getRequiredStaffPermission(url.pathname, request.method);
      if (required && !can(user.role, required)) {
        return withSecurityHeaders(Response.json({ ok: false, code: 'FORBIDDEN_PERMISSION', error: `Missing permission: ${required}` }, { status: 403 }), cspNonce, request, url.pathname);
      }
    }
  }

  if (STAFF_MUTATION_PATHS.test(url.pathname) && !SAFE_METHODS.has(request.method) && !CSRF_EXEMPT_PATHS.has(url.pathname)) {
    const csrf = await validateCsrfDoubleSubmit(request, runtimeEnv?.SESSION_SECRET, runtimeEnv?.DB);
    if (!csrf.ok) {
      const message = csrf.reason === 'invalid_signature' ? 'Invalid CSRF token signature' : 'Invalid CSRF token';
      return withSecurityHeaders(Response.json({ error: message }, { status: 403 }), cspNonce, request, url.pathname);
    }
  }

  return withSecurityHeaders(await next(), cspNonce, request, url.pathname);
};

function originAllowed(request: Request, publicSiteUrl?: string): boolean {
  const origin = request.headers.get('Origin');
  // For state-changing login requests a same-origin browser always sends
  // Origin. A missing Origin on a non-safe method is treated as disallowed.
  if (!origin) return false;

  const requestOrigin = new URL(request.url).origin;
  const allowed = new Set([requestOrigin, 'http://localhost:4321', 'http://127.0.0.1:4321']);

  if (publicSiteUrl) {
    const site = new URL(publicSiteUrl);
    allowed.add(site.origin);
    if (!site.hostname.startsWith('www.')) {
      allowed.add(`${site.protocol}//www.${site.hostname}`);
    }
  }

  return allowed.has(origin);
}

async function rateLimit(context: Parameters<MiddlewareHandler>[0], pathname: string): Promise<Response | null> {
  const rule = RATE_LIMITS.find(item => item.pattern.test(pathname));
  if (!rule) return null;

  const runtime = cloudflareEnv as { CACHE?: KVNamespace; DB?: D1Database };
  // K-27: X-Forwarded-For is client-settable; CF-Connecting-IP is set by
  // Cloudflare's edge and cannot be forged by the client. Trusting XFF as
  // a fallback let a caller spoof a fresh IP per request to bypass this
  // very rate limiter.
  const ip = context.request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const windowId = Math.floor(Date.now() / (rule.windowSeconds * 1000));
  const key = `rl:${pathname}:${ip}`;

  // RT-27: critical rules count through an atomic D1 upsert. The KV
  // get-then-put below is a read-modify-write race (a burst overshoots the
  // limit), and a deployment without a CACHE binding previously had NO
  // limiting at all on these routes.
  if (rule.critical && runtime.DB) {
    try {
      const row = await runtime.DB.prepare(
        `INSERT INTO rate_limit_counters (key, window_id, count, updated_at)
         VALUES (?1, ?2, 1, ?3)
         ON CONFLICT(key, window_id) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at
         RETURNING count`,
      ).bind(key, windowId, nowSql()).first<{ count: number }>();
      const count = row?.count ?? 0;
      if (count > rule.limit) {
        return Response.json(
          { error: 'Rate limit exceeded' },
          { status: 429, headers: { 'Retry-After': String(rule.windowSeconds) } },
        );
      }
      if (count === 1) {
        // First request of this window: drop this key's stale windows so
        // counters do not accumulate for one-off visitors.
        await runtime.DB.prepare(
          `DELETE FROM rate_limit_counters WHERE key = ?1 AND window_id < ?2`,
        ).bind(key, windowId - 1).run().catch(() => {});
      }
      return null;
    } catch (err) {
      safeLog.warn('[rate-limit] d1-error', { error: err instanceof Error ? err.message : String(err), pathname });
      // Fall through to the KV path rather than hard-failing the route.
    }
  }

  const cache = runtime.CACHE;
  if (!cache) {
    // Fail closed for critical routes with neither D1 counter nor KV —
    // an unenforced limit on checkout/login is worse than a 503.
    if (rule.critical) {
      return Response.json(
        { error: 'Service temporarily unavailable. Please try again.' },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    return null;
  }

  try {
    const current = Number(await cache.get(key) ?? '0');
    if (current >= rule.limit) {
      return Response.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(rule.windowSeconds) } },
      );
    }
    await cache.put(key, String(current + 1), { expirationTtl: rule.windowSeconds * 2 });
  } catch (err) {
    safeLog.warn('[rate-limit] kv-error', { error: err instanceof Error ? err.message : String(err), pathname, critical: !!rule.critical });
    trackMetric(cloudflareEnv as { ANALYTICS?: AnalyticsEngineDataset }, {
      name: 'rate-limit.kv-error',
      indexes: [pathname],
      blobs: [err instanceof Error ? err.message : String(err)],
    }).catch(() => {});
    if (rule.critical) {
      return Response.json(
        { error: 'Service temporarily unavailable. Please try again.' },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
  }

  return null;
}

function withSecurityHeaders(response: Response, nonce: string, request: Request, pathname?: string): Response {
  const headers = new Headers(response.headers);
  const localDev = isLocalHttpDev(request);
  if (!localDev) {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }

  const isStaff = pathname ? /^\/staff(?:\/|$)/.test(pathname) || /^\/api\/staff/.test(pathname) : false;
  // Union of both hash sources, deduped. Served-byte hashes (collected
  // from prerendered output) match what browsers execute on those pages;
  // source-scanned hashes (scripts/csp-hashes-plugin) additionally cover
  // inline blocks on SSR pages that are never prerendered — e.g. /staff/*,
  // whose Astro-inlined scripts/styles the served-only lists miss entirely
  // (CSP then silently blocks them; see the api-code regression). Extra
  // entries that match nothing are harmless.
  const scriptHashes = [...new Set([...CSP_SERVED_SCRIPT_HASHES, ...getCspScriptHashes()])];
  const styleHashes = [...new Set([...CSP_SERVED_STYLE_HASHES, ...getCspStyleHashes()])];
  const csp = isStaff ? generateStaffCSP(nonce, localDev, scriptHashes, styleHashes) : generatePublicCSP(nonce, localDev, scriptHashes, styleHashes);

  headers.set('Content-Security-Policy', csp);
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('x-csp-nonce', nonce);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
