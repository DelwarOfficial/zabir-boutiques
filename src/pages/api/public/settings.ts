import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { loadPublicSettings } from '../../../lib/server/public-settings-db';

export async function GET(context: APIContext): Promise<Response> {
  const env = getEnv(context);
  return Response.json({ ok: true, settings: await loadPublicSettings(env.DB) });
}
