/**
 * Runs `astro build` with local Miniflare bindings (no Wrangler remote session).
 * Set CLOUDFLARE_VITE_FORCE_LOCAL=true so CI and offline builds do not require `wrangler login`.
 */
import { execSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

process.env.CLOUDFLARE_VITE_FORCE_LOCAL = 'true';
execSync('npx astro build', { stdio: 'inherit', env: process.env });

// RT-11: prerendered pages are served as static assets and bypass the
// Worker middleware, so they previously shipped with no CSP/security
// headers at all. Emit a hash-based policy into dist/client/_headers
// using the script/style hashes the CSP plugin generated for this build.
const hashesPath = 'src/generated/csp-hashes.ts';
const headersPath = 'dist/client/_headers';
if (existsSync(hashesPath) && existsSync(headersPath)) {
  const source = readFileSync(hashesPath, 'utf8');
  const section = (name) => {
    const start = source.indexOf(`export const ${name}`);
    if (start === -1) return [];
    const end = source.indexOf('];', start);
    const body = source.slice(start, end === -1 ? undefined : end);
    return body.match(/'sha256-[^']+'/g) ?? [];
  };
  const scriptHashes = section('CSP_SCRIPT_HASHES').join(' ');
  const styleHashes = section('CSP_STYLE_HASHES').join(' ');
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-hashes' ${scriptHashes}`,
    `style-src 'self' 'unsafe-hashes' ${styleHashes}`,
    "img-src 'self' https://cdn.zabirboutiques.com https://*.r2.dev data: blob:",
    "connect-src 'self' https://api.uddoktapay.com https://uddoktapay.com https://securepay.sslcommerz.com https://api.fraudbd.com https://api.resend.com https://*.r2.cloudflarestorage.com",
    "frame-src 'self' https://challenges.cloudflare.com https://securepay.sslcommerz.com https://uddoktapay.com",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://uddoktapay.com https://securepay.sslcommerz.com",
    "media-src 'self' https://cdn.zabirboutiques.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
  appendFileSync(headersPath, `\n/*\n  Content-Security-Policy: ${csp}\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: strict-origin-when-cross-origin\n  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload\n`);
  console.log('[build] appended static security headers to dist/client/_headers');
}
