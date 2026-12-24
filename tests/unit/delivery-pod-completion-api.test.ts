import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;
const store: Record<string, Row[]> = {};
let beforeUpdate: ((table: string) => void) | null = null;
const uploads: Array<{ path: string; bytes: Uint8Array; opts: Row }> = [];
const removals: string[][] = [];
const rpcCalls: Array<{ fn: string; args: Row }> = [];
let rpcResult: { data: unknown; error: { message: string } | null } = { data: null, error: null };
let updateCount = 0;

interface QState {
  table: string;
  filters: Array<(r: Row) => boolean>;
  patch?: Row;
}

function execute(state: QState) {
  const matched = (store[state.table] ?? []).filter((r) => state.filters.every((f) => f(r)));
  if (state.patch) for (const r of matched) Object.assign(r, state.patch);
  return matched.map((r) => ({ ...r }));
}

function builder(table: string) {
  const state: QState = { table, filters: [] };
  const q = {
    select: () => q,
    update: (patch: Row) => ((state.patch = patch), (updateCount += 1), q),
    eq: (col: string, v: unknown) => (state.filters.push((r) => r[col] === v), q),
    maybeSingle: () => {
      if (state.patch) beforeUpdate?.(table);
      return Promise.resolve({ data: execute(state)[0] ?? null, error: null });
    },
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({
  getAdminClient: () => ({
    from: builder,
    rpc: (fn: string, args: Row) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve(rpcResult);
    },
    storage: {
      from: () => ({
        upload: (path: string, bytes: Uint8Array, opts: Row) => {
          uploads.push({ path, bytes, opts });
          return Promise.resolve({ data: { path }, error: null });
        },
        remove: (paths: string[]) => {
          removals.push(paths);
          return Promise.resolve({ data: [], error: null });
        },
      }),
    },
  }),
}));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({ requireApiRole: (...a: unknown[]) => requireApiRole(...a) }));
vi.mock('@/server/http/redact', () => ({ logError: vi.fn(), logInfo: vi.fn(), logWarn: vi.fn() }));

import { POST as completePOST } from '@/app/api/delivery/orders/[id]/complete/route';
import { POST as failPOST } from '@/app/api/delivery/orders/[id]/fail/route';
import { POST as podPOST } from '@/app/api/delivery/orders/[id]/pod/route';
import { HttpError } from '@/server/http/errors';
import { formatIstDate } from '@/shared/utils/istTime';

const ORIGIN = 'https://eggscellent.test';
process.env.APP_ORIGIN = ORIGIN;
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OID = '33333333-3333-4333-8333-000000000001';
const TODAY = formatIstDate();
const KEY = 'idem-key-12345';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]);

let currentSession: Row = {};
const sessionFor = (role: string) => ({ sessionId: 's', userId: ME, role, phone: '+919876543210', fullName: 'A' });
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const ctx = (id = OID) => ({ params: Promise.resolve({ id }) });

function order(over: Row = {}): Row {
  return {
    id: OID, status: 'OUT_FOR_DELIVERY', assigned_partner_id: ME, delivery_date: TODAY,
    address_snapshot: { lat: 17.4, lng: 78.4 }, pod_storage_path: null, ...over,
  };
}

function podReq(
  fields: Record<string, string> = { pod_source: 'CAMERA' },
  file: { bytes: Uint8Array; type?: string; name?: string } | null = { bytes: JPEG },
  headers: Record<string, string> = {},
) {
  const fd = new FormData();
  if (file) fd.append('file', new Blob([file.bytes as BlobPart], { type: file.type ?? 'image/jpeg' }), file.name ?? 'pod.jpg');
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return new Request(`${ORIGIN}/api/delivery/orders/${OID}/pod`, {
    method: 'POST',
    headers: { origin: ORIGIN, ...headers },
    body: fd,
  });
}
const jsonReq = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/delivery/orders/${OID}/x`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  beforeUpdate = null;
  uploads.length = 0;
  removals.length = 0;
  rpcCalls.length = 0;
  updateCount = 0;
  rpcResult = { data: null, error: null };
  currentSession = sessionFor('DELIVERY_PARTNER');
  requireApiRole.mockImplementation(async (_r: Request, allowed: string[]) => {
    if (currentSession.role === 'NONE') throw new HttpError(401, 'UNAUTHENTICATED', 'no');
    if (!allowed.includes(currentSession.role)) throw new HttpError(403, 'FORBIDDEN', 'nope');
    return currentSession;
  });
  for (const k of Object.keys(store)) delete store[k];
  store.orders = [order()];
});

describe('POST /api/delivery/orders/[id]/pod', () => {
  it.each([
    ['JPEG', JPEG, 'image/jpeg'],
    ['PNG', PNG, 'image/png'],
    ['WebP', WEBP, 'image/webp'],
  ])('accepts %s and forces magic-byte contentType even when file.type is spoofed', async (_n, bytes, ct) => {
    const res = await podPOST(podReq({ pod_source: 'CAMERA', gps_lat: '17.4', gps_lng: '78.4' }, { bytes, type: 'image/jpeg' }), ctx());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.path).toMatch(new RegExp(`^${TODAY}/${OID}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`));
    expect(uploads[0]!.opts).toMatchObject({ contentType: ct, upsert: false });
    expect(removals).toHaveLength(0);
    expect(store.orders![0]).toMatchObject({ pod_storage_path: uploads[0]!.path, pod_source: 'CAMERA', pod_gps_distance_m: 0 });
  });

  it.each([
    ['svg', SVG],
    ['exe', EXE],
    ['html', new TextEncoder().encode('<html><body>hi</body></html>')],
  ])('rejects disguised %s with 400 INVALID_MEDIA_TYPE and no side effects', async (_n, bytes) => {
    const res = await podPOST(podReq({ pod_source: 'CAMERA' }, { bytes, type: 'image/jpeg', name: 'a.jpg' }), ctx());
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('INVALID_MEDIA_TYPE');
    expect(uploads).toHaveLength(0);
    expect(updateCount).toBe(0);
  });

  it('returns 413 for a chunked body over 1 MB without Content-Length', async () => {
    const chunk = new Uint8Array(256 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent >= 6) return c.close();
        sent += 1;
        c.enqueue(chunk);
      },
    });
    const req = new Request(`${ORIGIN}/api/delivery/orders/${OID}/pod`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'multipart/form-data; boundary=x' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const res = await podPOST(req, ctx());
    expect(res.status).toBe(413);
    expect((await json(res)).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(uploads).toHaveLength(0);
  });

  it('rejects non-multipart content type with 415', async () => {
    const res = await podPOST(jsonReq({ pod_source: 'CAMERA' }), ctx());
    expect(res.status).toBe(415);
    expect((await json(res)).error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('rejects unknown form keys and malformed multipart with 400', async () => {
    let res = await podPOST(podReq({ pod_source: 'CAMERA', pod_storage_path: 'evil/path' }), ctx());
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    const bad = new Request(`${ORIGIN}/api/delivery/orders/${OID}/pod`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'multipart/form-data; boundary=zzz' },
      body: 'not multipart at all',
    });
    res = await podPOST(bad, ctx());
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    expect(uploads).toHaveLength(0);
  });

  it('rejects duplicate keys, missing file and invalid pod_source', async () => {
    const fd = new FormData();
    fd.append('file', new Blob([JPEG as BlobPart]), 'a.jpg');
    fd.append('pod_source', 'CAMERA');
    fd.append('pod_source', 'GALLERY');
    let res = await podPOST(new Request(`${ORIGIN}/p`, { method: 'POST', headers: { origin: ORIGIN }, body: fd }), ctx());
    expect(res.status).toBe(400);
    res = await podPOST(podReq({ pod_source: 'CAMERA' }, null), ctx());
    expect(res.status).toBe(400);
    res = await podPOST(podReq({ pod_source: 'DRONE' }), ctx());
    expect(res.status).toBe(400);
    expect(uploads).toHaveLength(0);
  });

  it('stores null distance for Null Island or missing GPS; flags >250 m', async () => {
    let res = await podPOST(podReq({ pod_source: 'CAMERA', gps_lat: '0', gps_lng: '0' }), ctx());
    let body = await json(res);
    expect(body).toMatchObject({ pod_gps_distance_m: null, gps_review_flagged: false });
    res = await podPOST(podReq({ pod_source: 'GALLERY' }), ctx());
    body = await json(res);
    expect(body).toMatchObject({ pod_gps_distance_m: null, gps_review_flagged: false });
    res = await podPOST(podReq({ pod_source: 'CAMERA', gps_lat: '17.41', gps_lng: '78.4' }), ctx());
    body = await json(res);
    expect(body.gps_review_flagged).toBe(true);
    expect(body.pod_gps_distance_m).toBeGreaterThan(250);
  });

  it('maps reassignment (initial and mid-upload), delivered and not-dispatched states', async () => {
    store.orders = [order({ assigned_partner_id: OTHER })];
    let res = await podPOST(podReq(), ctx());
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ASSIGNMENT_REVOKED');

    store.orders = [order()];
    beforeUpdate = () => {
      store.orders![0]!.assigned_partner_id = OTHER;
    };
    res = await podPOST(podReq(), ctx());
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ASSIGNMENT_REVOKED');
    beforeUpdate = null;
    expect(removals).toEqual([[uploads[uploads.length - 1]!.path]]);

    store.orders = [order({ status: 'DELIVERED' })];
    res = await podPOST(podReq(), ctx());
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ALREADY_DELIVERED');

    store.orders = [order({ status: 'ASSIGNED' })];
    res = await podPOST(podReq(), ctx());
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('INVALID_ORDER_STATE');
  });
});

describe('POD upload evidence integrity', () => {
  it('CAS failure removes only the new orphan and leaves existing evidence untouched', async () => {
    const OLD = `${TODAY}/${OID}-11111111-1111-4111-8111-111111111111`;
    store.orders = [order({ pod_storage_path: OLD })];
    beforeUpdate = () => {
      store.orders![0]!.assigned_partner_id = OTHER;
    };
    const res = await podPOST(podReq(), ctx());
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ASSIGNMENT_REVOKED');
    expect(removals).toEqual([[uploads[0]!.path]]);
    expect(removals[0]).not.toContain(OLD);
    expect(store.orders![0]!.pod_storage_path).toBe(OLD);
  });

  it('replacing an existing POD removes the superseded object after CAS success', async () => {
    const OLD = `${TODAY}/${OID}-11111111-1111-4111-8111-111111111111`;
    store.orders = [order({ pod_storage_path: OLD })];
    const res = await podPOST(podReq(), ctx());
    expect(res.status).toBe(200);
    expect(uploads[0]!.opts.upsert).toBe(false);
    expect(removals).toEqual([[OLD]]);
    expect(store.orders![0]!.pod_storage_path).toBe(uploads[0]!.path);
  });
});

describe('POST /api/delivery/orders/[id]/complete', () => {
  const result = {
    order_id: OID, order_number: 'EG-26KABCD', status: 'DELIVERED', payment_status: 'PAID',
    invoice_number: 'EG/2026-27/00001', store_legal_profile_id: 'p', delivered_at: '2026-12-24T05:00:00Z',
    idempotent_replay: false,
  };

  it('calls the RPC with exactly (partner, order) and returns the invoice', async () => {
    rpcResult = { data: result, error: null };
    const res = await completePOST(jsonReq({ idempotency_key: KEY }), ctx());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(rpcCalls).toEqual([{ fn: 'rpc_complete_order_delivery', args: { p_partner_id: ME, p_order_id: OID } }]);
    expect(await json(res)).toMatchObject({ invoice_number: result.invoice_number, delivered_at: result.delivered_at });
  });

  it('returns idempotent replay as 200', async () => {
    rpcResult = { data: { ...result, idempotent_replay: true }, error: null };
    const res = await completePOST(jsonReq({ idempotency_key: KEY }), ctx());
    expect(res.status).toBe(200);
    expect((await json(res)).idempotent_replay).toBe(true);
  });

  it('maps missing POD VALIDATION_ERROR to 409 POD_REQUIRED without leaking SQL text', async () => {
    rpcResult = { data: null, error: { message: 'VALIDATION_ERROR: Photo POD must be uploaded before completing delivery' } };
    const res = await completePOST(jsonReq({ idempotency_key: KEY }), ctx());
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.error.code).toBe('POD_REQUIRED');
    expect(JSON.stringify(body)).not.toContain('Photo POD');
  });

  it('maps other VALIDATION_ERROR to a safe 400 without leaking SQL text', async () => {
    rpcResult = { data: null, error: { message: 'VALIDATION_ERROR: No store_legal_profiles record configured' } };
    const res = await completePOST(jsonReq({ idempotency_key: KEY }), ctx());
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(body)).not.toContain('store_legal_profiles');
  });

  it('maps ASSIGNMENT_REVOKED to 403 and rejects extra pod_storage_path', async () => {
    rpcResult = { data: null, error: { message: 'ASSIGNMENT_REVOKED: order not assigned' } };
    let res = await completePOST(jsonReq({ idempotency_key: KEY }), ctx());
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ASSIGNMENT_REVOKED');
    rpcCalls.length = 0;
    res = await completePOST(jsonReq({ idempotency_key: KEY, pod_storage_path: 'x/y' }), ctx());
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    expect(rpcCalls).toHaveLength(0);
  });
});

describe('POST /api/delivery/orders/[id]/fail', () => {
  const failed = { order_id: OID, order_number: 'EG-26KABCD', status: 'FAILED_UNDELIVERED', payment_status: 'REFUNDED', failure_fault: 'COMPANY', refund_paise: 10000 };

  it('COMPANY fault passes fault and client IP', async () => {
    rpcResult = { data: failed, error: null };
    const res = await failPOST(jsonReq({ fault: 'COMPANY', idempotency_key: KEY }, { 'cf-connecting-ip': '203.0.113.9' }), ctx());
    expect(res.status).toBe(200);
    expect(rpcCalls[0]).toEqual({
      fn: 'rpc_fail_order_delivery',
      args: { p_partner_id: ME, p_order_id: OID, p_failure_fault: 'COMPANY', p_ip_address: '203.0.113.9' },
    });
    expect(await json(res)).toMatchObject({ status: 'FAILED_UNDELIVERED', refund_paise: 10000 });
  });

  it('falls back to first x-forwarded-for hop', async () => {
    rpcResult = { data: failed, error: null };
    await failPOST(jsonReq({ fault: 'COMPANY', idempotency_key: KEY }, { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }), ctx());
    expect(rpcCalls[0]!.args.p_ip_address).toBe('198.51.100.7');
  });

  it('CUSTOMER fault passes reason; prepaid -> DISPUTED_HOLD, COD -> FAILED_UNDELIVERED', async () => {
    for (const status of ['DISPUTED_HOLD', 'FAILED_UNDELIVERED']) {
      rpcCalls.length = 0;
      rpcResult = { data: { ...failed, status, failure_fault: 'CUSTOMER', refund_paise: 0 }, error: null };
      const res = await failPOST(jsonReq({ fault: 'CUSTOMER', reason: 'Customer not reachable', idempotency_key: KEY }), ctx());
      expect(res.status).toBe(200);
      expect((await json(res)).status).toBe(status);
      expect(rpcCalls[0]!.args).toMatchObject({ p_failure_fault: 'CUSTOMER', p_failure_reason: 'Customer not reachable' });
    }
  });

  it('rejects CUSTOMER fault with missing or short reason', async () => {
    for (const body of [{ fault: 'CUSTOMER', idempotency_key: KEY }, { fault: 'CUSTOMER', reason: 'ab', idempotency_key: KEY }]) {
      const res = await failPOST(jsonReq(body), ctx());
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
    }
    expect(rpcCalls).toHaveLength(0);
  });

  it('maps repeat /fail VALIDATION_ERROR (not OUT_FOR_DELIVERY) to 409 INVALID_ORDER_STATE without SQL leak', async () => {
    rpcResult = { data: null, error: { message: 'VALIDATION_ERROR: Order must be OUT_FOR_DELIVERY before completing delivery' } };
    const res = await failPOST(jsonReq({ fault: 'COMPANY', idempotency_key: KEY }), ctx());
    expect(res.status).toBe(409);
    const body = await json(res);
    expect(body.error.code).toBe('INVALID_ORDER_STATE');
    expect(JSON.stringify(body)).not.toContain('must be OUT_FOR_DELIVERY');
  });

  it('maps ASSIGNMENT_REVOKED and ALREADY_DELIVERED', async () => {
    rpcResult = { data: null, error: { message: 'ASSIGNMENT_REVOKED: x' } };
    let res = await failPOST(jsonReq({ fault: 'COMPANY', idempotency_key: KEY }), ctx());
    expect(res.status).toBe(403);
    rpcResult = { data: null, error: { message: 'ALREADY_DELIVERED: x' } };
    res = await failPOST(jsonReq({ fault: 'COMPANY', idempotency_key: KEY }), ctx());
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ALREADY_DELIVERED');
  });
});

describe('auth, CSRF and param matrix', () => {
  const routes = [
    ['pod', (h: Record<string, string>, id?: string) => podPOST(podReq({ pod_source: 'CAMERA' }, { bytes: JPEG }, h), ctx(id))],
    ['complete', (h: Record<string, string>, id?: string) => completePOST(jsonReq({ idempotency_key: KEY }, h), ctx(id))],
    ['fail', (h: Record<string, string>, id?: string) => failPOST(jsonReq({ fault: 'COMPANY', idempotency_key: KEY }, h), ctx(id))],
  ] as const;

  describe.each(routes)('%s', (_name, call) => {
    it('rejects forged origin with 403 ORIGIN_MISMATCH', async () => {
      const res = await call({ origin: 'https://evil.test' });
      expect(res.status).toBe(403);
      expect((await json(res)).error.code).toBe('ORIGIN_MISMATCH');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    });

    it('rejects unauthenticated with 401 and wrong roles with 403', async () => {
      currentSession = sessionFor('NONE');
      expect((await call({})).status).toBe(401);
      for (const role of ['CUSTOMER', 'OPERATIONS_STAFF', 'SUPER_ADMIN']) {
        currentSession = sessionFor(role);
        const res = await call({});
        expect(res.status).toBe(403);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
      }
      expect(uploads).toHaveLength(0);
      expect(rpcCalls).toHaveLength(0);
    });

    it('rejects an invalid UUID with 400 VALIDATION_ERROR', async () => {
      const res = await call({}, 'not-a-uuid');
      expect(res.status).toBe(400);
      expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    });
  });

  it('rejects a missing Origin header', async () => {
    const req = new Request(`${ORIGIN}/x`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idempotency_key: KEY }),
    });
    const res = await completePOST(req, ctx());
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ORIGIN_MISMATCH');
  });
});
