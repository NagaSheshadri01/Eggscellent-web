import { beforeEach, describe, expect, it, vi } from 'vitest';

const listPublicCatalog = vi.fn();
vi.mock('@/server/domain/catalog.service', async (orig) => ({
  ...(await orig<typeof import('@/server/domain/catalog.service')>()),
  listPublicCatalog: (...a: unknown[]) => listPublicCatalog(...a),
}));

const getOptionalApiSession = vi.fn();
const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({
  getOptionalApiSession: (...a: unknown[]) => getOptionalApiSession(...a),
  requireApiRole: (...a: unknown[]) => requireApiRole(...a),
}));

const auditInsert = vi.fn();
const userUpdate = vi.fn();
const safeUser = { id: 'u1', full_name: 'A', marketing_whatsapp_opt_in: true };
let currentOptIn = false;
vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: (table: string) => {
      if (table === 'security_audit_logs') return { insert: (row: unknown) => (auditInsert(row), Promise.resolve({ error: null })) };
      return {
        select: () => ({
          eq: () => ({ single: () => Promise.resolve({ data: { marketing_whatsapp_opt_in: currentOptIn }, error: null }) }),
        }),
        update: (row: unknown) => {
          userUpdate(row);
          return { eq: () => ({ select: () => ({ single: () => Promise.resolve({ data: safeUser, error: null }) }) }) };
        },
      };
    },
  }),
}));

import { toPublicCatalogProduct } from '@/server/domain/catalog.service';
import { GET as catalogGET } from '@/app/api/catalog/route';
import { GET as meGET, PATCH as mePATCH } from '@/app/api/me/route';
import { HttpError } from '@/server/http/errors';

const ORIGIN = 'https://eggscellent.test';
const session = { sessionId: 's1', userId: 'u1', role: 'CUSTOMER', phone: '+919876543210', fullName: 'A' };

function patch(body: unknown, headers: Record<string, string> = { origin: ORIGIN }): Request {
  return new Request(`${ORIGIN}/api/me`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_ORIGIN = ORIGIN;
  currentOptIn = false;
  requireApiRole.mockResolvedValue(session);
});

describe('toPublicCatalogProduct', () => {
  const parent = {
    id: 'p1', slug: 'eggs', name: 'Eggs', category: 'EGGS', description: 'd', food_type_symbol: 'NON_VEG',
    shelf_life_text: '10d', storage_instructions: 's', packer_details: 'p', country_of_origin: 'India',
    image_url: '/a.webp', sort_order: 1, batch_number: 'B1', compliance_notes: 'secret',
  };
  const v = (id: string, price: number, archived = false) => ({
    id, parent_product_id: 'p1', label: id, net_quantity: '6', mrp_paise: 1000, one_time_price_paise: price,
    subscription_price_paise: price, hsn_code: '0407', gst_rate_bps: 0, one_time_stock_count: null,
    one_time_in_stock: true, subscription_in_stock: true, allow_one_time: true, allow_subscription: true,
    is_archived: archived, updated_at: 'x',
  });

  it('strips private fields, drops archived and sorts by price', () => {
    const out = toPublicCatalogProduct(parent, [v('b', 500), v('a', 300), v('c', 100, true)]);
    const json = JSON.stringify(out);
    expect(json).not.toContain('batch_number');
    expect(json).not.toContain('compliance_notes');
    expect(json).not.toContain('is_archived');
    expect(out.variants.map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('GET /api/catalog', () => {
  it('is edge-cacheable with no cookies and forwards category', async () => {
    listPublicCatalog.mockResolvedValue([]);
    const res = await catalogGET(new Request(`${ORIGIN}/api/catalog?category=%20EGGS%20`));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=60, stale-while-revalidate=300');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(listPublicCatalog).toHaveBeenCalledWith({ category: 'EGGS' });
  });

  it('rejects overlong category', async () => {
    const res = await catalogGET(new Request(`${ORIGIN}/api/catalog?category=${'x'.repeat(65)}`));
    expect(res.status).toBe(400);
  });
});

describe('GET /api/me', () => {
  it('unauthenticated returns flag, no-store', async () => {
    getOptionalApiSession.mockResolvedValue({ session: null, shouldClearCookie: false });
    const res = await meGET(new Request(`${ORIGIN}/api/me`));
    expect(await res.json()).toEqual({ authenticated: false });
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('clears cookie when session invalid', async () => {
    getOptionalApiSession.mockResolvedValue({ session: null, shouldClearCookie: true });
    const res = await meGET(new Request(`${ORIGIN}/api/me`));
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});

describe('PATCH /api/me', () => {
  it.each([[{}], [{ origin: 'https://evil.test' }]])('rejects bad origin %j', async (headers) => {
    const res = await mePATCH(patch({ full_name: 'B' }, headers));
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('ORIGIN_MISMATCH');
  });

  it('rejects non-CUSTOMER role', async () => {
    requireApiRole.mockRejectedValue(new HttpError(403, 'FORBIDDEN', 'no'));
    expect((await mePATCH(patch({ full_name: 'B' }))).status).toBe(403);
  });

  it('rejects oversized body', async () => {
    const res = await mePATCH(patch({ full_name: 'x'.repeat(3000) }));
    expect(res.status).toBe(413);
    expect((await res.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects mass assignment', async () => {
    const res = await mePATCH(patch({ role: 'SUPER_ADMIN' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('audits marketing opt-in change', async () => {
    const res = await mePATCH(patch({ marketing_whatsapp_opt_in: true }, { origin: ORIGIN, 'cf-connecting-ip': '1.2.3.4' }));
    expect(res.status).toBe(200);
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_user_id: 'u1',
        action: 'MARKETING_WHATSAPP_OPT_IN_CHANGED',
        target_type: 'user',
        target_id: 'u1',
        metadata_json: { previous: false, next: true },
        ip_address: '1.2.3.4',
      }),
    );
  });

  it('does not audit when opt-in unchanged', async () => {
    currentOptIn = true;
    await mePATCH(patch({ marketing_whatsapp_opt_in: true }));
    expect(auditInsert).not.toHaveBeenCalled();
  });
});
