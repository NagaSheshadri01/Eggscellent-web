import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const store: Record<string, Row[]> = {};

interface QueryState {
  table: string;
  op: 'select' | 'insert' | 'update';
  filters: Array<(row: Row) => boolean>;
  payload?: Row;
  head?: boolean;
  count?: boolean;
  orders: Array<{ col: string; asc: boolean }>;
  max?: number;
  returning: boolean;
}

function execute(state: QueryState, mode: 'many' | 'single' | 'maybe') {
  const rows = store[state.table] ?? (store[state.table] = []);
  let matched: Row[];
  if (state.op === 'insert') {
    const row = { id: crypto.randomUUID(), updated_at: new Date().toISOString(), is_deleted: false, ...state.payload };
    rows.push(row);
    matched = [row];
  } else {
    matched = rows.filter((r) => state.filters.every((f) => f(r)));
    if (state.op === 'update') matched.forEach((r) => Object.assign(r, state.payload));
  }
  const count = matched.length;
  for (const { col, asc } of [...state.orders].reverse()) {
    matched = [...matched].sort((a, b) => {
      const x = a[col] as string | boolean;
      const y = b[col] as string | boolean;
      return (x === y ? 0 : x > y ? 1 : -1) * (asc ? 1 : -1);
    });
  }
  if (state.max !== undefined) matched = matched.slice(0, state.max);
  matched = matched.map((r) => ({ ...r })); // DB responses are snapshots, not live rows
  const data = state.head ? null : matched;
  const base = { error: null, count: state.count ? count : null };
  if (mode === 'many') return { ...base, data };
  if (mode === 'single' && matched.length !== 1) return { ...base, data: null, error: { message: 'no row' } };
  return { ...base, data: matched[0] ?? null };
}

function builder(table: string) {
  const state: QueryState = { table, op: 'select', filters: [], orders: [], returning: false };
  const q = {
    select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
      if (state.op === 'select') {
        state.count = opts?.count === 'exact';
        state.head = opts?.head === true;
      }
      return q;
    },
    insert: (payload: Row) => ((state.op = 'insert'), (state.payload = payload), q),
    update: (payload: Row) => ((state.op = 'update'), (state.payload = payload), q),
    eq: (col: string, v: unknown) => (state.filters.push((r) => r[col] === v), q),
    neq: (col: string, v: unknown) => (state.filters.push((r) => r[col] !== v), q),
    in: (col: string, vs: unknown[]) => (state.filters.push((r) => vs.includes(r[col])), q),
    order: (col: string, o?: { ascending?: boolean }) => (state.orders.push({ col, asc: o?.ascending !== false }), q),
    limit: (n: number) => ((state.max = n), q),
    single: () => Promise.resolve(execute(state, 'single')),
    maybeSingle: () => Promise.resolve(execute(state, 'maybe')),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(execute(state, 'many')).then(resolve, reject),
  };
  return q;
}

vi.mock('@/server/supabase/adminClient', () => ({ getAdminClient: () => ({ from: builder }) }));

const requireApiRole = vi.fn();
vi.mock('@/server/auth/guards', () => ({
  requireApiRole: (...a: unknown[]) => requireApiRole(...a),
}));

const logError = vi.fn();
vi.mock('@/server/http/redact', () => ({ logError: (...a: unknown[]) => logError(...a) }));

import { GET, POST } from '@/app/api/addresses/route';
import { DELETE, PATCH } from '@/app/api/addresses/[id]/route';
import { HttpError } from '@/server/http/errors';
import AddressPinPicker, {
  OPENFREEMAP_STYLE_URL,
  TILE_FAILOVER_MS,
  createFallbackRasterStyle,
  createPinMap,
  locateWithGps,
  type MapLibreLike,
} from '@/components/map/AddressPinPicker';

const ORIGIN = 'https://eggscellent.test';
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ZONE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const session = { sessionId: 's1', userId: ME, role: 'CUSTOMER', phone: '+919876543210', fullName: 'A' };

const valid = {
  tag: 'Home',
  recipient_name: 'Asha',
  flat_floor: '4B',
  building_street: 'Lake View Residency',
  landmark: null,
  pincode: '500010',
  lat: 17.51,
  lng: 78.5,
};

function req(method: string, body?: unknown, headers: Record<string, string> = { origin: ORIGIN }): Request {
  return new Request(`${ORIGIN}/api/addresses`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = async (res: Response) => (await res.json()) as Record<string, any>;

function addr(over: Row): Row {
  return {
    user_id: ME, tag: 'Home', is_deleted: false, is_default: false, is_serviceable: true,
    updated_at: '2026-01-01T00:00:00.000Z', ...over,
  };
}
const active = (userId = ME) => (store.addresses ?? []).filter((r) => r.user_id === userId && !r.is_deleted);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_ORIGIN = ORIGIN;
  requireApiRole.mockResolvedValue(session);
  for (const k of Object.keys(store)) delete store[k];
  store.addresses = [];
  store.users = [{ id: ME, subscription_address_id: null }];
  store.subscriptions = [];
  store.subscription_ledger_overrides = [];
  store.service_zones = [
    {
      id: ZONE, name: 'Alwal-Kompally', hub_lat: 17.5042, hub_lng: 78.4983, is_active: true,
      polygon_geojson: {
        type: 'Polygon',
        coordinates: [[[78.45, 17.46], [78.55, 17.46], [78.55, 17.55], [78.45, 17.55], [78.45, 17.46]]],
      },
    },
  ];
});

describe('GET /api/addresses', () => {
  it('returns sorted active addresses with subscription id and no-store', async () => {
    store.addresses = [
      addr({ id: 'a1', updated_at: '2026-01-01T00:00:00.000Z' }),
      addr({ id: 'a2', updated_at: '2026-02-01T00:00:00.000Z' }),
      addr({ id: 'a3', is_default: true, updated_at: '2025-01-01T00:00:00.000Z' }),
      addr({ id: 'gone', is_deleted: true }),
      addr({ id: 'theirs', user_id: OTHER }),
    ];
    store.users = [{ id: ME, subscription_address_id: 'a1' }];
    const res = await GET(req('GET'));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.addresses.map((a: Row) => a.id)).toEqual(['a3', 'a2', 'a1']);
    expect(body.subscription_address_id).toBe('a1');
    expect(body.max_addresses).toBe(5);
  });

  it('maps 401 and 403 from the role guard', async () => {
    requireApiRole.mockRejectedValueOnce(new HttpError(401, 'UNAUTHENTICATED', 'x'));
    expect((await GET(req('GET'))).status).toBe(401);
    requireApiRole.mockRejectedValueOnce(new HttpError(403, 'FORBIDDEN', 'x'));
    expect((await GET(req('GET'))).status).toBe(403);
    expect(requireApiRole).toHaveBeenLastCalledWith(expect.anything(), ['CUSTOMER']);
  });
});

describe('POST /api/addresses', () => {
  it('auto-defaults the first address and persists zone and distance', async () => {
    const res = await POST(req('POST', valid));
    const body = await json(res);
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(body.address).toMatchObject({
      user_id: ME, is_default: true, is_serviceable: true, service_zone_id: ZONE,
    });
    expect(body.address.distance_km).toBeGreaterThan(0);
  });

  it('keeps a single default when adding a new default', async () => {
    store.addresses = [addr({ id: 'a1', is_default: true })];
    const res = await POST(req('POST', { ...valid, is_default: true }));
    expect(res.status).toBe(201);
    const defaults = active().filter((a) => a.is_default);
    expect(defaults).toHaveLength(1);
    expect(defaults[0]?.id).toBe((await json(res)).address.id);
  });

  it('does not steal the default when not requested', async () => {
    store.addresses = [addr({ id: 'a1', is_default: true })];
    await POST(req('POST', valid));
    expect(active().find((a) => a.id === 'a1')?.is_default).toBe(true);
  });

  it('rejects the 6th address', async () => {
    store.addresses = [1, 2, 3, 4, 5].map((n) => addr({ id: `a${n}` }));
    const res = await POST(req('POST', valid));
    expect(res.status).toBe(422);
    expect((await json(res)).error.code).toBe('ADDRESS_LIMIT_REACHED');
  });

  it('rejects out-of-zone coordinates', async () => {
    const res = await POST(req('POST', { ...valid, lat: 19.07, lng: 72.87 }));
    expect(res.status).toBe(422);
    expect((await json(res)).error.code).toBe('OUT_OF_SERVICE_AREA');
    expect(active()).toHaveLength(0);
  });

  it('rejects CSRF origin mismatch', async () => {
    const res = await POST(req('POST', valid, { origin: 'https://evil.test' }));
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('ORIGIN_MISMATCH');
  });

  it('rejects bodies over 4 KB', async () => {
    const res = await POST(req('POST', { ...valid, landmark: 'x'.repeat(5000) }));
    expect(res.status).toBe(413);
    expect((await json(res)).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects unknown keys', async () => {
    const res = await POST(req('POST', { ...valid, user_id: OTHER }));
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('PATCH /api/addresses/[id]', () => {
  const ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  it('updates text and re-validates coordinates', async () => {
    store.addresses = [addr({ id: ID, is_default: true, lat: 17.5, lng: 78.5 })];
    const res = await PATCH(req('PATCH', { flat_floor: '9C', lat: 17.52, lng: 78.51 }), ctx(ID));
    const body = await json(res);
    expect(res.status).toBe(200);
    expect(body.address).toMatchObject({ flat_floor: '9C', lat: 17.52, service_zone_id: ZONE, is_serviceable: true });
    const bad = await PATCH(req('PATCH', { lat: 19.07, lng: 72.87 }), ctx(ID));
    expect(bad.status).toBe(422);
    expect((await json(bad)).error.code).toBe('OUT_OF_SERVICE_AREA');
  });

  it('toggles the default cleanly', async () => {
    store.addresses = [addr({ id: 'old', is_default: true }), addr({ id: ID })];
    const res = await PATCH(req('PATCH', { is_default: true }), ctx(ID));
    expect(res.status).toBe(200);
    expect(active().filter((a) => a.is_default).map((a) => a.id)).toEqual([ID]);
  });

  it("returns 404 for another user's address", async () => {
    store.addresses = [addr({ id: ID, user_id: OTHER })];
    const res = await PATCH(req('PATCH', { tag: 'Mine' }), ctx(ID));
    expect(res.status).toBe(404);
    expect(store.addresses[0]?.tag).toBe('Home');
  });

  it('returns 400 for a malformed uuid', async () => {
    const res = await PATCH(req('PATCH', { tag: 'x' }), ctx('not-a-uuid'));
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('DELETE /api/addresses/[id]', () => {
  const ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  it('soft-deletes and promotes the most recent remaining address', async () => {
    store.addresses = [
      addr({ id: ID, is_default: true }),
      addr({ id: 'n1', updated_at: '2026-01-01T00:00:00.000Z' }),
      addr({ id: 'n2', updated_at: '2026-03-01T00:00:00.000Z' }),
    ];
    const res = await DELETE(req('DELETE'), ctx(ID));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, deleted_id: ID });
    expect(store.addresses.find((a) => a.id === ID)).toMatchObject({ is_deleted: true, is_default: false });
    expect(active().find((a) => a.is_default)?.id).toBe('n2');
  });

  it.each([
    ['active subscription', () => (store.subscriptions = [{ user_id: ME, status: 'ACTIVE' }])],
    ['paused subscription', () => (store.subscriptions = [{ user_id: ME, status: 'PAUSED' }])],
    [
      'unmaterialized add-on',
      () => (store.subscription_ledger_overrides = [{ user_id: ME, override_type: 'ONE_TIME_ADDON', is_materialized: false }]),
    ],
  ])('blocks deleting the subscription flat with %s', async (_label, seed) => {
    store.addresses = [addr({ id: ID })];
    store.users = [{ id: ME, subscription_address_id: ID }];
    seed();
    const res = await DELETE(req('DELETE'), ctx(ID));
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('ADDRESS_IN_USE_BY_SUBSCRIPTION');
    expect(active()).toHaveLength(1);
  });

  it('ignores cancelled subscriptions and materialized add-ons, clearing the flat', async () => {
    store.addresses = [addr({ id: ID })];
    store.users = [{ id: ME, subscription_address_id: ID }];
    store.subscriptions = [{ user_id: ME, status: 'CANCELLED' }];
    store.subscription_ledger_overrides = [{ user_id: ME, override_type: 'ONE_TIME_ADDON', is_materialized: true }];
    const res = await DELETE(req('DELETE'), ctx(ID));
    expect(res.status).toBe(200);
    expect(store.users[0]?.subscription_address_id).toBeNull();
    expect(active()).toHaveLength(0);
  });

  it("returns 404 for another user's address", async () => {
    store.addresses = [addr({ id: ID, user_id: OTHER })];
    const res = await DELETE(req('DELETE'), ctx(ID));
    expect(res.status).toBe(404);
    expect(store.addresses[0]?.is_deleted).toBe(false);
  });
});

describe('map failover config', () => {
  it('exposes the 4 s failover and OSM/CARTO hosts allowed by the CSP', () => {
    expect(TILE_FAILOVER_MS).toBe(4000);
    expect(OPENFREEMAP_STYLE_URL).toMatch(/^https:\/\/tiles\.openfreemap\.org\//);
    const style = createFallbackRasterStyle();
    const hosts = Object.values(style.sources).flatMap((s) => s.tiles.map((t) => new URL(t.replace('{z}/{x}/{y}', '0/0/0')).hostname));
    for (const host of hosts) expect(host).toMatch(/\.tile\.openstreetmap\.org$|\.basemaps\.cartocdn\.com$/);
    expect(style.layers.length).toBe(2);
  });
});

describe('AddressPinPicker', () => {
  afterEach(() => vi.useRealTimers());

  function fakeMaplibre() {
    const handlers: Record<string, (e?: unknown) => void> = {};
    const markerHandlers: Record<string, () => void> = {};
    const map = {
      on: vi.fn((t: string, cb: (e?: unknown) => void) => void (handlers[t] = cb)),
      setStyle: vi.fn(),
      jumpTo: vi.fn(),
      remove: vi.fn(),
    };
    let pos = { lat: 0, lng: 0 };
    const marker = {
      setLngLat: vi.fn((p: [number, number]) => ((pos = { lng: p[0], lat: p[1] }), marker)),
      addTo: vi.fn(() => marker),
      getLngLat: () => pos,
      on: vi.fn((t: string, cb: () => void) => ((markerHandlers[t] = cb), marker)),
    };
    const maplibre = { Map: vi.fn(function () { return map; }), Marker: vi.fn(function () { return marker; }) };
    return { maplibre: maplibre as unknown as MapLibreLike, map, marker, handlers, markerHandlers, raw: maplibre };
  }
  const container = {} as HTMLElement;

  it('renders the GPS button and map shell', () => {
    const html = renderToStaticMarkup(<AddressPinPicker value={null} onChange={() => undefined} />);
    expect(html).toContain('Use My Current GPS Location');
  });

  it('centers on Alwal/Kompally by default and reports click and drag', () => {
    const f = fakeMaplibre();
    const onChange = vi.fn();
    const ctl = createPinMap({ maplibre: f.maplibre, container, initial: null, onChange, onFallback: vi.fn(), onWebglError: vi.fn() });
    expect(f.raw.Map).toHaveBeenCalledWith(expect.objectContaining({ center: [78.4983, 17.5042], style: OPENFREEMAP_STYLE_URL }));
    f.handlers.click?.({ lngLat: { lat: 17.51, lng: 78.49 } });
    expect(onChange).toHaveBeenLastCalledWith({ lat: 17.51, lng: 78.49 });
    f.marker.setLngLat([78.5, 17.52]);
    f.markerHandlers.dragend?.();
    expect(onChange).toHaveBeenLastCalledWith({ lat: 17.52, lng: 78.5 });
    ctl?.destroy();
    expect(f.map.remove).toHaveBeenCalled();
  });

  it('switches to the raster fallback after 4000 ms without load', () => {
    vi.useFakeTimers();
    const f = fakeMaplibre();
    const onFallback = vi.fn();
    createPinMap({ maplibre: f.maplibre, container, initial: null, onChange: vi.fn(), onFallback, onWebglError: vi.fn() });
    vi.advanceTimersByTime(3999);
    expect(f.map.setStyle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(f.map.setStyle).toHaveBeenCalledTimes(1);
    expect(f.map.setStyle).toHaveBeenCalledWith(createFallbackRasterStyle());
    expect(onFallback).toHaveBeenCalledTimes(1);
  });

  it('does not fail over once loaded, and fails over immediately on a primary error', () => {
    vi.useFakeTimers();
    const loaded = fakeMaplibre();
    createPinMap({ maplibre: loaded.maplibre, container, initial: null, onChange: vi.fn(), onFallback: vi.fn(), onWebglError: vi.fn() });
    loaded.handlers.load?.();
    vi.advanceTimersByTime(10_000);
    expect(loaded.map.setStyle).not.toHaveBeenCalled();

    const errored = fakeMaplibre();
    createPinMap({ maplibre: errored.maplibre, container, initial: null, onChange: vi.fn(), onFallback: vi.fn(), onWebglError: vi.fn() });
    errored.handlers.error?.();
    errored.handlers.error?.();
    expect(errored.map.setStyle).toHaveBeenCalledTimes(1);
  });

  it('survives WebGL init failure and clears the timer on destroy', () => {
    vi.useFakeTimers();
    const onWebglError = vi.fn();
    const broken = { Map: vi.fn(function () { throw new Error('no webgl'); }), Marker: vi.fn() } as unknown as MapLibreLike;
    expect(createPinMap({ maplibre: broken, container, initial: null, onChange: vi.fn(), onFallback: vi.fn(), onWebglError })).toBeNull();
    expect(onWebglError).toHaveBeenCalled();

    const f = fakeMaplibre();
    createPinMap({ maplibre: f.maplibre, container, initial: null, onChange: vi.fn(), onFallback: vi.fn(), onWebglError: vi.fn() })?.destroy();
    vi.advanceTimersByTime(5000);
    expect(f.map.setStyle).not.toHaveBeenCalled();
  });

  it('locateWithGps resolves coordinates and reports denial inline', async () => {
    const ok = { getCurrentPosition: (s: (p: { coords: { latitude: number; longitude: number } }) => void) => s({ coords: { latitude: 17.5, longitude: 78.5 } }) };
    await expect(locateWithGps(ok)).resolves.toEqual({ lat: 17.5, lng: 78.5 });
    const denied = { getCurrentPosition: (_s: unknown, f: (e: { code: number }) => void) => f({ code: 1 }) };
    await expect(locateWithGps(denied)).rejects.toThrow(/denied/);
    await expect(locateWithGps(undefined)).rejects.toThrow(/not supported/);
  });
});
