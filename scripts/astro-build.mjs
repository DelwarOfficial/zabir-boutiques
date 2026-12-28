/**
 * Runs `astro build` with local Miniflare bindings (no Wrangler remote session).
 * Set CLOUDFLARE_VITE_FORCE_LOCAL=true so CI and offline builds do not require `wrangler login`.
 */
import { execSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

process.env.CLOUDFLARE_VITE_FORCE_LOCAL = 'true';
execSync('npx astro build', { stdio: 'inherit', env: process.env });

// RT-11: prerendered pages are served as static assets and bypass the
// Worker middleware, so they previously shipped with no CSP/security
// headers at all. CSP hash-sources must match the bytes the browser
// executes, and Astro rewrites inline script whitespace when compiling —
// so the only trustworthy source is the built HTML itself.
// Cloudflare's _headers caps a single line at 2000 chars, so CSP is
// emitted per exact path (each page's own served-byte hashes) instead of
// one site-wide line; the /* section carries only the non-CSP headers so
// multiple matching rules never emit two conflicting CSP headers.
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

/** dist/client/.../index.html → request paths that serve this file. */
function urlPathsForFile(file) {
  const rel = file.slice('dist/client'.length).replace(/\\/g, '/');
  if (rel === '/index.html') return ['/', '/index.html'];
  const dir = rel.slice(0, -'/index.html'.length);
  return [dir, `${dir}/`];
}

const securityHeaders = [
  'X-Content-Type-Options: nosniff',
  'X-Frame-Options: DENY',
  'Referrer-Policy: strict-origin-when-cross-origin',
  'Strict-Transport-Security: max-age=31536000; includeSubDomains; preload',
];

if (existsSync(headersPath) && existsSync('dist/client')) {
  const scriptRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  const styleRe = /<style(?![^>]*\bhref=)[^>]*>([\s\S]*?)<\/style>/gi;
  // Workers assets _headers cannot match the root document via "/" or
  // "/index.html" (verified in production), so the homepage's served-byte
  // policy becomes the /* fallback; every other page detaches it and sets
  // its own per-path policy.
  const rootFile = join('dist/client', 'index.html');
  const cspFor = (scriptHashes, styleHashes) => [
    "default-src 'self'",
    `script-src 'self' 'unsafe-hashes' https://static.cloudflareinsights.com ${[...scriptHashes].join(' ')}`,
    `style-src 'self' 'unsafe-hashes' ${[...styleHashes].join(' ')}`,
    "img-src 'self' https://cdn.zabirboutiques.com https://*.r2.dev data: blob:",
    "connect-src 'self' https://api.uddoktapay.com https://uddoktapay.com https://securepay.sslcommerz.com https://api.fraudbd.com https://api.resend.com https://*.r2.cloudflarestorage.com https://static.cloudflareinsights.com",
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
  const emitSection = (paths, csp) => {
    const lines = paths;
    const headers = [];
    if (csp === null) headers.push('! Content-Security-Policy');
    else headers.push(`Content-Security-Policy: ${csp}`);
    headers.push(...securityHeaders);
    appendFileSync(headersPath, `\n${lines.join('\n')}\n${headers.map(h => `  ${h}`).join('\n')}`);
  };
  let appended = 0;
  for (const file of walkHtml('dist/client')) {
    const html = readFileSync(file, 'utf8');
    const scriptHashes = new Set();
    const styleHashes = new Set();
    let m;
    scriptRe.lastIndex = 0;
    while ((m = scriptRe.exec(html)) !== null) {
      if (m[1].trim()) scriptHashes.add(sha256Base64(m[1]));
    }
    styleRe.lastIndex = 0;
    while ((m = styleRe.exec(html)) !== null) {
      if (m[1].trim()) styleHashes.add(sha256Base64(m[1]));
    }
    const csp = cspFor(scriptHashes, styleHashes);
    if (csp.length > 2000) {
      console.warn(`[build] CSP for ${file} exceeds the 2000-char _headers line limit (${csp.length}); skipped — move inline scripts on this page into external files.`);
      continue;
    }
    if (file === rootFile) {
      appendFileSync(headersPath, `\n/*\n  Content-Security-Policy: ${csp}\n${securityHeaders.map(h => `  ${h}`).join('\n')}`);
    } else {
      emitSection(urlPathsForFile(file), null);
      appendFileSync(headersPath, `\n${urlPathsForFile(file).join('\n')}\n  Content-Security-Policy: ${csp}`);
    }
    appended++;
  }
  console.log(`[build] appended static security headers for ${appended} page(s) to dist/client/_headers`);
}
