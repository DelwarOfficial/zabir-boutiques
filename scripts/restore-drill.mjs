/**
 * RT-12 Phase 8 — real restore drill (local execution).
 *
 * The weekly in-worker verifyBackup proves the artifact can be downloaded
 * and decrypted, but only counts dump COMMENTS — a structurally broken dump
 * that writes the right comments would pass. This script performs the real
 * restore: it downloads the latest encrypted backup from R2, decrypts it
 * (AES-256-GCM, key = sha256(BACKUP_ENCRYPTION_KEY ?? SESSION_SECRET)),
 * executes the SQL dump into a scratch SQLite database (node:sqlite) after
 * replaying db/migrations for the schema, and compares the EXECUTED row
 * counts against the dump manifest. It also runs PRAGMA foreign_key_check
 * on the restored data.
 *
 * Usage:
 *   node scripts/restore-drill.mjs [--key backups/d1-....sql.enc] [--live]
 *
 * Env:
 *   BACKUP_ENCRYPTION_KEY (or SESSION_SECRET) — the artifact decryption key.
 *   CF_D1_READ_TOKEN — optional; falls back to extracting the wrangler
 *     OAuth token from %APPDATA%\xdg.config\.wrangler\config\default.toml.
 *
 * Exit codes: 0 = restore verified, 1 = drill failed, 2 = setup error.
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash, createDecipheriv, createHmac } from 'node:crypto';
import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ACCOUNT_ID = 'af7705b11e233be168f7a116c66cc812';
const D1_DATABASE_ID = '53be5b17-620b-4ce9-b812-ef7bd19b92c3';
const BACKUPS_BUCKET = 'zabir-backups';

/** AES-256-GCM decrypt of the [iv(12) | ciphertext | tag(16)] layout used by backupD1ToR2. */
export function decryptBackup(encrypted, keyMaterial) {
  if (!keyMaterial) {
    throw new Error('No decryption key: set BACKUP_ENCRYPTION_KEY (or SESSION_SECRET) in the environment.');
  }
  const key = createHash('sha256').update(keyMaterial, 'utf8').digest();
  const iv = encrypted.subarray(0, 12);
  const body = encrypted.subarray(12);
  const tag = body.subarray(body.length - 16);
  const ciphertext = body.subarray(0, body.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/** HMAC-SHA256 hex signature over the plaintext (backup customMetadata.signature). */
export function verifyBackupSignature(plaintext, signatureHex, secret) {
  if (!secret || !signatureHex) return false;
  return createHmac('sha256', secret).update(plaintext, 'utf8').digest('hex') === signatureHex;
}

/** FTS5 shadow tables are engine-internal and rebuilt on restore — never dumped directly. */
function isShadowTable(name) {
  return name.startsWith('products_fts_');
}

/**
 * Executes the SQL dump into an in-memory SQLite DB (schema first via the
 * migration chain), then compares executed row counts to the dump manifest.
 */
export function restoreAndCount(sqlDump, { migrationsDir = resolve('./db/migrations') } = {}) {
  const result = {
    ok: false,
    executedCounts: {},
    commentCounts: {},
    mismatches: [],
    missingFromDump: [],
    errors: [],
    fkViolations: [],
  };
  const db = new DatabaseSync(':memory:');
  try {
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      db.exec(readFileSync(join(migrationsDir, file), 'utf8'));
    }
  } catch (err) {
    result.errors.push(`migration replay failed: ${err.message}`);
    return result;
  }

  const schemaRows = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\'`)
    .all();
  const schemaTables = schemaRows.map((r) => r.name).filter((n) => !isShadowTable(n));

  try {
    db.exec(sqlDump);
  } catch (err) {
    result.errors.push(`dump execution failed: ${err.message}`);
  }

  for (const m of sqlDump.matchAll(/-- Table: (\S+) \((\d+) rows\)/g)) {
    result.commentCounts[m[1]] = Number(m[2]);
  }

  for (const table of Object.keys(result.commentCounts)) {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get();
      result.executedCounts[table] = row.n;
    } catch (err) {
      result.errors.push(`table ${table} unrestorable: ${err.message}`);
    }
  }

  result.missingFromDump = schemaTables.filter((t) => !(t in result.commentCounts));

  for (const [table, expected] of Object.entries(result.commentCounts)) {
    const actual = result.executedCounts[table];
    if (actual !== undefined && actual !== expected) {
      result.mismatches.push(`${table}: manifest=${expected} restored=${actual}`);
    }
  }

  try {
    const fks = db.prepare('PRAGMA foreign_key_check').all();
    result.fkViolations = fks.map((r) => `${r.table} rowid=${r.rowid} parent=${r.parent}`);
  } catch (err) {
    result.errors.push(`foreign_key_check failed: ${err.message}`);
  }

  result.ok =
    result.errors.length === 0 &&
    result.mismatches.length === 0 &&
    result.missingFromDump.length === 0 &&
    result.fkViolations.length === 0;
  return result;
}

// ─── CLI ───────────────────────────────────────────────────────────────────

function d1RestToken() {
  if (process.env.CF_D1_READ_TOKEN) return process.env.CF_D1_READ_TOKEN;
  const tomlPath = join(process.env.APPDATA ?? '', 'xdg.config', '.wrangler', 'config', 'default.toml');
  if (existsSync(tomlPath)) {
    const m = readFileSync(tomlPath, 'utf8').match(/oauth_token = "([^"]+)"/);
    if (m) return m[1];
  }
  return null;
}

async function d1Query(sql) {
  const token = d1RestToken();
  if (!token) throw new Error('No D1 token: set CF_D1_READ_TOKEN (or wrangler OAuth config) to auto-find the latest backup.');
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${D1_DATABASE_ID}/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params: [] }),
  });
  const json = await res.json();
  if (!json.success) throw new Error(`D1 REST error: ${JSON.stringify(json.errors)}`);
  // /query returns an ARRAY of result objects; take the first statement's rows.
  const payload = Array.isArray(json.result) ? json.result[0] : json.result;
  return payload?.results ?? [];
}

async function main() {
  const args = process.argv.slice(2);
  const keyArg = args.includes('--key') ? args[args.indexOf('--key') + 1] : null;
  const tmp = mkdtempSync(join(tmpdir(), 'restore-drill-'));
  let exitCode = 0;
  try {
    let objectKey = keyArg;
    if (!objectKey) {
      const rows = await d1Query(`SELECT r2_key, created_at FROM media_objects WHERE owner_type='backup' ORDER BY created_at DESC LIMIT 1`);
      objectKey = rows[0]?.r2_key;
      if (!objectKey) throw new Error('No backup found in media_objects (owner_type=backup). Was the hourly backup cron running?');
    }
    console.log(`[drill] latest backup: ${objectKey}`);

    const file = join(tmp, 'backup.sql.enc');
    execSync(`npx wrangler r2 object get ${BACKUPS_BUCKET}/${objectKey} --file ${file} --remote`, { stdio: 'inherit' });
    const encrypted = new Uint8Array(readFileSync(file));
    console.log(`[drill] downloaded ${encrypted.length} bytes`);

    const keyMaterial = process.env.BACKUP_ENCRYPTION_KEY ?? process.env.SESSION_SECRET;
    let plaintext;
    try {
      plaintext = Buffer.from(decryptBackup(encrypted, keyMaterial)).toString('utf8');
      console.log(`[drill] decrypted OK (AES-256-GCM auth tag verified — ciphertext integrity proven)`);
    } catch (err) {
      console.error(`[drill] DECRYPT FAILED: ${err.message}`);
      console.error(`[drill] The artifact was downloaded from R2 but could not be authenticated/decrypted with the provided key material.`);
      return 1;
    }
    console.log(`[drill] plaintext ${plaintext.length} bytes; HMAC signature check requires R2 customMetadata — covered by the weekly in-worker verifyBackup instead`);

    const result = restoreAndCount(plaintext, { migrationsDir: resolve('./db/migrations') });
    const tables = Object.keys(result.commentCounts);
    console.log(`[drill] dump manifest: ${tables.length} tables, ${Object.values(result.commentCounts).reduce((a, b) => a + b, 0)} rows`);
    for (const [t, n] of Object.entries(result.executedCounts)) {
      console.log(`[drill]   restored ${t}: ${n} (manifest ${result.commentCounts[t]})${n === result.commentCounts[t] ? '' : '  MISMATCH'}`);
    }
    if (result.mismatches.length) console.error(`[drill] mismatches: ${result.mismatches.join('; ')}`);
    if (result.missingFromDump.length) console.error(`[drill] schema tables missing from dump: ${result.missingFromDump.join(', ')}`);
    if (result.fkViolations.length) console.error(`[drill] FK violations in restored data: ${result.fkViolations.slice(0, 10).join('; ')}`);
    if (result.errors.length) console.error(`[drill] errors: ${result.errors.join('; ')}`);

    if (args.includes('--live')) {
      console.log('[drill] live D1 comparison (informational — live data drifts after the backup):');
      for (const t of Object.keys(result.executedCounts)) {
        try {
          const rows = await d1Query(`SELECT COUNT(*) AS n FROM "${t}"`);
          const live = rows[0]?.n ?? -1;
          const drift = live - result.executedCounts[t];
          console.log(`[drill]   ${t}: backup=${result.executedCounts[t]} live=${live} (drift ${drift >= 0 ? '+' : ''}${drift})`);
        } catch (err) {
          console.log(`[drill]   ${t}: live compare failed (${err.message})`);
        }
      }
    }

    if (result.ok) {
      console.log(`[drill] RESULT: PASS — backup restored into scratch SQLite; executed row counts match the dump manifest for all ${tables.length} tables; no FK violations.`);
    } else {
      console.error(`[drill] RESULT: FAIL`);
      exitCode = 1;
    }
  } catch (err) {
    console.error(`[drill] setup error: ${err.message}`);
    exitCode = 2;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return exitCode;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then((code) => process.exit(code)).catch((err) => {
    console.error(err);
    process.exit(2);
  });
}
