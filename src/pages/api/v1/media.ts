/**
 * POST /api/v1/media  [media:write]  — upload a product image
 *
 * Mirrors /api/staff/uploads exactly: byte-level MIME verification,
 * Tinify compression + thumbnail when configured, direct R2 write
 * otherwise, product_images + media_objects rows, and the async image
 * processing queue when the upload lands uncompressed. The media object
 * is attributed to the API key (uploaded_by_api_key_id), not a staff
 * session.
 */
import type { APIContext } from 'astro';
import { getEnv } from '../../../lib/env';
import { compressImage, downloadCompressed, generateThumbnail, thumbnailR2Key } from '../../../lib/tinify';
import { enqueueImageProcessing } from '../../../queues/consumers';
import { nowSql } from '../../../lib/dates';
import { requireV1Scope, v1AuditActor } from '../../../lib/v1-auth';
import { writeCriticalAuditLog, clientIp, userAgent } from '../../../lib/audit';
import {
  assertCanWriteMedia,
  assertProductExists,
  productMediaR2Key,
  recordMediaObject,
  sha256Hex,
  MediaAccessError
} from '../../../lib/media-access';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const MAX_SIZE = 20 * 1024 * 1024;

function detectImageMime(buffer: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buffer.slice(0, 32));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a')) return 'image/gif';
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  return null;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

export async function POST(context: APIContext): Promise<Response> {
  const auth = await requireV1Scope(context, 'media:write', 'v1.media.upload');
  if ('error' in auth) return auth.error;
  const { env, principal } = auth.auth;
  const now = nowSql();

  let formData: FormData;
  try { formData = await context.request.formData(); } catch { return Response.json({ ok: false, error: 'Invalid form data' }, { status: 400 }); }

  const file = formData.get('file') as File | null;
  if (!file) return Response.json({ ok: false, error: 'No file uploaded' }, { status: 400 });

  if (!ALLOWED_TYPES.has(file.type)) {
    return Response.json({ ok: false, error: 'Invalid file type. Allowed: JPEG, PNG, WebP, GIF, AVIF' }, { status: 400 });
  }
  if (file.size > MAX_SIZE) {
    return Response.json({ ok: false, error: 'File too large. Max 20MB' }, { status: 400 });
  }

  const productId = formData.get('product_id') as string | null;
  if (!productId) return Response.json({ ok: false, error: 'Missing product_id' }, { status: 400 });

  try {
    await assertProductExists(env.DB, productId);
    assertCanWriteMedia({ type: 'api_key', key: principal }, {
      bucket: 'MEDIA',
      ownerType: 'product',
      ownerId: productId,
      visibility: 'staff'
    });
  } catch (err) {
    if (err instanceof MediaAccessError) return err.toResponse();
    throw err;
  }

  const ext = file.name.split('.').pop() ?? 'jpg';
  const r2Key = productMediaR2Key(productId, ext);
  const buffer = await file.arrayBuffer();
  const detectedType = detectImageMime(buffer);
  if (!detectedType || detectedType !== file.type) {
    return Response.json({ ok: false, error: 'Invalid image content. File bytes do not match the declared image type.' }, { status: 400 });
  }
  let storedBuffer = buffer;
  let storedContentType = file.type;

  const compressResult = await compressImage(buffer, env.TINIFY_API_KEY, env);

  let isCompressed = 0;
  let thumbnailUploaded = false;

  if (compressResult.ok) {
    const downloaded = await downloadCompressed(compressResult.locationUrl, env.TINIFY_API_KEY, env);
    if (downloaded.ok) {
      await env.MEDIA.put(r2Key, downloaded.compressed, { httpMetadata: { contentType: compressResult.contentType } });
      storedBuffer = downloaded.compressed;
      storedContentType = compressResult.contentType;
      isCompressed = 1;

      const thumbResult = await generateThumbnail(compressResult.locationUrl, env.TINIFY_API_KEY, env);
      if (thumbResult.ok) {
        const thumbKey = thumbnailR2Key(r2Key);
        await env.MEDIA.put(thumbKey, thumbResult.data, { httpMetadata: { contentType: 'image/webp' } });
        thumbnailUploaded = true;
      }
    } else {
      await env.MEDIA.put(r2Key, buffer, { httpMetadata: { contentType: file.type } });
    }
  } else {
    await env.MEDIA.put(r2Key, buffer, { httpMetadata: { contentType: file.type } });
  }

  const imageId = crypto.randomUUID();
  const contentHash = await sha256Hex(storedBuffer);
  const altText = (formData.get('alt_text') as string | null)?.trim() || null;
  await env.DB.prepare(
    `INSERT INTO product_images (id, product_id, r2_key, is_compressed, alt_text, sort_order, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6)`
  ).bind(imageId, productId, r2Key, isCompressed, altText, now).run();

  await recordMediaObject(env.DB, {
    id: imageId,
    r2Key,
    bucket: 'MEDIA',
    ownerType: 'product',
    ownerId: productId,
    visibility: 'staff',
    contentType: storedContentType,
    sha256: contentHash,
    uploadedByStaffId: null,
    uploadedByApiKeyId: principal.id,
    createdAt: now
  });

  if (!isCompressed) {
    enqueueImageProcessing(env, r2Key, productId).catch(() => {});
  }

  await writeCriticalAuditLog(env.DB, {
    ...v1AuditActor(principal),
    action: 'media.upload',
    entityType: 'product_image',
    entityId: imageId,
    metadata: { ...v1AuditActor(principal).metadata, product_id: productId, r2_key: r2Key, sha256: contentHash, compressed: isCompressed === 1, thumbnail: thumbnailUploaded },
    ipAddress: clientIp(context.request),
    userAgent: userAgent(context.request),
  });

  return Response.json({
    ok: true,
    image_id: imageId,
    r2_key: r2Key,
    compressed: isCompressed === 1,
    thumbnail_key: thumbnailUploaded ? thumbnailR2Key(r2Key) : null,
  }, { status: 201 });
}
