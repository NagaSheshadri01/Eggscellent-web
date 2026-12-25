import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
const rpcCalls: Array<{ fn: string; args: Row }> = [];
const uploads: Array<{ path: string; opts: Row }> = [];
let rpcResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };
let insertError: { code: string; message: string } | null = null;
let idSeq = 0;

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const orders: Array<[string, boolean]> = [];
  let lim = Infinity;
  let mode: 'select' | 'insert' | 'update' = 'select';
  let payload: Row = {};
  let head = false;
  const run = () => {
    const rows = (store[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (mode === 'insert') {
      if (insertError) return { data: null, error: insertError };
      const row = { id: `00000000-0000-4000-8000-${String(++idSeq).padStart(12, '0')}`, ...payload };
      (store[table] ??= []).push(row);
      return { data: row, error: null };
    }
    if (mode === 'update') {
      if (insertError) return { data: null, error: insertError };
      const row = rows[0];
      if (row) Object.assign(row, payload);
      return { data: row ?? null, error: null };
    }
    if (head) return { data: null, count: rows.length, error: null };
    let out = rows.map((r) => ({ ...r }));
    for (const [c, asc] of [...orders].reverse()) {
      out = out.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
    }
    return { data: out.slice(0, lim), error: null };
  };
  const q: any = {
    select: (_c?: string, o?: { head?: boolean }) => ((head = !!o?.head), q),
    insert: (p: Row) => ((mode = 'insert'), (payload = p), q),
    update: (p: Row) => ((mode = 'update'), (payload = p), q),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
    gt: (c: string, v: string) => (filters.push((r) => r[c] > v), q),
    order: (c: string, o: { ascending: boolean }) => (orders.push([c, o.ascending]), q),
    limit: (n: number) => ((lim = n), q),
    single: () => Promise.resolve(run()),
    maybeSingle: () => {
      const r = run() as { data: Row[] | Row | null; error: unknown };
      return Promise.resolve({ data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error });
    },
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: builder,
    rpc: (fn: string, args: Row) => (rpcCalls.push({ fn, args }), Promise.resolve(rpcResult)),
    storage: {
      from: () => ({
        upload: (path: string, _b: Uint8Array, opts: Row) => (uploads.push({ path, opts }), Promise.resolve({ error: null })),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
      }),
    },
  }),
}));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn() }));
const writeAuditLog = vi.fn(async () => undefined);
vi.mock('@/server/domain/export.service', () => ({ writeAuditLog: (...a: unknown[]) => (writeAuditLog as any)(...a) }));
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { GET as parentsGET, POST as parentsPOST } from '@/app/api/admin/catalog/parents/route';
import { PATCH as parentPATCH } from '@/app/api/admin/catalog/parents/[id]/route';
import { POST as variantsPOST } from '@/app/api/admin/catalog/variants/route';
import { PATCH as variantPATCH } from '@/app/api/admin/catalog/variants/[id]/route';
import { POST as archivePOST } from '@/app/api/admin/catalog/variants/[id]/archive/route';
import { POST as uploadPOST } from '@/app/api/admin/catalog/upload-image/route';
import {
  archiveProductVariant,
  updateProductVariant,
  uploadProductImage,
} from '@/server/domain/admin-catalog.service';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P1 = '11111111-1111-4111-8111-111111111111';
const V1 = '22222222-2222-4222-8222-222222222222';
const V2 = '33333333-3333-4333-8333-333333333333';
let role = 'SUPER_ADMIN';
const json = async (res: Response) => (await res.json()) as Record<string, any>;

const parentBody = {
  slug: 'country-eggs', name: 'Country Eggs', category: 'Eggs', description: 'd', batch_number: 'B1',
  food_type_symbol: 'NON_VEG', shelf_life_text: '10 days', storage_instructions: 'cool', packer_details: 'p',
  country_of_origin: 'India', image_url: '/assets/5-2377.webp',
};
const req = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${url}`, {
    method,
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const actor = { userId: ADMIN, role: 'SUPER_ADMIN' as const };

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls.length = 0;
  uploads.length = 0;
  insertError = null;
  idSeq = 0;
  rpcResult = { data: { ok: true, migrated_subscriptions: 2 }, error: null };
  role = 'SUPER_ADMIN';
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return { sessionId: 's', userId: ADMIN, role, phone: '+919876543210', fullName: 'A' };
  });
  for (const k of Object.keys(store)) delete store[k];
  store.parent_products = [
    { id: P1, slug: 'a', name: 'A', batch_number: 'B-9', compliance_notes: 'secret', is_archived: false, sort_order: 1, created_at: '2026-01-01' },
    { id: 'p2', slug: 'b', name: 'B', batch_number: 'B-1', compliance_notes: null, is_archived: true, sort_order: 2, created_at: '2026-01-02' },
  ];
  store.product_variants = [
    { id: V1, parent_product_id: P1, label: '6', mrp_paise: 1000, one_time_price_paise: 900, subscription_price_paise: 800, one_time_in_stock: true, subscription_in_stock: true, created_at: '2026-01-01' },
  ];
  store.subscriptions = [];
});

describe('GET /api/admin/catalog/parents', () => {
  it('returns admin fields, archived rows and paginated subscriber counts', async () => {
    store.subscriptions = Array.from({ length: 1203 }, (_, i) => ({
      id: `s-${String(i).padStart(5, '0')}`,
      variant_id: V1,
      status: i % 3 === 0 ? 'PAUSED' : 'ACTIVE',
    }));
    const res = await parentsGET(req('GET', '/api/admin/catalog/parents'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.parents).toHaveLength(2);
    expect(body.parents[0].batch_number).toBe('B-9');
    expect(body.parents[0].compliance_notes).toBe('secret');
    expect(body.parents[1].is_archived).toBe(true);
    expect(body.parents[0].variants[0].paused_subscriber_count).toBe(401);
    expect(body.parents[0].variants[0].active_subscriber_count).toBe(802);
  });

  it.each([['OPERATIONS_STAFF', 200], ['SUPER_ADMIN', 200], ['CUSTOMER', 403], ['DELIVERY_PARTNER', 403], ['NONE', 401]])(
    'role %s -> %i',
    async (r, status) => {
      role = r;
      expect((await parentsGET(req('GET', '/api/admin/catalog/parents'))).status).toBe(status);
    },
  );
});

describe('parents POST / PATCH', () => {
  it('creates (201) with audit + revalidate', async () => {
    const res = await parentsPOST(req('POST', '/api/admin/catalog/parents', parentBody));
    expect(res.status).toBe(201);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_PARENT_CREATED', target_type: 'parent_product' }));
    expect(revalidatePath).toHaveBeenCalledWith('/api/catalog');
  });

  it('maps duplicate slug to 409', async () => {
    insertError = { code: '23505', message: 'duplicate key value violates unique constraint "x"' };
    const res = await parentsPOST(req('POST', '/api/admin/catalog/parents', parentBody));
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.error.code).toBe('DUPLICATE_SLUG');
    expect(JSON.stringify(body)).not.toContain('constraint');
  });

  it('rejects staff, CSRF, oversize and unknown keys', async () => {
    role = 'OPERATIONS_STAFF';
    expect((await parentsPOST(req('POST', '/api/admin/catalog/parents', parentBody))).status).toBe(403);
    role = 'SUPER_ADMIN';
    const csrf = await parentsPOST(req('POST', '/api/admin/catalog/parents', parentBody, { origin: 'https://evil.test' }));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    expect((await parentsPOST(req('POST', '/api/admin/catalog/parents', { ...parentBody, description: 'x'.repeat(20000) }))).status).toBe(413);
    expect((await parentsPOST(req('POST', '/api/admin/catalog/parents', { ...parentBody, extra: 1 }))).status).toBe(400);
  });

  it('updates (200) with audit + revalidate; 404 missing; 400 bad uuid', async () => {
    const ok = await parentPATCH(req('PATCH', `/api/admin/catalog/parents/${P1}`, { name: 'New' }), ctx(P1));
    expect(ok.status).toBe(200);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_PARENT_UPDATED', target_id: P1 }));
    expect(revalidatePath).toHaveBeenCalled();
    const missing = '99999999-9999-4999-8999-999999999999';
    expect((await parentPATCH(req('PATCH', `/x`, { name: 'N' }), ctx(missing))).status).toBe(404);
    expect((await parentPATCH(req('PATCH', `/x`, { name: 'N' }), ctx('not-a-uuid'))).status).toBe(400);
    role = 'OPERATIONS_STAFF';
    expect((await parentPATCH(req('PATCH', `/x`, { name: 'N' }), ctx(P1))).status).toBe(403);
  });

  it.each(['ACTIVE', 'PAUSED'])('PATCH is_archived=true with %s subscribers -> 409 and no update', async (status) => {
    store.subscriptions = [
      { id: 's1', parent_product_id: P1, variant_id: V1, status },
      { id: 's2', parent_product_id: P1, variant_id: V1, status: 'CANCELLED' },
    ];
    const res = await parentPATCH(req('PATCH', `/api/admin/catalog/parents/${P1}`, { is_archived: true }), ctx(P1));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ACTIVE_SUBSCRIBERS_EXIST');
    expect(store.parent_products![0]!.is_archived).toBe(false);
    expect(store.parent_products![0]).not.toHaveProperty('updated_at');
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('PATCH is_archived=true with only CANCELLED subscriptions -> 200', async () => {
    store.subscriptions = [
      { id: 's1', parent_product_id: P1, variant_id: V1, status: 'CANCELLED' },
      { id: 's2', parent_product_id: 'p2', variant_id: 'v-other', status: 'ACTIVE' },
    ];
    const res = await parentPATCH(req('PATCH', `/api/admin/catalog/parents/${P1}`, { is_archived: true }), ctx(P1));
    expect(res.status).toBe(200);
    expect(store.parent_products![0]!.is_archived).toBe(true);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_PARENT_UPDATED', target_id: P1 }));
  });

  it('PATCH non-archive edits are not blocked by active subscribers', async () => {
    store.subscriptions = [{ id: 's1', parent_product_id: P1, variant_id: V1, status: 'ACTIVE' }];
    const renamed = await parentPATCH(req('PATCH', `/api/admin/catalog/parents/${P1}`, { name: 'Renamed' }), ctx(P1));
    expect(renamed.status).toBe(200);
    expect(store.parent_products![0]!.name).toBe('Renamed');
    const unarchive = await parentPATCH(req('PATCH', `/api/admin/catalog/parents/${P1}`, { is_archived: false }), ctx(P1));
    expect(unarchive.status).toBe(200);
  });

  it('PATCH duplicate slug -> 409', async () => {
    insertError = { code: '23505', message: 'dup' };
    const res = await parentPATCH(req('PATCH', `/x`, { slug: 'b-b' }), ctx(P1));
    expect(res.status).toBe(409);
  });
});

describe('POST /api/admin/catalog/variants', () => {
  const body = { parent_product_id: P1, label: '12', net_quantity: '12 eggs', mrp_paise: 2000, one_time_price_paise: 1800, subscription_price_paise: 1700, hsn_code: '0407', gst_rate_bps: 0 };

  it('creates (201) with audit + revalidate', async () => {
    const res = await variantsPOST(req('POST', '/api/admin/catalog/variants', body));
    expect(res.status).toBe(201);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_VARIANT_CREATED' }));
    expect(revalidatePath).toHaveBeenCalled();
  });

  it('404 missing parent, 400 price > MRP, 403 staff, 403 CSRF', async () => {
    expect((await variantsPOST(req('POST', '/x', { ...body, parent_product_id: '99999999-9999-4999-8999-999999999999' }))).status).toBe(404);
    expect((await variantsPOST(req('POST', '/x', { ...body, one_time_price_paise: 2500 }))).status).toBe(400);
    expect((await variantsPOST(req('POST', '/x', body, { origin: 'https://evil.test' }))).status).toBe(403);
    role = 'OPERATIONS_STAFF';
    expect((await variantsPOST(req('POST', '/x', body))).status).toBe(403);
  });
});

describe('updateProductVariant', () => {
  it('guards merged MRP', async () => {
    await expect(updateProductVariant(actor, V1, { mrp_paise: 500 })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('returns affected count + shortcut only on subscription price change', async () => {
    store.subscriptions = [
      { id: 's1', variant_id: V1, status: 'ACTIVE' },
      { id: 's2', variant_id: V1, status: 'ACTIVE' },
      { id: 's3', variant_id: V1, status: 'PAUSED' },
    ];
    const changed = await updateProductVariant(actor, V1, { subscription_price_paise: 700 });
    expect(changed.affected_active_subscriber_count).toBe(2);
    expect(changed.campaign_shortcut_url).toBe(`/admin/campaigns?variant_id=${V1}`);
    const other = await updateProductVariant(actor, V1, { one_time_price_paise: 850 });
    expect(other.affected_active_subscriber_count).toBeNull();
    expect(other.campaign_shortcut_url).toBeNull();
  });

  it('logs staff stock toggles under the stock action', async () => {
    await updateProductVariant({ userId: ADMIN, role: 'OPERATIONS_STAFF' }, V1, { one_time_in_stock: false });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_VARIANT_STOCK_TOGGLED' }));
  });
});

describe('archiveProductVariant', () => {
  it('forwards RPC args and omits undefined keys', async () => {
    const out = await archiveProductVariant(actor, V1, { migrate_to_variant_id: V2 }, '1.2.3.4');
    expect(rpcCalls[0]).toEqual({
      fn: 'rpc_archive_variant_with_migration',
      args: { p_actor_user_id: ADMIN, p_variant_id: V1, p_migrate_to_variant_id: V2, p_ip_address: '1.2.3.4' },
    });
    expect(out).toMatchObject({ ok: true, variant_id: V1, migrated_count: 2 });
    await archiveProductVariant(actor, V1, {});
    expect(rpcCalls[1]!.args).toEqual({ p_actor_user_id: ADMIN, p_variant_id: V1 });
  });

  it.each([['NOT_FOUND', 404], ['MIGRATION_REQUIRED', 409], ['VALIDATION_ERROR', 400], ['FORBIDDEN', 403]])(
    'maps %s safely',
    async (token, status) => {
      rpcResult = { data: null, error: { message: `${token}: select * from secret_table` } };
      const err = await archiveProductVariant(actor, V1, {}).catch((e) => e);
      expect(err).toMatchObject({ status, code: token });
      expect(err.message).not.toContain('secret_table');
    },
  );
});

describe('uploadProductImage', () => {
  const webp = (n: number) => {
    const b = new Uint8Array(n);
    b.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    return b;
  };

  it('uploads valid WebP with forced content type and upsert false', async () => {
    const out = await uploadProductImage(actor, webp(2048));
    expect(out.content_type).toBe('image/webp');
    expect(out.storage_path).toMatch(/^products\/[0-9a-f-]{36}\.webp$/);
    expect(uploads[0]!.opts).toMatchObject({ contentType: 'image/webp', upsert: false });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_IMAGE_UPLOADED' }));
  });

  it('rejects oversize, empty, JPEG and SVG bytes', async () => {
    await expect(uploadProductImage(actor, webp(150 * 1024 + 1))).rejects.toMatchObject({ status: 413 });
    await expect(uploadProductImage(actor, new Uint8Array(0))).rejects.toMatchObject({ status: 400 });
    await expect(uploadProductImage(actor, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]))).rejects.toMatchObject({ status: 400 });
    await expect(uploadProductImage(actor, new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).rejects.toMatchObject({ status: 400 });
    expect(uploads).toHaveLength(0);
  });
});

const MISSING = '99999999-9999-4999-8999-999999999999';

describe('PATCH /api/admin/catalog/variants/[id]', () => {
  const url = `/api/admin/catalog/variants/${V1}`;

  it('SUPER_ADMIN price edit returns affected count + shortcut, audits and revalidates', async () => {
    store.subscriptions = [{ id: 's1', variant_id: V1, status: 'ACTIVE' }];
    const res = await variantPATCH(req('PATCH', url, { subscription_price_paise: 700 }), ctx(V1));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.affected_active_subscriber_count).toBe(1);
    expect(body.campaign_shortcut_url).toBe(`/admin/campaigns?variant_id=${V1}`);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_VARIANT_UPDATED', target_id: V1 }));
    expect(revalidatePath).toHaveBeenCalled();
  });

  it('rejects merged MRP violation with 400', async () => {
    expect((await variantPATCH(req('PATCH', url, { mrp_paise: 500 }), ctx(V1))).status).toBe(400);
  });

  it('OPERATIONS_STAFF stock-only toggle succeeds and is audited as stock toggle', async () => {
    role = 'OPERATIONS_STAFF';
    const res = await variantPATCH(req('PATCH', url, { one_time_in_stock: false }), ctx(V1));
    expect(res.status).toBe(200);
    expect(store.product_variants![0]!.one_time_in_stock).toBe(false);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_VARIANT_STOCK_TOGGLED' }));
  });

  it.each([
    { one_time_price_paise: 100 },
    { mrp_paise: 5000 },
    { one_time_stock_count: 5 },
    { allow_one_time: false },
    { one_time_in_stock: false, mrp_paise: 5000 },
  ])('OPERATIONS_STAFF cannot edit %j (403, no write)', async (patch) => {
    role = 'OPERATIONS_STAFF';
    const res = await variantPATCH(req('PATCH', url, patch), ctx(V1));
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('FORBIDDEN');
    expect(store.product_variants![0]!.mrp_paise).toBe(1000);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it.each([['CUSTOMER', 403], ['DELIVERY_PARTNER', 403], ['NONE', 401]])('role %s -> %i', async (r, status) => {
    role = r;
    expect((await variantPATCH(req('PATCH', url, { one_time_in_stock: true }), ctx(V1))).status).toBe(status);
  });

  it('rejects CSRF, unknown key, oversize, bad uuid and missing variant', async () => {
    const csrf = await variantPATCH(req('PATCH', url, { one_time_in_stock: true }, { origin: 'https://evil.test' }), ctx(V1));
    expect(csrf.status).toBe(403);
    expect((await json(csrf)).error.code).toBe('ORIGIN_MISMATCH');
    expect((await variantPATCH(req('PATCH', url, { bogus: 1 }), ctx(V1))).status).toBe(400);
    expect((await variantPATCH(req('PATCH', url, { label: 'x'.repeat(9000) }), ctx(V1))).status).toBe(413);
    expect((await variantPATCH(req('PATCH', url, { label: 'x' }), ctx('not-a-uuid'))).status).toBe(400);
    expect((await variantPATCH(req('PATCH', url, { label: 'x' }), ctx(MISSING))).status).toBe(404);
  });
});

describe('POST /api/admin/catalog/variants/[id]/archive', () => {
  const url = `/api/admin/catalog/variants/${V1}/archive`;

  it('archives without migration, omitting p_migrate_to_variant_id', async () => {
    const res = await archivePOST(req('POST', url, {}), ctx(V1));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(rpcCalls[0]!.args).not.toHaveProperty('p_migrate_to_variant_id');
  });

  it('archives with migration, returning migrated_count, audit and revalidate', async () => {
    const res = await archivePOST(req('POST', url, { migrate_to_variant_id: V2 }), ctx(V1));
    expect(res.status).toBe(200);
    expect((await json(res)).migrated_count).toBe(2);
    expect(rpcCalls[0]!.args.p_migrate_to_variant_id).toBe(V2);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_VARIANT_ARCHIVED' }));
    expect(revalidatePath).toHaveBeenCalled();
  });

  it('maps blocked archive to 409 without leaking SQL', async () => {
    rpcResult = { data: null, error: { message: 'ACTIVE_SUBSCRIBERS_EXIST: select * from secret_table' } };
    const res = await archivePOST(req('POST', url, {}), ctx(V1));
    expect(res.status).toBe(409);
    expect(JSON.stringify(await json(res))).not.toContain('secret_table');
  });

  it.each([['OPERATIONS_STAFF', 403], ['CUSTOMER', 403], ['NONE', 401]])('role %s -> %i', async (r, status) => {
    role = r;
    expect((await archivePOST(req('POST', url, {}), ctx(V1))).status).toBe(status);
    expect(rpcCalls).toHaveLength(0);
  });

  it('rejects CSRF, unknown key and bad uuid', async () => {
    const csrf = await archivePOST(req('POST', url, {}, { origin: 'https://evil.test' }), ctx(V1));
    expect(csrf.status).toBe(403);
    expect((await archivePOST(req('POST', url, { extra: 1 }), ctx(V1))).status).toBe(400);
    expect((await archivePOST(req('POST', url, {}), ctx('not-a-uuid'))).status).toBe(400);
  });
});

describe('POST /api/admin/catalog/upload-image', () => {
  const url = '/api/admin/catalog/upload-image';
  const webp = (n: number) => {
    const b = new Uint8Array(n);
    b.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    return b;
  };
  const upload = async (fields: Array<[string, Blob | string, string?]>, headers: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [k, v, name] of fields) {
      if (typeof v === 'string') form.append(k, v);
      else form.append(k, v, name);
    }
    const serialized = new Response(form);
    const contentType = serialized.headers.get('content-type') ?? '';
    const bytes = new Uint8Array(await serialized.arrayBuffer());
    return new Request(`${ORIGIN}${url}`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': contentType, ...headers },
      body: bytes,
    });
  };
  const fileOf = (bytes: Uint8Array, type = 'image/png', name = 'evil.php') => [['file', new Blob([bytes as BlobPart], { type }), name]] as Array<[string, Blob, string]>;

  it('stores valid WebP at server-generated path despite spoofed filename/type', async () => {
    const res = await uploadPOST(await upload(fileOf(webp(4096))));
    expect(res.status).toBe(201);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await json(res);
    expect(body.storage_path).toMatch(/^products\/[0-9a-f-]{36}\.webp$/);
    expect(uploads[0]!.path).toBe(body.storage_path);
    expect(uploads[0]!.opts).toMatchObject({ contentType: 'image/webp', upsert: false });
    expect(writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'CATALOG_IMAGE_UPLOADED' }));
  });

  it('rejects >1 MB multipart with 413 and >150 KB WebP with 413', async () => {
    const big = await uploadPOST(await upload(fileOf(webp(1024 * 1024 + 1024))));
    expect(big.status).toBe(413);
    expect((await json(big)).error.code).toBe('PAYLOAD_TOO_LARGE');
    const mid = await uploadPOST(await upload(fileOf(webp(150 * 1024 + 1))));
    expect(mid.status).toBe(413);
    expect(uploads).toHaveLength(0);
  });

  it('rejects disguised SVG/JPEG bytes with 400', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect((await uploadPOST(await upload(fileOf(svg, 'image/webp', 'a.webp')))).status).toBe(400);
    expect((await uploadPOST(await upload(fileOf(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'image/webp', 'a.webp')))).status).toBe(400);
    expect(uploads).toHaveLength(0);
  });

  it('rejects extra field, missing file and non-multipart content type with 400', async () => {
    expect((await uploadPOST(await upload([...fileOf(webp(2048)), ['alt', 'x']]))).status).toBe(400);
    expect((await uploadPOST(await upload([['other', 'x']]))).status).toBe(400);
    expect((await uploadPOST(await upload([['file', 'just-a-string']]))).status).toBe(400);
    expect((await uploadPOST(req('POST', url, { a: 1 }))).status).toBe(400);
    expect(uploads).toHaveLength(0);
  });

  it.each([['OPERATIONS_STAFF', 403], ['CUSTOMER', 403], ['NONE', 401]])('role %s -> %i', async (r, status) => {
    role = r;
    expect((await uploadPOST(await upload(fileOf(webp(2048))))).status).toBe(status);
    expect(uploads).toHaveLength(0);
  });

  it('rejects CSRF', async () => {
    const res = await uploadPOST(await upload(fileOf(webp(2048)), { origin: 'https://evil.test' }));
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ORIGIN_MISMATCH');
  });
});
