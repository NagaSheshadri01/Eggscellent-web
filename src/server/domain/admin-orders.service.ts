import 'server-only';
import { computeNearestNeighborRoute } from '@/server/domain/route.service';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type {
  AdminOrderTab,
  AdminOrdersQuery,
  BulkAssignOrdersInput,
  ForceReassignOrderInput,
} from '@/shared/schemas/ops';
import type { Database } from '@/shared/types/database.types';

type OrderStatus = Database['public']['Enums']['order_status_enum'];
type OrderRow = Database['public']['Tables']['orders']['Row'];

export const ADMIN_GPS_REVIEW_THRESHOLD_M = 250 as const;

export const ADMIN_ORDER_TAB_STATUSES: Record<AdminOrderTab, readonly OrderStatus[] | null> = {
  UNASSIGNED: ['CONFIRMED'],
  ASSIGNED: ['ASSIGNED'],
  OUT_FOR_DELIVERY: ['OUT_FOR_DELIVERY'],
  DISPUTED_HOLD: ['DISPUTED_HOLD'],
  DELIVERED: ['DELIVERED'],
  PENDING_PAYMENT: ['PENDING_PAYMENT'],
  CANCELLED_FAILED: ['CANCELLED', 'FAILED_UNDELIVERED', 'EXPIRED'],
  ALL: null,
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_ITEM_COLUMNS =
  'id, order_id, variant_id, product_name_snapshot, variant_label_snapshot, net_quantity_snapshot, quantity, oos_refunded_qty, unit_price_paise, line_total_paise, batch_number_snapshot';

/* ───────────── Cursor & search helpers ───────────── */

interface Cursor {
  created_at: string;
  id: string;
}

const invalidCursor = () => new HttpError(400, 'VALIDATION_ERROR', 'Invalid pagination cursor.');

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): Cursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) throw invalidCursor();
    const { created_at, id } = parsed as Record<string, unknown>;
    if (
      typeof created_at !== 'string' ||
      typeof id !== 'string' ||
      !UUID_RE.test(id) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(created_at)
    ) {
      throw invalidCursor();
    }
    return { created_at, id };
  } catch (err) {
    throw err instanceof HttpError ? err : invalidCursor();
  }
}

/** Strips PostgREST filter-breaking characters and escapes ILIKE wildcards. */
export function sanitizeSearchTerm(raw: string): string {
  return raw
    .replace(/[,()\\"*]/g, '')
    .trim()
    .replace(/[%_]/g, (c) => `\\${c}`);
}

/* ───────────── RPC error mapping ───────────── */

const RPC_STATUS: Record<string, number> = {
  STALE_ORDER_VERSION: 409,
  ALREADY_DELIVERED: 409,
  INVALID_ORDER_STATE: 409,
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
};
const RPC_MESSAGE: Record<string, string> = {
  STALE_ORDER_VERSION: 'An order changed since you loaded it. Refresh and retry.',
  ALREADY_DELIVERED: 'One or more orders are already delivered.',
  INVALID_ORDER_STATE: 'One or more orders cannot be updated in their current state.',
  VALIDATION_ERROR: 'Request validation failed.',
  NOT_FOUND: 'Order or delivery slot not found.',
  FORBIDDEN: 'You do not have access to this action.',
};

function mapRpcError(context: string, err: { message?: string }): HttpError {
  const message = err.message ?? '';
  const code = /^([A-Z_]+):/.exec(message)?.[1];
  const status = code ? RPC_STATUS[code] : undefined;
  if (code && status !== undefined) return new HttpError(status, code, RPC_MESSAGE[code] ?? 'Request failed.');
  logError(context, err);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

/* ───────────── Partners & slots ───────────── */

export async function listActiveDeliveryPartners() {
  const res = await getAdminClient()
    .from('users')
    .select('id, full_name, phone, is_active')
    .eq('role', 'DELIVERY_PARTNER')
    .eq('is_active', true)
    .order('full_name', { ascending: true });
  if (res.error) throw new Error(`Delivery partners read failed: ${res.error.message}`);
  return (res.data ?? []).map((u) => ({ id: u.id, full_name: u.full_name, phone: u.phone, is_active: u.is_active }));
}

/* ───────────── Order list ───────────── */

export async function listAdminOrders(query: AdminOrdersQuery) {
  const db = getAdminClient();
  const limit = Math.min(Math.max(query.limit ?? 25, 1), 100);
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;

  // Cross-status search: order number, invoice number, or customer phone.
  let searchClause: string | null = null;
  if (query.q !== undefined) {
    const term = sanitizeSearchTerm(query.q);
    const digits = query.q.replace(/\D/g, '');
    const parts: string[] = [];
    if (term !== '') parts.push(`order_number.ilike.%${term}%`, `invoice_number.ilike.%${term}%`);
    if (digits.length >= 4) {
      const usersRes = await db.from('users').select('id').ilike('phone', `%${digits}%`).limit(100);
      if (usersRes.error) throw new Error(`Customer search failed: ${usersRes.error.message}`);
      const ids = (usersRes.data ?? []).map((u) => u.id).filter((id) => UUID_RE.test(id));
      if (ids.length > 0) parts.push(`user_id.in.(${ids.join(',')})`);
    }
    if (parts.length === 0) {
      const [delivery_partners, slots] = await Promise.all([listActiveDeliveryPartners(), listSlots()]);
      return { orders: [], next_cursor: null, has_more: false, limit, delivery_partners, slots };
    }
    searchClause = parts.join(',');
  }

  let q = db.from('orders').select('*');
  const statuses = query.tab ? ADMIN_ORDER_TAB_STATUSES[query.tab] : null;
  if (statuses) q = q.in('status', [...statuses]);
  if (query.delivery_date) q = q.eq('delivery_date', query.delivery_date);
  if (query.date_from) q = q.gte('delivery_date', query.date_from);
  if (query.date_to) q = q.lte('delivery_date', query.date_to);
  if (query.slot_id) q = q.eq('slot_id', query.slot_id);
  if (query.partner_id) q = q.eq('assigned_partner_id', query.partner_id);
  if (query.payment_mode) q = q.eq('payment_mode', query.payment_mode);
  if (searchClause) q = q.or(searchClause);
  if (cursor) q = q.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);

  const res = await q
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);
  if (res.error) throw new Error(`Admin orders read failed: ${res.error.message}`);

  const fetched = (res.data ?? []) as OrderRow[];
  const has_more = fetched.length > limit;
  const page = has_more ? fetched.slice(0, limit) : fetched;
  const last = page[page.length - 1];
  const next_cursor = has_more && last ? encodeCursor({ created_at: last.created_at, id: last.id }) : null;

  const orderIds = page.map((o) => o.id);
  const userIds = [...new Set(page.flatMap((o) => [o.user_id, ...(o.assigned_partner_id ? [o.assigned_partner_id] : [])]))];

  const [usersRes, itemsRes, delivery_partners, slots] = await Promise.all([
    userIds.length > 0
      ? db.from('users').select('id, full_name, phone, is_active').in('id', userIds)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length > 0
      ? db.from('order_items').select(ORDER_ITEM_COLUMNS).in('order_id', orderIds)
      : Promise.resolve({ data: [], error: null }),
    listActiveDeliveryPartners(),
    listSlots(),
  ]);
  if (usersRes.error) throw new Error(`Admin orders users read failed: ${usersRes.error.message}`);
  if (itemsRes.error) throw new Error(`Admin orders items read failed: ${itemsRes.error.message}`);

  const userById = new Map((usersRes.data ?? []).map((u) => [u.id, u]));
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const itemsByOrder = new Map<string, Array<Record<string, unknown>>>();
  for (const item of itemsRes.data ?? []) {
    const list = itemsByOrder.get(item.order_id) ?? [];
    list.push({
      id: item.id,
      variant_id: item.variant_id,
      product_name_snapshot: item.product_name_snapshot,
      variant_label_snapshot: item.variant_label_snapshot,
      net_quantity_snapshot: item.net_quantity_snapshot,
      quantity: item.quantity,
      oos_refunded_qty: item.oos_refunded_qty,
      net_quantity: item.quantity - item.oos_refunded_qty,
      unit_price_paise: item.unit_price_paise,
      line_total_paise: item.line_total_paise,
      batch_number_snapshot: item.batch_number_snapshot,
    });
    itemsByOrder.set(item.order_id, list);
  }

  const brief = (id: string | null) => {
    const u = id ? userById.get(id) : undefined;
    return u ? { id: u.id, full_name: u.full_name, phone: u.phone, is_active: u.is_active } : null;
  };

  const orders = page.map((o) => {
    const { pod_storage_path, idempotency_key, ...safe } = o;
    void idempotency_key;
    const customer = userById.get(o.user_id);
    return {
      ...safe,
      customer: customer ? { id: customer.id, full_name: customer.full_name, phone: customer.phone } : null,
      assigned_partner: brief(o.assigned_partner_id),
      slot: slotById.get(o.slot_id) ?? null,
      items: itemsByOrder.get(o.id) ?? [],
      has_pod: Boolean(pod_storage_path),
      gps_review_flagged: (o.pod_gps_distance_m ?? 0) > ADMIN_GPS_REVIEW_THRESHOLD_M,
      has_bill: o.status === 'DELIVERED' && o.invoice_number !== null,
    };
  });

  return { orders, next_cursor, has_more, limit, delivery_partners, slots };
}

async function listSlots() {
  const res = await getAdminClient()
    .from('delivery_slots')
    .select('id, name, slot_type, window_start, window_end, sort_order')
    .eq('is_active', true);
  if (res.error) throw new Error(`Delivery slots read failed: ${res.error.message}`);
  return [...(res.data ?? [])]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map(({ id, name, slot_type, window_start, window_end }) => ({ id, name, slot_type, window_start, window_end }));
}

/* ───────────── Packing summary (100% SQL) ───────────── */

export async function getAdminPackingSummary(input: { delivery_date: string; slot_id: string }) {
  const res = await getAdminClient().rpc('rpc_admin_packing_summary', {
    p_delivery_date: input.delivery_date,
    p_slot_id: input.slot_id,
  });
  if (res.error) throw mapRpcError('admin-orders: packing summary RPC failed', res.error);
  return res.data;
}

/* ───────────── Assign / force reassign ───────────── */

type Assignment = { order_id: string; route_sequence?: number; expected_version?: number };

function snapshotCoords(snapshot: unknown): { lat: number | null; lng: number | null } {
  const s = (snapshot ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return { lat: num(s.lat), lng: num(s.lng) };
}

async function resolveRouteSequences(partnerId: string, assignments: readonly Assignment[]): Promise<Assignment[]> {
  const missing = assignments.filter((a) => a.route_sequence === undefined);
  if (missing.length === 0) return assignments.map((a) => ({ ...a }));

  const db = getAdminClient();
  const [ordersRes, zonesRes] = await Promise.all([
    db
      .from('orders')
      .select('id, address_snapshot, delivery_date, slot_id')
      .in('id', assignments.map((a) => a.order_id)),
    db.from('service_zones').select('id, hub_lat, hub_lng').eq('is_active', true).order('id', { ascending: true }),
  ]);
  if (ordersRes.error) throw new Error(`Assign orders read failed: ${ordersRes.error.message}`);
  if (zonesRes.error) throw new Error(`Assign hub read failed: ${zonesRes.error.message}`);

  const zones = (zonesRes.data ?? []).filter((z) => Number.isFinite(z.hub_lat) && Number.isFinite(z.hub_lng));
  const defaultZone = zones[0];
  if (!defaultZone) {
    throw new HttpError(
      409,
      'NO_ACTIVE_SERVICE_ZONE',
      'No active service zone Hub Pin is configured for automatic route sequencing.',
    );
  }
  const zoneFor = (snapshot: unknown) => {
    const zid = ((snapshot ?? {}) as Record<string, unknown>).service_zone_id;
    return (typeof zid === 'string' ? zones.find((z) => z.id === zid) : undefined) ?? defaultZone;
  };

  const orderById = new Map((ordersRes.data ?? []).map((o) => [o.id, o]));
  const groups = new Map<string, { date: string; slot: string; ids: string[]; explicit: number[] }>();
  for (const a of assignments) {
    const o = orderById.get(a.order_id);
    if (!o) continue;
    const key = `${o.delivery_date}::${o.slot_id}`;
    const g = groups.get(key) ?? { date: o.delivery_date, slot: o.slot_id, ids: [], explicit: [] };
    if (a.route_sequence === undefined) g.ids.push(a.order_id);
    else g.explicit.push(a.route_sequence);
    groups.set(key, g);
  }

  const inBatch = new Set(assignments.map((a) => a.order_id));
  const computed = new Map<string, number>();
  for (const g of groups.values()) {
    if (g.ids.length === 0) continue;
    const existingRes = await db
      .from('orders')
      .select('id, route_sequence')
      .eq('assigned_partner_id', partnerId)
      .eq('delivery_date', g.date)
      .eq('slot_id', g.slot)
      .in('status', ['ASSIGNED', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    if (existingRes.error) throw new Error(`Assign existing route read failed: ${existingRes.error.message}`);
    const existing = (existingRes.data ?? []).filter((r) => !inBatch.has(r.id));
    const taken = new Set<number>(g.explicit);
    let maxExistingSeq = 0;
    for (const r of existing) {
      if (typeof r.route_sequence !== 'number') continue;
      taken.add(r.route_sequence);
      if (r.route_sequence > maxExistingSeq) maxExistingSeq = r.route_sequence;
    }
    const firstId = g.ids[0];
    const hubZone = zoneFor(firstId ? orderById.get(firstId)?.address_snapshot : null);
    const stops = g.ids.map((id) => ({ id, ...snapshotCoords(orderById.get(id)?.address_snapshot) }));
    const ordered = computeNearestNeighborRoute({ lat: hubZone.hub_lat, lng: hubZone.hub_lng }, stops)
      .sort((x, y) => x.route_sequence - y.route_sequence)
      .map((s) => s.id);
    let next = maxExistingSeq + 1;
    for (const id of ordered) {
      while (taken.has(next)) next += 1;
      computed.set(id, next);
      taken.add(next);
      next += 1;
    }
  }
  return assignments.map((a) =>
    a.route_sequence !== undefined || !computed.has(a.order_id)
      ? { ...a }
      : { ...a, route_sequence: computed.get(a.order_id) },
  );
}

export async function assignOrdersToPartner(
  actorId: string,
  input: BulkAssignOrdersInput,
  ipAddress?: string | null,
) {
  const assignments = await resolveRouteSequences(input.partner_id, input.assignments);
  const res = await getAdminClient().rpc('rpc_assign_or_reassign_orders', {
    p_actor_user_id: actorId,
    p_partner_id: input.partner_id,
    p_assignments: assignments,
    p_force_reassign: false,
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (res.error) throw mapRpcError('admin-orders: assign RPC failed', res.error);
  return res.data;
}

export async function forceReassignOrder(
  actorId: string,
  input: ForceReassignOrderInput,
  ipAddress?: string | null,
) {
  if (input.force_reassign !== true || !(input.expected_version >= 1)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'force_reassign and expected_version are required.');
  }
  const assignment: Assignment = {
    order_id: input.order_id,
    expected_version: input.expected_version,
    ...(input.route_sequence !== undefined ? { route_sequence: input.route_sequence } : {}),
  };
  const res = await getAdminClient().rpc('rpc_assign_or_reassign_orders', {
    p_actor_user_id: actorId,
    p_partner_id: input.partner_id,
    p_assignments: [assignment],
    p_force_reassign: true,
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (res.error) throw mapRpcError('admin-orders: force reassign RPC failed', res.error);
  return res.data;
}
