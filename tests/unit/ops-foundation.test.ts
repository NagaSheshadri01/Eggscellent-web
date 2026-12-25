import { describe, expect, it } from 'vitest';
import {
  adminOosSchema,
  bulkAssignOrdersSchema,
  deliveryDispatchSchema,
  deliveryFailSchema,
  deliveryPodMetadataSchema,
  filingSummaryQuerySchema,
  forceReassignOrderSchema,
  gstr1ExportQuerySchema,
  manualOrderSchema,
  resolveDisputeSchema,
  settleShiftCodSchema,
} from '@/shared/schemas/ops';
import { escapeCsvCell, neutralizeCsvFormula, serializeCsv } from '@/shared/utils/csv';
import { HttpError } from '@/server/http/errors';
import { buildPodStoragePath, detectAndValidateImageBytes } from '@/server/domain/media.service';
import {
  MAX_GOOGLE_MAPS_STOPS_PER_CHUNK,
  buildGoogleMapsChunkedRoutes,
  buildGoogleMapsStopUrl,
  computeNearestNeighborRoute,
} from '@/server/domain/route.service';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const KEY = 'idem-key-12345';

describe('ops schemas', () => {
  it('rejects unknown keys (.strict)', () => {
    expect(deliveryDispatchSchema.safeParse({ order_ids: [U1], extra: 1 }).success).toBe(false);
    expect(resolveDisputeSchema.safeParse({ deduction_paise: 0, note: 'abc', idempotency_key: KEY, x: 1 }).success).toBe(false);
  });

  it('rejects duplicate dispatch ids', () => {
    expect(deliveryDispatchSchema.safeParse({ order_ids: [U1, U1] }).success).toBe(false);
  });

  it('POD metadata coerces strings and requires paired GPS', () => {
    const ok = deliveryPodMetadataSchema.parse({ pod_source: 'CAMERA', gps_lat: '17.4', gps_lng: '78.4' });
    expect(ok.gps_lat).toBe(17.4);
    expect(deliveryPodMetadataSchema.parse({ pod_source: 'GALLERY', gps_lat: '', gps_lng: '' }).gps_lat).toBeUndefined();
    expect(deliveryPodMetadataSchema.safeParse({ pod_source: 'CAMERA', gps_lat: '17.4' }).success).toBe(false);
    expect(deliveryPodMetadataSchema.safeParse({ pod_source: 'CAMERA', gps_lat: '99', gps_lng: '1' }).success).toBe(false);
  });

  const manualBase = {
    phone: '98765 43210',
    items: [{ variant_id: U1, quantity: 2 }],
    slot_id: U2,
    delivery_date: '2026-12-25',
    handover_mode: 'DOORSTEP_DROP',
    address_id: U1,
    idempotency_key: KEY,
  };

  it('manualOrderSchema payment modes and phone', () => {
    expect(manualOrderSchema.safeParse({ ...manualBase, payment_mode: 'WALLET' }).success).toBe(false);
    expect(manualOrderSchema.safeParse({ ...manualBase, payment_mode: 'ONLINE_PG' }).success).toBe(false);
    const cod = manualOrderSchema.parse({ ...manualBase, payment_mode: 'COD' });
    expect(cod.phone).toBe('+919876543210');
    expect(cod.waive_delivery_fee).toBe(false);
    expect(manualOrderSchema.safeParse({ ...manualBase, payment_mode: 'PAID_OFFLINE' }).success).toBe(true);
    expect(manualOrderSchema.safeParse({ ...manualBase, payment_mode: 'COD', phone: '12345' }).success).toBe(false);
  });

  it('manualOrderSchema inline address rules', () => {
    const { address_id: _unused, ...rest } = manualBase;
    void _unused;
    const inline = { ...rest, payment_mode: 'COD', flat_floor: '1A', building_street: 'Main Rd', pincode: '500001', lat: 17.4, lng: 78.4 };
    expect(manualOrderSchema.safeParse(inline).success).toBe(true);
    expect(manualOrderSchema.safeParse({ ...inline, lat: 0, lng: 0 }).success).toBe(false);
    expect(manualOrderSchema.safeParse({ ...rest, payment_mode: 'COD' }).success).toBe(false);
    expect(manualOrderSchema.safeParse({ ...inline, address_id: U1 }).success).toBe(false);
  });

  it('forceReassignOrderSchema requires force_reassign:true and expected_version', () => {
    const base = { partner_id: U1, order_id: U2, expected_version: 1, force_reassign: true };
    expect(forceReassignOrderSchema.safeParse(base).success).toBe(true);
    expect(forceReassignOrderSchema.safeParse({ ...base, force_reassign: false }).success).toBe(false);
    expect(forceReassignOrderSchema.safeParse({ ...base, expected_version: undefined }).success).toBe(false);
    expect(forceReassignOrderSchema.safeParse({ ...base, expected_version: 0 }).success).toBe(false);
    expect(bulkAssignOrdersSchema.safeParse({ partner_id: U1, assignments: [{ order_id: U2 }, { order_id: U2 }] }).success).toBe(false);
  });

  it('adminOosSchema', () => {
    const ok = { items: [{ variant_id: U1, oos_qty: 1 }], reason: 'Broken', idempotency_key: KEY, expected_version: 1 };
    expect(adminOosSchema.safeParse(ok).success).toBe(true);
    expect(adminOosSchema.safeParse({ ...ok, expected_version: undefined }).success).toBe(false);
    expect(adminOosSchema.safeParse({ ...ok, items: [{ variant_id: U1, oos_qty: 0 }] }).success).toBe(false);
    expect(adminOosSchema.safeParse({ ...ok, reason: 'ab' }).success).toBe(false);
  });

  it('deliveryFailSchema requires reason for CUSTOMER fault', () => {
    expect(deliveryFailSchema.safeParse({ fault: 'COMPANY', idempotency_key: KEY }).success).toBe(true);
    expect(deliveryFailSchema.safeParse({ fault: 'CUSTOMER', idempotency_key: KEY }).success).toBe(false);
    expect(deliveryFailSchema.safeParse({ fault: 'CUSTOMER', reason: '  ab ', idempotency_key: KEY }).success).toBe(false);
    expect(deliveryFailSchema.safeParse({ fault: 'CUSTOMER', reason: 'Not home', idempotency_key: KEY }).success).toBe(true);
  });

  it('settleShiftCodSchema requires note on SHORTFALL', () => {
    const base = { partner_id: U1, shift_date: '2026-12-25', slot_id: U2, collected_paise: 100, idempotency_key: KEY };
    expect(settleShiftCodSchema.safeParse({ ...base, status: 'RECONCILED' }).success).toBe(true);
    expect(settleShiftCodSchema.safeParse({ ...base, status: 'SHORTFALL' }).success).toBe(false);
    expect(settleShiftCodSchema.safeParse({ ...base, status: 'SHORTFALL', shortfall_note: 'Lost Rs 50' }).success).toBe(true);
  });

  it('filingSummaryQuerySchema ranges', () => {
    // 2026-01-01..2026-04-02 = 92 days inclusive
    expect(filingSummaryQuerySchema.safeParse({ from_date: '2026-01-01', to_date: '2026-04-02' }).success).toBe(true);
    expect(filingSummaryQuerySchema.safeParse({ from_date: '2026-01-01', to_date: '2026-04-03' }).success).toBe(false);
    expect(filingSummaryQuerySchema.safeParse({ from_date: '2026-02-01', to_date: '2026-01-01' }).success).toBe(false);
    expect(filingSummaryQuerySchema.parse({ from_date: '2026-01-01', to_date: '2026-01-02' }).mode).toBe('GST');
    expect(filingSummaryQuerySchema.safeParse({ from_date: '2026-04-01', to_date: '2027-03-31', mode: 'ITR4' }).success).toBe(true);
    expect(filingSummaryQuerySchema.safeParse({ from_date: '2027-03-31', to_date: '2027-04-01', mode: 'ITR4' }).success).toBe(false);
    expect(gstr1ExportQuerySchema.safeParse({ from_date: '2026-01-01', to_date: '2026-04-03' }).success).toBe(false);
    expect(gstr1ExportQuerySchema.safeParse({ from_date: '2026-01-01', to_date: '2026-04-02' }).success).toBe(true);
  });
});

describe('csv', () => {
  it('quotes per RFC-4180', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('l1\nl2')).toBe('"l1\nl2"');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('neutralizes formulas', () => {
    expect(neutralizeCsvFormula('=CMD|x')).toBe("'=CMD|x");
    expect(neutralizeCsvFormula('+1')).toBe("'+1");
    expect(neutralizeCsvFormula('-1')).toBe("'-1");
    expect(neutralizeCsvFormula('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(neutralizeCsvFormula('  =1+1')).toBe("'  =1+1");
    expect(neutralizeCsvFormula('\t=1+1')).toBe("'\t=1+1");
    expect(escapeCsvCell('=1,2')).toBe('"\'=1,2"');
  });

  it('leaves normal text and numbers untouched', () => {
    expect(escapeCsvCell('Hello')).toBe('Hello');
    expect(escapeCsvCell(1234.5)).toBe('1234.5');
    expect(escapeCsvCell(-5)).toBe('-5');
    expect(escapeCsvCell(true)).toBe('true');
  });

  it('serializes with CRLF and optional BOM', () => {
    expect(serializeCsv(['a', 'b'], [[1, 'x,y']])).toBe('a,b\r\n1,"x,y"\r\n');
    expect(serializeCsv(['a'], [], { bom: true })).toBe('\uFEFFa\r\n');
  });
});

describe('media guard', () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0]);
  const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0]);
  const text = (s: string) => new TextEncoder().encode(s);

  function code(fn: () => unknown): [number, string] {
    try {
      fn();
    } catch (e) {
      if (e instanceof HttpError) return [e.status, e.code];
      throw e;
    }
    throw new Error('did not throw');
  }

  it('accepts valid formats with forced content type', () => {
    expect(detectAndValidateImageBytes(jpeg)).toEqual({ format: 'jpeg', contentType: 'image/jpeg', byteLength: jpeg.byteLength });
    expect(detectAndValidateImageBytes(png).contentType).toBe('image/png');
    expect(detectAndValidateImageBytes(webp).contentType).toBe('image/webp');
  });

  it('rejects disguised and malformed payloads', () => {
    const rejected = [
      new Uint8Array(0),
      text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      text('<?xml version="1.0"?>'),
      text('<!DOCTYPE html><html>'),
      text('%PDF-1.7'),
      text('GIF89a....'),
      text('MZ\x90\x00'),
      new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1]),
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0]),
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]),
    ];
    for (const r of rejected) expect(code(() => detectAndValidateImageBytes(r))).toEqual([400, 'INVALID_MEDIA_TYPE']);
  });

  it('enforces maxBytes and allowed list', () => {
    expect(code(() => detectAndValidateImageBytes(jpeg, { maxBytes: 3 }))).toEqual([413, 'PAYLOAD_TOO_LARGE']);
    expect(detectAndValidateImageBytes(jpeg, { maxBytes: jpeg.byteLength }).format).toBe('jpeg');
    expect(code(() => detectAndValidateImageBytes(jpeg, { allowed: ['webp'] }))).toEqual([400, 'INVALID_MEDIA_TYPE']);
    expect(detectAndValidateImageBytes(webp, { allowed: ['webp'] }).format).toBe('webp');
  });

  it('buildPodStoragePath', () => {
    expect(buildPodStoragePath('2026-12-25', U1)).toBe(`2026-12-25/${U1}`);
    expect(code(() => buildPodStoragePath('2026-12-25', '../etc/passwd'))).toEqual([400, 'VALIDATION_ERROR']);
    expect(code(() => buildPodStoragePath('2026-12-25', `${U1}.jpg`))).toEqual([400, 'VALIDATION_ERROR']);
    expect(code(() => buildPodStoragePath('../2026-12-25', U1))).toEqual([400, 'VALIDATION_ERROR']);
    expect(code(() => buildPodStoragePath('2026-02-30', U1))).toEqual([400, 'VALIDATION_ERROR']);
  });
});

describe('route service', () => {
  const hub = { lat: 17.0, lng: 78.0 };

  it('orders nearest-neighbor from the hub using [lng, lat]', () => {
    const stops = [
      { id: 'c', lat: 17.0, lng: 78.3 },
      { id: 'a', lat: 17.0, lng: 78.1 },
      { id: 'b', lat: 17.0, lng: 78.2 },
    ];
    const route = computeNearestNeighborRoute(hub, stops);
    expect(route.map((s) => [s.id, s.route_sequence])).toEqual([['a', 1], ['b', 2], ['c', 3]]);
  });

  it('distinguishes lat from lng (swap would reorder)', () => {
    const route = computeNearestNeighborRoute(hub, [
      { id: 'north-far', lat: 17.5, lng: 78.0 },
      { id: 'east-near', lat: 17.0, lng: 78.1 },
    ]);
    expect(route[0]?.id).toBe('east-near');
  });

  it('tie-breaks by id and puts unroutable stops last', () => {
    const route = computeNearestNeighborRoute(hub, [
      { id: 'z-null', lat: 0, lng: 0 },
      { id: 'b', lat: 17.1, lng: 78.0 },
      { id: 'a', lat: 16.9, lng: 78.0 },
      { id: 'm-missing', lat: null, lng: null },
      { id: 'nan', lat: Number.NaN, lng: 78 },
    ]);
    expect(route.map((s) => s.id)).toEqual(['a', 'b', 'm-missing', 'nan', 'z-null']);
    expect(route.map((s) => s.route_sequence)).toEqual([1, 2, 3, 4, 5]);
  });

  it('builds per-stop URLs', () => {
    expect(buildGoogleMapsStopUrl(17.4, 78.5)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=17.4,78.5&travelmode=driving',
    );
    expect(buildGoogleMapsStopUrl(0, 0)).toBeNull();
    expect(buildGoogleMapsStopUrl(null, 78)).toBeNull();
  });

  const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, lat: 17 + i / 100, lng: 78 }));

  it('chunks into <= 9 stops', () => {
    expect(MAX_GOOGLE_MAPS_STOPS_PER_CHUNK).toBe(9);
    expect(buildGoogleMapsChunkedRoutes(hub, [])).toEqual([]);
    const one = buildGoogleMapsChunkedRoutes(hub, mk(1));
    expect(one).toHaveLength(1);
    expect(one[0]?.url).toBe('https://www.google.com/maps/dir/?api=1&origin=17,78&destination=17,78&travelmode=driving');
    expect(buildGoogleMapsChunkedRoutes(hub, mk(9)).map((c) => c.stopIds.length)).toEqual([9]);
    expect(buildGoogleMapsChunkedRoutes(hub, mk(10)).map((c) => c.stopIds.length)).toEqual([9, 1]);
    const twenty = buildGoogleMapsChunkedRoutes(hub, mk(20));
    expect(twenty.map((c) => c.stopIds.length)).toEqual([9, 9, 2]);
    expect(twenty.map((c) => c.label)).toEqual(['Stops 1–9', 'Stops 10–18', 'Stops 19–20']);
    expect(twenty[1]?.url).toContain('origin=17.08,78'); // last stop of prior chunk
    expect(twenty[1]?.url).toContain('destination=17.17,78');
    expect(twenty[0]?.url.match(/waypoints=([^&]*)/)?.[1]?.split('|')).toHaveLength(8);
    expect(twenty[0]?.url.endsWith('&travelmode=driving')).toBe(true);
  });

  it('skips invalid stops and omits origin without hub', () => {
    const chunks = buildGoogleMapsChunkedRoutes(null, [{ id: 'x', lat: 0, lng: 0 }, ...mk(2)]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.stopIds).toEqual(['s1', 's2']);
    expect(chunks[0]?.url).not.toContain('origin=');
  });
});
