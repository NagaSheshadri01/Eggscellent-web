import 'server-only';
import distance from '@turf/distance';
import { buildAttemptPodStoragePath, detectAndValidateImageBytes, ALLOWED_POD_IMAGE_FORMATS } from '@/server/domain/media.service';
import { POD_BUCKET, normalizePodObjectPath } from '@/server/domain/orders.service';
import {
  buildGoogleMapsChunkedRoutes,
  buildGoogleMapsStopUrl,
  computeNearestNeighborRoute,
} from '@/server/domain/route.service';
import { HttpError } from '@/server/http/errors';
import { logError, logWarn } from '@/server/http/redact';
import { BODY_CAPS } from '@/server/http/request';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { Database } from '@/shared/types/database.types';
import { formatIstDate } from '@/shared/utils/istTime';

type OrderRow = Database['public']['Tables']['orders']['Row'];
type OrderItemRow = Database['public']['Tables']['order_items']['Row'];
type Hub = { lat: number; lng: number };

export const POD_GPS_REVIEW_THRESHOLD_M = 250 as const;
export const ACTIVE_DELIVERY_STATUSES = ['ASSIGNED', 'OUT_FOR_DELIVERY'] as const;

const isActiveStatus = (status: string): boolean => (ACTIVE_DELIVERY_STATUSES as readonly string[]).includes(status);

/* ───────────── Pure helpers ───────────── */

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function computePodGpsDistanceMeters(
  orderLat: number | null,
  orderLng: number | null,
  riderLat?: number | null,
  riderLng?: number | null,
): { distance_m: number | null; review_flagged: boolean } {
  const none = { distance_m: null, review_flagged: false };
  if (!isFiniteNum(orderLat) || !isFiniteNum(orderLng) || !isFiniteNum(riderLat) || !isFiniteNum(riderLng)) return none;
  if ((riderLat === 0 && riderLng === 0) || (orderLat === 0 && orderLng === 0)) return none;
  const km = distance([orderLng, orderLat], [riderLng, riderLat], { units: 'kilometers' });
  const distance_m = Math.max(0, Math.round(km * 1000));
  return { distance_m, review_flagged: distance_m > POD_GPS_REVIEW_THRESHOLD_M };
}

function snapshotCoords(snapshot: unknown): { lat: number | null; lng: number | null } {
  const s = (snapshot ?? {}) as Record<string, unknown>;
  return { lat: isFiniteNum(s.lat) ? s.lat : null, lng: isFiniteNum(s.lng) ? s.lng : null };
}

type ProjectableOrder = Pick<
  OrderRow,
  | 'id' | 'order_number' | 'status' | 'delivery_date' | 'slot_id' | 'payment_mode' | 'payment_status'
  | 'total_amount_paise' | 'cod_settlement_id' | 'delivered_at' | 'failure_reason' | 'pod_storage_path'
  | 'route_sequence' | 'address_snapshot' | 'handover_mode' | 'pod_uploaded_at' | 'pod_gps_distance_m'
> & { version?: number };

export function projectDeliveryOrderForPartner(
  order: ProjectableOrder,
  customerPhone: string | null,
  items: readonly Pick<
    OrderItemRow,
    'id' | 'product_name_snapshot' | 'variant_label_snapshot' | 'quantity' | 'oos_refunded_qty'
  >[],
  hubFallback?: Hub | null,
) {
  void hubFallback;
  const netItems = items
    .map((i) => ({
      id: i.id,
      product_name: i.product_name_snapshot,
      variant_label: i.variant_label_snapshot,
      net_quantity: i.quantity - i.oos_refunded_qty,
    }))
    .filter((i) => i.net_quantity > 0);

  const base = {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    delivery_date: order.delivery_date,
    slot_id: order.slot_id,
    payment_mode: order.payment_mode,
    payment_status: order.payment_status,
    total_amount_paise: order.total_amount_paise,
    cod_settlement_id: order.cod_settlement_id,
    delivered_at: order.delivered_at,
    failure_reason: order.failure_reason,
    has_pod: Boolean(order.pod_storage_path),
    route_sequence: order.route_sequence,
    items: netItems,
  };

  if (isActiveStatus(order.status)) {
    const { lat, lng } = snapshotCoords(order.address_snapshot);
    return {
      ...base,
      version: order.version ?? null,
      customer_phone: customerPhone,
      address_snapshot: order.address_snapshot as unknown,
      handover_mode: order.handover_mode,
      pod_uploaded_at: order.pod_uploaded_at,
      pod_gps_distance_m: order.pod_gps_distance_m,
      gps_review_flagged: (order.pod_gps_distance_m ?? 0) > POD_GPS_REVIEW_THRESHOLD_M,
      navigate_url: buildGoogleMapsStopUrl(lat, lng),
    };
  }
  return { ...base, customer_phone: null, address_snapshot: null, navigate_url: null };
}

/* ───────────── RPC error mapping ───────────── */

const RPC_STATUS: Record<string, number> = {
  ASSIGNMENT_REVOKED: 403,
  POD_REQUIRED: 409,
  ALREADY_DELIVERED: 409,
  INVALID_ORDER_STATE: 409,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
};
const RPC_MESSAGE: Record<string, string> = {
  ASSIGNMENT_REVOKED: 'This order is no longer assigned to you.',
  POD_REQUIRED: 'Upload a Proof of Delivery photo before completing this order.',
  ALREADY_DELIVERED: 'This order has already been delivered.',
  INVALID_ORDER_STATE: 'This order cannot be updated in its current state.',
  VALIDATION_ERROR: 'Request validation failed.',
  NOT_FOUND: 'Order not found.',
};

function mapRpcError(context: string, err: { message?: string }): HttpError {
  const raw = err.message ?? '';
  if (/^VALIDATION_ERROR:/.test(raw)) {
    if (/proof of delivery|\bpod\b/i.test(raw)) {
      return new HttpError(409, 'POD_REQUIRED', 'Upload a Proof of Delivery photo before completing this order.');
    }
    if (/must be OUT_FOR_DELIVERY|not out for delivery/i.test(raw)) {
      return new HttpError(409, 'INVALID_ORDER_STATE', 'This order is no longer out for delivery. Refreshing your shift.');
    }
  }
  const code = /^([A-Z_]+):/.exec(err.message ?? '')?.[1] ?? /\b(ASSIGNMENT_REVOKED|POD_REQUIRED|ALREADY_DELIVERED|INVALID_ORDER_STATE|NOT_FOUND)\b/.exec(err.message ?? '')?.[1];
  const status = code ? RPC_STATUS[code] : undefined;
  if (code && status !== undefined) {
    return new HttpError(status, code, RPC_MESSAGE[code] ?? 'Request failed.');
  }
  logError(context, err);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

/* ───────────── Shift view ───────────── */

export async function getDeliveryPartnerShift(partnerId: string, query: { date?: string; slot_id?: string }) {
  const todayIst = formatIstDate();
  const targetDate = query.date ?? todayIst;
  const slotId = query.slot_id ?? null;
  const db = getAdminClient();

  let q = db.from('orders').select('*').eq('assigned_partner_id', partnerId).eq('delivery_date', targetDate);
  if (targetDate !== todayIst) q = q.in('status', [...ACTIVE_DELIVERY_STATUSES]);
  if (slotId) q = q.eq('slot_id', slotId);
  const ordersRes = await q;
  if (ordersRes.error) throw new Error(`Shift orders read failed: ${ordersRes.error.message}`);

  const rows = (ordersRes.data ?? []).filter(
    (o) =>
      o.assigned_partner_id === partnerId &&
      o.delivery_date === targetDate &&
      (targetDate === todayIst || isActiveStatus(o.status)) &&
      (slotId === null || o.slot_id === slotId),
  );
  const active = rows.filter((o) => isActiveStatus(o.status));
  const orderIds = rows.map((o) => o.id);
  const activeUserIds = [...new Set(active.map((o) => o.user_id))];

  const [itemsRes, slotsRes, zonesRes, usersRes] = await Promise.all([
    orderIds.length > 0 ? db.from('order_items').select('*').in('order_id', orderIds) : Promise.resolve({ data: [], error: null }),
    db.from('delivery_slots').select('id, name, slot_type, window_start, window_end, is_express, sort_order').eq('is_active', true),
    db.from('service_zones').select('hub_lat, hub_lng').eq('is_active', true),
    activeUserIds.length > 0 ? db.from('users').select('id, phone').in('id', activeUserIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (itemsRes.error) throw new Error(`Shift items read failed: ${itemsRes.error.message}`);
  if (slotsRes.error) throw new Error(`Shift slots read failed: ${slotsRes.error.message}`);
  if (zonesRes.error) throw new Error(`Shift hub read failed: ${zonesRes.error.message}`);
  if (usersRes.error) throw new Error(`Shift users read failed: ${usersRes.error.message}`);

  const zone = (zonesRes.data ?? [])[0];
  const hub: Hub | null = zone ? { lat: zone.hub_lat, lng: zone.hub_lng } : null;
  const phoneByUser = new Map<string, string>((usersRes.data ?? []).map((u) => [u.id, u.phone]));
  const itemsByOrder = new Map<string, OrderItemRow[]>();
  for (const item of (itemsRes.data ?? []) as OrderItemRow[]) {
    const list = itemsByOrder.get(item.order_id) ?? [];
    list.push(item);
    itemsByOrder.set(item.order_id, list);
  }

  // Active ordering: stored route_sequence, or nearest-neighbour when any is missing.
  const stopOf = (o: OrderRow) => ({ id: o.id, ...snapshotCoords(o.address_snapshot) });
  let orderedActive: OrderRow[];
  if (active.some((o) => o.route_sequence === null) && hub) {
    const seq = new Map(computeNearestNeighborRoute(hub, active.map(stopOf)).map((s) => [s.id, s.route_sequence]));
    orderedActive = active
      .map((o) => ({ ...o, route_sequence: seq.get(o.id) ?? null }))
      .sort((a, b) => (a.route_sequence ?? 0) - (b.route_sequence ?? 0));
  } else {
    orderedActive = [...active].sort(
      (a, b) => (a.route_sequence ?? Infinity) - (b.route_sequence ?? Infinity) || a.id.localeCompare(b.id),
    );
  }
  const terminal = rows
    .filter((o) => !isActiveStatus(o.status))
    .sort((a, b) => (b.delivered_at ?? b.updated_at).localeCompare(a.delivered_at ?? a.updated_at));

  const orders = [...orderedActive, ...terminal].map((o) =>
    projectDeliveryOrderForPartner(o, phoneByUser.get(o.user_id) ?? null, itemsByOrder.get(o.id) ?? [], hub),
  );
  const route_chunks = buildGoogleMapsChunkedRoutes(hub, orderedActive.map(stopOf));

  const delivered = rows.filter((o) => o.status === 'DELIVERED' && o.payment_mode === 'COD');
  const unsettled = delivered.filter((o) => o.cod_settlement_id === null);
  const pending = active.filter((o) => o.payment_mode === 'COD');
  const sum = (list: OrderRow[]) => list.reduce((acc, o) => acc + o.total_amount_paise, 0);
  const cod_summary = {
    delivered_cod_count: delivered.length,
    delivered_cod_total_paise: sum(delivered),
    unsettled_cod_count: unsettled.length,
    unsettled_cod_total_paise: sum(unsettled),
    pending_cod_count: pending.length,
    pending_cod_total_paise: sum(pending),
    open_order_count: active.length,
  };

  const slots = [...(slotsRes.data ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  return { date: targetDate, today_ist: todayIst, slot_id: slotId, slots, hub, orders, route_chunks, cod_summary };
}

/* ───────────── Dispatch ───────────── */

export async function dispatchDeliveryOrders(partnerId: string, orderIds: readonly string[]) {
  const db = getAdminClient();
  const res = await db.from('orders').select('id, status, assigned_partner_id, version').in('id', [...orderIds]);
  if (res.error) throw new Error(`Dispatch orders read failed: ${res.error.message}`);
  const rows = res.data ?? [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const revoked = () => new HttpError(403, 'ASSIGNMENT_REVOKED', 'One or more orders are no longer assigned to you.');

  for (const id of orderIds) {
    const row = byId.get(id);
    if (!row || row.assigned_partner_id !== partnerId) throw revoked();
  }
  for (const row of rows) {
    if (!isActiveStatus(row.status)) {
      throw row.status === 'DELIVERED'
        ? new HttpError(409, 'ALREADY_DELIVERED', 'One or more orders are already delivered.')
        : new HttpError(409, 'INVALID_ORDER_STATE', 'One or more orders cannot be dispatched in their current state.');
    }
  }

  const dispatched: string[] = [];
  const already: string[] = [];
  for (const row of rows) {
    if (row.status === 'OUT_FOR_DELIVERY') {
      already.push(row.id);
      continue;
    }
    const upd = await db
      .from('orders')
      .update({ status: 'OUT_FOR_DELIVERY', version: row.version + 1 })
      .eq('id', row.id)
      .eq('assigned_partner_id', partnerId)
      .eq('status', 'ASSIGNED')
      .eq('version', row.version)
      .select('id')
      .maybeSingle();
    if (upd.error) throw new Error(`Dispatch update failed: ${upd.error.message}`);
    if (!upd.data) {
      const live = await db.from('orders').select('status, assigned_partner_id').eq('id', row.id).maybeSingle();
      if (live.error) throw new Error(`Dispatch re-check failed: ${live.error.message}`);
      if (!live.data || live.data.assigned_partner_id !== partnerId) throw revoked();
      if (live.data.status === 'DELIVERED') {
        throw new HttpError(409, 'ALREADY_DELIVERED', 'One or more orders are already delivered.');
      }
      if (live.data.status === 'OUT_FOR_DELIVERY') {
        already.push(row.id);
        continue;
      }
      throw new HttpError(409, 'STALE_ORDER_VERSION', 'An order changed while dispatching. Refresh and retry.');
    }
    dispatched.push(row.id);
  }
  return { dispatched_order_ids: dispatched, already_dispatched_ids: already, count: dispatched.length + already.length };
}

/* ───────────── POD upload ───────────── */

async function removePodObjectBestEffort(
  db: ReturnType<typeof getAdminClient>,
  objectPath: string,
  orderId: string,
  label: string,
): Promise<void> {
  try {
    const rm = await db.storage.from(POD_BUCKET).remove([objectPath]);
    if (rm.error) logWarn(`delivery: POD ${label} failed`, { orderId, err: rm.error });
  } catch (err) {
    logWarn(`delivery: POD ${label} threw`, { orderId, err });
  }
}

export async function uploadDeliveryPod(
  partnerId: string,
  orderId: string,
  input: { fileBytes: Uint8Array; podSource: 'CAMERA' | 'GALLERY'; gpsLat?: number | null; gpsLng?: number | null },
) {
  const db = getAdminClient();
  const res = await db
    .from('orders')
    .select('id, status, assigned_partner_id, delivery_date, address_snapshot, pod_storage_path')
    .eq('id', orderId)
    .maybeSingle();
  if (res.error) throw new Error(`POD order read failed: ${res.error.message}`);
  const order = res.data;
  if (!order || order.assigned_partner_id !== partnerId) {
    throw new HttpError(403, 'ASSIGNMENT_REVOKED', 'This order is no longer assigned to you.');
  }
  if (order.status === 'DELIVERED') throw new HttpError(409, 'ALREADY_DELIVERED', 'This order has already been delivered.');
  if (order.status !== 'OUT_FOR_DELIVERY') {
    throw new HttpError(409, 'INVALID_ORDER_STATE', 'Proof of Delivery can be uploaded only for out-for-delivery orders.');
  }

  const verified = detectAndValidateImageBytes(input.fileBytes, {
    allowed: ALLOWED_POD_IMAGE_FORMATS,
    maxBytes: BODY_CAPS.MEDIA_OR_WHATSAPP,
  });
  const previousPodPath: string | null = order.pod_storage_path ?? null;
  const storagePath = buildAttemptPodStoragePath(order.delivery_date, order.id);
  const { lat, lng } = snapshotCoords(order.address_snapshot);
  const gps = computePodGpsDistanceMeters(lat, lng, input.gpsLat, input.gpsLng);

  const up = await db.storage.from(POD_BUCKET).upload(storagePath, input.fileBytes, {
    contentType: verified.contentType,
    upsert: false,
  });
  if (up.error) {
    logError('delivery: POD upload failed', { orderId, err: up.error });
    throw new HttpError(502, 'STORAGE_ERROR', 'Unable to upload Proof of Delivery photo. Please retry.');
  }

  const nowIso = new Date().toISOString();
  const upd = await db
    .from('orders')
    .update({
      pod_storage_path: storagePath,
      pod_uploaded_at: nowIso,
      pod_source: input.podSource,
      pod_gps_distance_m: gps.distance_m,
    })
    .eq('id', orderId)
    .eq('assigned_partner_id', partnerId)
    .eq('status', 'OUT_FOR_DELIVERY')
    .select('id')
    .maybeSingle();
  if (upd.error || !upd.data) {
    await removePodObjectBestEffort(db, storagePath, orderId, 'orphan cleanup');
    if (upd.error) throw new Error(`POD order update failed: ${upd.error.message}`);
    throw new HttpError(403, 'ASSIGNMENT_REVOKED', 'This order is no longer assigned to you.');
  }
  if (previousPodPath && normalizePodObjectPath(previousPodPath) !== storagePath) {
    await removePodObjectBestEffort(db, normalizePodObjectPath(previousPodPath), orderId, 'superseded cleanup');
  }

  return {
    order_id: orderId,
    has_pod: true,
    content_type: verified.contentType,
    byte_length: verified.byteLength,
    pod_uploaded_at: nowIso,
    pod_source: input.podSource,
    pod_gps_distance_m: gps.distance_m,
    gps_review_flagged: gps.review_flagged,
  };
}

/* ───────────── Complete / Fail ───────────── */

export async function completeDeliveryOrder(partnerId: string, orderId: string, input: { idempotency_key: string }) {
  void input; // RPC is naturally idempotent via ALREADY_DELIVERED; key kept for API-contract parity.
  const { data, error } = await getAdminClient().rpc('rpc_complete_order_delivery', {
    p_partner_id: partnerId,
    p_order_id: orderId,
  });
  if (error) throw mapRpcError('delivery: complete failed', error);
  return data;
}

export async function failDeliveryOrder(
  partnerId: string,
  orderId: string,
  input: { fault: 'COMPANY' | 'CUSTOMER'; reason?: string; idempotency_key: string },
  ipAddress?: string | null,
) {
  const { data, error } = await getAdminClient().rpc('rpc_fail_order_delivery', {
    p_partner_id: partnerId,
    p_order_id: orderId,
    p_failure_fault: input.fault,
    ...(input.reason !== undefined ? { p_failure_reason: input.reason } : {}),
    // Generated RPC arg type is `string | undefined`; omitting yields the SQL DEFAULT NULL.
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapRpcError('delivery: fail failed', error);
  return data;
}
