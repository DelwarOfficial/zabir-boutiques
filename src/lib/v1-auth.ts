/**
 * v1 Agent API auth [MCP server / external integrations]
 *
 * /api/v1/* endpoints authenticate with a zbk_ API key (Authorization:
 * Bearer or X-API-Key) instead of a staff session. Every v1 call is
 * recorded in api_audit_logs (provider "v1") so agent activity is
 * auditable exactly like any other integration.
 *
 * Deliberate differences from the staff session path:
 * - No CSRF: these endpoints never read cookies, so a cross-site
 *   request carries no credentials. The Bearer key is the credential.
 * - No Turnstile: bot protection does not apply to machine clients;
 *   the key itself (scoped, revocable, IP-allowlistable, rate-limited)
 *   is the control.
 * - No session step-up: the key is already a machine credential
 *   guarded by scope + allowlist + rate limits.
 * The two-person rule on stock decreases is still enforced by the
 * inventory endpoint itself, exactly as the staff path does.
 */
import type { APIContext } from 'astro';
import { getEnv } from './env';
import { requireApiKeyScope, ApiKeyError, type ApiKeyPrincipal, type ApiKeyScope } from './api-keys';
import { writeApiAuditLog } from './api-audit';

export interface V1Auth {
  principal: ApiKeyPrincipal;
  env: ReturnType<typeof getEnv>;
}

export async function requireV1Scope(
  context: APIContext,
  scope: ApiKeyScope,
  operation: string,
): Promise<{ auth: V1Auth } | { error: Response }> {
  const env = getEnv(context);
  try {
    const principal = await requireApiKeyScope(env.DB, context.request, env.PASSWORD_PEPPER, scope);
    void writeApiAuditLog(env.DB, {
      provider: 'v1',
      operation,
      requestId: crypto.randomUUID(),
      status: 'success',
      redactedRequestSummary: `scope=${scope} key=${principal.name}`,
    });
    return { auth: { principal, env } };
  } catch (err) {
    if (err instanceof ApiKeyError) {
      void writeApiAuditLog(env.DB, {
        provider: 'v1',
        operation,
        requestId: crypto.randomUUID(),
        status: 'error',
        errorCode: err.code,
      });
      return { error: err.toResponse() };
    }
    throw err;
  }
}

/** Audit actor for v1 writes: the API key, not a staff member. */
export function v1AuditActor(principal: ApiKeyPrincipal) {
  return {
    actorStaffId: null as string | null,
    actorRole: 'api_key' as const,
    metadata: { apiKeyId: principal.id, apiKeyName: principal.name },
  };
}
