import { readdirSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const mode = process.argv.includes('--remote') ? '--remote' : '--local';
const dbName = process.env.D1_DATABASE ?? 'zabir-db';
const dir = 'db/migrations';
const continueOnError = process.argv.includes('--continue-on-error');
const fromArg = process.argv.find((arg) => arg.startsWith('--from='));
const fromVersion = fromArg?.slice('--from='.length);

const allFiles = readdirSync(dir)
  .filter((file) => /^\d{4}_.+\.sql$/.test(file))
  .filter((file) => !fromVersion || file >= fromVersion)
  .sort();

// RT-32: skip migrations already recorded in schema_migrations when the
// ledger is readable. Replaying rebuild migrations (0013/0017/0018/0027)
// against an evolved schema fails on column-count mismatches, so a
// ledger-aware runner is the safe default; unreadable ledger falls back
// to the previous replay-everything behavior.
function appliedVersions(): Set<string> {
  try {
    const out = execSync(
      `npx wrangler d1 execute ${dbName} ${mode} --json --command "SELECT version FROM schema_migrations"`,
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const parsed = JSON.parse(out);
    const rows = parsed?.[0]?.results ?? [];
    return new Set(rows.map((r: { version: string }) => r.version));
  } catch {
    return new Set();
  }
}

const applied = appliedVersions();
const files = process.argv.includes('--all')
  ? allFiles
  : allFiles.filter((file) => !applied.has(file.replace(/\.sql$/, '')));
if (files.length < allFiles.length) {
  console.log(`Skipping ${allFiles.length - files.length} already-applied migration(s) from schema_migrations ledger.`);
}

let failures = 0;
const tmpDir = mkdtempSync(join(tmpdir(), 'd1-migrate-'));

function prepareSqlForMode(sql: string): string {
  if (mode !== '--remote') return sql;

  // D1 remote imports reject explicit top-level SQL transaction wrappers.
  // Trigger bodies still use BEGIN/END blocks, so only strip exact wrapper lines.
  return sql
    .split(/\r?\n/)
    .filter((line) => !/^\s*(BEGIN\s+TRANSACTION|COMMIT)\s*;\s*$/i.test(line))
    .join('\n')
    .trim();
}

try {
  for (const file of files) {
    const path = join(dir, file);
    const sql = prepareSqlForMode(readFileSync(path, 'utf-8').trim());
    if (!sql) { console.log(`Skipping empty ${file}`); continue; }
    console.log(`Applying ${path} (${mode})`);

    const tmpFile = join(tmpDir, file);
    writeFileSync(tmpFile, sql, 'utf-8');

    try {
      execSync(`npx wrangler d1 execute ${dbName} ${mode} --file "${tmpFile}"`, { stdio: 'inherit' });
    } catch (err) {
      failures++;
      if (continueOnError) {
        console.warn(`  ⚠ ${file} failed (continuing): ${(err as Error).message?.split('\n')[0]}`);
      } else {
        throw err;
      }
    }
  }
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

if (failures > 0) {
  console.warn(`\n${failures} migration(s) had errors.`);
  if (!continueOnError) process.exit(1);
}
