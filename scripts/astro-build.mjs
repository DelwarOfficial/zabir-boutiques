/**
 * Runs `astro build` with local Miniflare bindings (no Wrangler remote session).
 * Set CLOUDFLARE_VITE_FORCE_LOCAL=true so CI and offline builds do not require `wrangler login`.
 */
import { execSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

process.env.CLOUDFLARE_VITE_FORCE_LOCAL = 'true';
execSync('npx astro build', { stdio: 'inherit', env: process.env });

// RT-11: prerendered pages are served as static assets and bypass the
// Worker middleware, so they previously shipped with no CSP/security
// headers at all. CSP hash-sources must match the bytes the browser
// executes, and Astro rewrites inline script whitespace when compiling —
// so the only trustworthy source is the built HTML itself. Hash every
// inline <script>/<style> body from dist/client/**/*.html (raw bytes),
// and union with the plugin's source-derived hashes for SSR pages.
const hashesPath = 'src/generated/csp-hashes.ts';
const headersPath = 'dist/client/_headers';

function walkHtml(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walkHtml(p, out);
    else if (entry.name.endsWith('.html')) out.push(p);
  }
  return out;
}

function sha256Base64(value) {
  return `'sha256-${createHash('sha256').update(Buffer.from(value, 'utf8')).digest('base64')}'`;
}

const scriptHashes = new Set();
const styleHashes = new Set();
if (existsSync('dist/client')) {
  const scriptRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  const styleRe = /<style(?![^>]*\bhref=)[^>]*>([\s\S]*?)<\/style>/gi;
  for (const file of walkHtml('dist/client')) {
    const html = readFileSync(file, 'utf8');
    let m;
    scriptRe.lastIndex = 0;
    while ((m = scriptRe.exec(html)) !== null) {
      if (m[1].trim()) scriptHashes.add(sha256Base64(m[1]));
    }
    styleRe.lastIndex = 0;
    while ((m = styleRe.exec(html)) !== null) {
      if (m[1].trim()) styleHashes.add(sha256Base64(m[1]));
    }
    if (file.endsWith('index.html') && join(file) === join('dist', 'client', 'index.html')) {
      // served-bytes walk verified separately; no debug output in normal builds
    }
  }
}

if (existsSync(hashesPath) && existsSync(headersPath)) {
  const source = readFileSync(hashesPath, 'utf8');
  const section = (name) => {
    const start = source.indexOf(`export const ${name}`);
    if (start === -1) return [];
    const end = source.indexOf('];', start);
    const body = source.slice(start, end === -1 ? undefined : end);
    return body.match(/'sha256-[^']+'/g) ?? [];
  };
  for (const h of section('CSP_SCRIPT_HASHES')) scriptHashes.add(h);
  for (const h of section('CSP_STYLE_HASHES')) styleHashes.add(h);
}

if (existsSync(headersPath)) {
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-hashes' ${[...scriptHashes].join(' ')}`,
    `style-src 'self' 'unsafe-hashes' ${[...styleHashes].join(' ')}`,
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
  console.log(`[build] appended static security headers (${scriptHashes.size} script hashes, ${styleHashes.size} style hashes) to dist/client/_headers`);
}
