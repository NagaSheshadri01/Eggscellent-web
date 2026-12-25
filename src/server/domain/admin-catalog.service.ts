import 'server-only';
import { revalidatePath } from 'next/cache';
import { writeAuditLog } from '@/server/domain/export.service';
import { detectAndValidateImageBytes } from '@/server/domain/media.service';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { AppRole } from '@/server/auth/sessions';
import type {
  ArchiveVariantInput,
  CreateParentProductInput,
  CreateVariantInput,
  UpdateParentProductInput,
  UpdateVariantInput,
} from '@/shared/schemas/admin-config';
import type { Json } from '@/shared/types/database.types';

export const PRODUCT_IMAGES_BUCKET = 'product-images';
export const MAX_PRODUCT_IMAGE_UPLOAD_BYTES = 1024 * 1024;
export const MAX_PRODUCT_WEBP_BYTES = 150 * 1024;

const PAGE_SIZE = 500;
const MAX_PAGES = 200;

export interface CatalogActor {
  userId: string;
  role: AppRole;
}

export function revalidateCatalogCache(): void {
  try {
    revalidatePath('/');
    revalidatePath('/products/[slug]', 'page');
    revalidatePath('/api/catalog');
  } catch {
    // No-op outside a Next.js request context (e.g. unit tests).
  }
}

const internal = (scope: string, error: unknown): HttpError => {
  logError(scope, error);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
};

const isUniqueViolation = (error: { code?: string } | null | undefined): boolean => error?.code === '23505';

const duplicateSlug = (): HttpError => new HttpError(409, 'DUPLICATE_SLUG', 'A product with this slug already exists.');

export async function listAdminCatalog() {
  const db = getAdminClient();
  const [parentsRes, variantsRes] = await Promise.all([
    db.from('parent_products').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
    db.from('product_variants').select('*').order('created_at', { ascending: true }),
  ]);
  if (parentsRes.error) throw internal('admin catalog parents query failed', parentsRes.error);
  if (variantsRes.error) throw internal('admin catalog variants query failed', variantsRes.error);

  const counts = new Map<string, { active: number; paused: number }>();
  let cursor: string | null = null;
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let query = db
      .from('subscriptions')
      .select('id, variant_id, status')
      .in('status', ['ACTIVE', 'PAUSED'])
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (cursor) query = query.gt('id', cursor);
    const res = await query;
    if (res.error) throw internal('admin catalog subscriber count failed', res.error);
    const rows = res.data ?? [];
    for (const row of rows) {
      const entry = counts.get(row.variant_id) ?? { active: 0, paused: 0 };
      if (row.status === 'ACTIVE') entry.active += 1;
      else entry.paused += 1;
      counts.set(row.variant_id, entry);
    }
    if (rows.length < PAGE_SIZE) {
      complete = true;
      break;
    }
    cursor = rows[rows.length - 1]!.id;
  }
  if (!complete) throw internal('admin catalog subscriber count exceeded page ceiling', new Error('PAGE_CEILING'));

  const variantsByParent = new Map<string, Array<(typeof variantsRes.data)[number] & { active_subscriber_count: number; paused_subscriber_count: number }>>();
  for (const variant of variantsRes.data ?? []) {
    const c = counts.get(variant.id);
    const list = variantsByParent.get(variant.parent_product_id) ?? [];
    list.push({ ...variant, active_subscriber_count: c?.active ?? 0, paused_subscriber_count: c?.paused ?? 0 });
    variantsByParent.set(variant.parent_product_id, list);
  }
  return {
    parents: (parentsRes.data ?? []).map((parent) => ({ ...parent, variants: variantsByParent.get(parent.id) ?? [] })),
  };
}

export async function createParentProduct(actor: CatalogActor, input: CreateParentProductInput, ipAddress?: string | null) {
  const { data, error } = await getAdminClient().from('parent_products').insert(input).select('*').single();
  if (error || !data) {
    if (isUniqueViolation(error)) throw duplicateSlug();
    throw internal('create parent product failed', error);
  }
  await writeAuditLog({
    action: 'CATALOG_PARENT_CREATED',
    actor_user_id: actor.userId,
    target_type: 'parent_product',
    target_id: data.id,
    metadata: { slug: data.slug },
    ipAddress,
  });
  revalidateCatalogCache();
  return { parent: data };
}

export async function updateParentProduct(
  actor: CatalogActor,
  parentId: string,
  input: UpdateParentProductInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const existing = await db.from('parent_products').select('id').eq('id', parentId).maybeSingle();
  if (existing.error) throw internal('load parent product failed', existing.error);
  if (!existing.data) throw new HttpError(404, 'NOT_FOUND', 'Parent product not found.');

  if (input.is_archived === true) {
    const subs = await db
      .from('subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('parent_product_id', parentId)
      .in('status', ['ACTIVE', 'PAUSED']);
    if (subs.error) throw internal('count parent subscribers failed', subs.error);
    if ((subs.count ?? 0) > 0) {
      throw new HttpError(
        409,
        'ACTIVE_SUBSCRIBERS_EXIST',
        'Cannot archive a product with active or paused subscriptions. Migrate or cancel subscribers first.',
      );
    }
  }

  const { data, error } = await db
    .from('parent_products')
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq('id', parentId)
    .select('*')
    .single();
  if (error || !data) {
    if (isUniqueViolation(error)) throw duplicateSlug();
    throw internal('update parent product failed', error);
  }
  await writeAuditLog({
    action: 'CATALOG_PARENT_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'parent_product',
    target_id: parentId,
    metadata: { changed_keys: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined).join(',') },
    ipAddress,
  });
  revalidateCatalogCache();
  return { parent: data };
}

export async function createProductVariant(actor: CatalogActor, input: CreateVariantInput, ipAddress?: string | null) {
  const db = getAdminClient();
  const parent = await db.from('parent_products').select('id').eq('id', input.parent_product_id).maybeSingle();
  if (parent.error) throw internal('load parent product failed', parent.error);
  if (!parent.data) throw new HttpError(404, 'NOT_FOUND', 'Parent product not found.');

  const { data, error } = await db.from('product_variants').insert(input).select('*').single();
  if (error || !data) throw internal('create variant failed', error);
  await writeAuditLog({
    action: 'CATALOG_VARIANT_CREATED',
    actor_user_id: actor.userId,
    target_type: 'product_variant',
    target_id: data.id,
    metadata: { parent_product_id: input.parent_product_id, label: data.label },
    ipAddress,
  });
  revalidateCatalogCache();
  return { variant: data };
}

export async function updateProductVariant(
  actor: CatalogActor,
  variantId: string,
  input: UpdateVariantInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const existingRes = await db.from('product_variants').select('*').eq('id', variantId).maybeSingle();
  if (existingRes.error) throw internal('load variant failed', existingRes.error);
  const existing = existingRes.data;
  if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Product variant not found.');

  const effectiveMrp = input.mrp_paise ?? existing.mrp_paise;
  const effectiveOneTime = input.one_time_price_paise ?? existing.one_time_price_paise;
  const effectiveSub = input.subscription_price_paise ?? existing.subscription_price_paise;
  if (effectiveOneTime > effectiveMrp || effectiveSub > effectiveMrp) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Selling prices cannot exceed MRP.');
  }

  const { data, error } = await db
    .from('product_variants')
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq('id', variantId)
    .select('*')
    .single();
  if (error || !data) throw internal('update variant failed', error);

  let affected: number | null = null;
  let shortcut: string | null = null;
  if (input.subscription_price_paise !== undefined && input.subscription_price_paise !== existing.subscription_price_paise) {
    const countRes = await db
      .from('subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('variant_id', variantId)
      .eq('status', 'ACTIVE');
    if (countRes.error) throw internal('count affected subscribers failed', countRes.error);
    affected = countRes.count ?? 0;
    shortcut = `/admin/campaigns?variant_id=${variantId}`;
  }

  const changed = Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined);
  const metadata: Record<string, string | number | null> = { changed_keys: changed.join(',') };
  for (const key of ['mrp_paise', 'one_time_price_paise', 'subscription_price_paise'] as const) {
    if (input[key] !== undefined && input[key] !== existing[key]) {
      metadata[`old_${key}`] = existing[key];
      metadata[`new_${key}`] = input[key] ?? null;
    }
  }
  for (const key of ['one_time_in_stock', 'subscription_in_stock'] as const) {
    if (input[key] !== undefined && input[key] !== existing[key]) {
      metadata[`old_${key}`] = String(existing[key]);
      metadata[`new_${key}`] = String(input[key]);
    }
  }
  await writeAuditLog({
    action: actor.role === 'OPERATIONS_STAFF' ? 'CATALOG_VARIANT_STOCK_TOGGLED' : 'CATALOG_VARIANT_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'product_variant',
    target_id: variantId,
    metadata,
    ipAddress,
  });
  revalidateCatalogCache();
  return { variant: data, affected_active_subscriber_count: affected, campaign_shortcut_url: shortcut };
}

const ARCHIVE_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  MIGRATION_REQUIRED: 409,
  ACTIVE_SUBSCRIBERS_EXIST: 409,
  CONFLICT: 409,
  VALIDATION_ERROR: 400,
  FORBIDDEN: 403,
};
const ARCHIVE_MESSAGE: Record<string, string> = {
  NOT_FOUND: 'The requested record was not found.',
  MIGRATION_REQUIRED: 'This variant has active subscribers; choose a migration target.',
  ACTIVE_SUBSCRIBERS_EXIST: 'This variant has active subscribers; choose a migration target.',
  CONFLICT: 'The request conflicts with the current state.',
  VALIDATION_ERROR: 'Request validation failed.',
  FORBIDDEN: 'You do not have access to this action.',
};

export async function archiveProductVariant(
  actor: CatalogActor,
  variantId: string,
  input: ArchiveVariantInput,
  ipAddress?: string | null,
) {
  const migrateTo = input.migrate_to_variant_id ?? undefined;
  const { data, error } = await getAdminClient().rpc('rpc_archive_variant_with_migration', {
    p_actor_user_id: actor.userId,
    p_variant_id: variantId,
    ...(migrateTo ? { p_migrate_to_variant_id: migrateTo } : {}),
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) {
    const token = /^([A-Z_]+):/.exec(error.message ?? '')?.[1];
    const status = token ? ARCHIVE_STATUS[token] : undefined;
    if (token && status !== undefined) throw new HttpError(status, token, ARCHIVE_MESSAGE[token] ?? 'Request failed.');
    throw internal('archive variant rpc failed', error);
  }
  const result = (data ?? {}) as Record<string, Json | undefined>;
  const migrated = typeof result.migrated_subscriptions === 'number' ? result.migrated_subscriptions : 0;
  await writeAuditLog({
    action: 'CATALOG_VARIANT_ARCHIVED',
    actor_user_id: actor.userId,
    target_type: 'product_variant',
    target_id: variantId,
    metadata: { migrate_to_variant_id: migrateTo ?? null, migrated_count: migrated },
    ipAddress,
  });
  revalidateCatalogCache();
  return { ok: true as const, variant_id: variantId, migrated_count: migrated, rpc_result: data };
}

export async function uploadProductImage(actor: CatalogActor, fileBytes: Uint8Array, ipAddress?: string | null) {
  if (fileBytes.byteLength === 0) throw new HttpError(400, 'VALIDATION_ERROR', 'Product photo is required.');
  if (fileBytes.byteLength > MAX_PRODUCT_WEBP_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Product photo must be a compressed WebP image of 150 KB or less.');
  }
  const invalidImage = () => new HttpError(400, 'VALIDATION_ERROR', 'Product photo must be a valid WebP image.');
  let verified;
  try {
    verified = detectAndValidateImageBytes(fileBytes, { allowed: ['webp'], maxBytes: MAX_PRODUCT_WEBP_BYTES });
  } catch (err) {
    if (err instanceof HttpError && err.status === 413) throw err;
    throw invalidImage();
  }
  if (verified.contentType !== 'image/webp') throw invalidImage();

  const storagePath = `products/${crypto.randomUUID()}.webp`;
  const storage = getAdminClient().storage.from(PRODUCT_IMAGES_BUCKET);
  const upload = await storage.upload(storagePath, fileBytes, {
    contentType: 'image/webp',
    upsert: false,
    cacheControl: '31536000',
  });
  if (upload.error) throw internal('product image upload failed', upload.error);
  const imageUrl = storage.getPublicUrl(storagePath).data.publicUrl;

  await writeAuditLog({
    action: 'CATALOG_IMAGE_UPLOADED',
    actor_user_id: actor.userId,
    target_type: 'product_image',
    target_id: storagePath,
    metadata: { size_bytes: fileBytes.byteLength, content_type: 'image/webp' },
    ipAddress,
  });
  return { image_url: imageUrl, storage_path: storagePath, content_type: 'image/webp' as const, size_bytes: fileBytes.byteLength };
}
