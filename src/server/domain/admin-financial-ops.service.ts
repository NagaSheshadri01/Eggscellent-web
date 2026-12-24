import 'server-only';
import { z } from 'zod';
import { assertServiceableCoordinates } from '@/server/domain/geo.service';
import { HttpError } from '@/server/http/errors';
import { filterBillableOrderItems, normalizePodObjectPath } from '@/server/domain/orders.service';
import { logError, logWarn } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import { istDateSchema, uuidSchema } from '@/shared/schemas/commerce';
import type {
  AdminCancelOrderInput,
  AdminOosInput,
  ManualOrderInput,
  ManualWalletAdjustInput,
  ResolveDisputeInput,
} from '@/shared/schemas/ops';
import { normalizeIndianPhone } from '@/shared/utils/phone';

const RPC_STATUS: Record<string, number> = {
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  ALREADY_DELIVERED: 409,
  STALE_ORDER_VERSION: 409,
  INVALID_ORDER_STATE: 409,
  OUT_OF_STOCK: 409,
  OUT_OF_SERVICE_AREA: 422,
  INSUFFICIENT_WALLET_BALANCE: 402,
  ACCOUNT_DELETION_PENDING: 409,
  VALIDATION_ERROR: 400,
  CONFLICT: 409,
};

const RPC_MESSAGE: Record<string, string> = {
  FORBIDDEN: 'You do not have access to this action.',
  NOT_FOUND: 'The requested record was not found.',
  ALREADY_DELIVERED: 'This order is already delivered.',
  STALE_ORDER_VERSION: 'The order changed since you loaded it. Refresh and retry.',
  INVALID_ORDER_STATE: 'The order cannot be updated in its current state.',
  OUT_OF_STOCK: 'One or more items are out of stock.',
  OUT_OF_SERVICE_AREA: 'This location is outside our current service coverage.',
  INSUFFICIENT_WALLET_BALANCE: 'Insufficient wallet balance for this debit.',
  ACCOUNT_DELETION_PENDING: 'This account has a pending deletion request.',
  VALIDATION_ERROR: 'Request validation failed.',
  CONFLICT: 'The request conflicts with the current state.',
};

export function mapAdminFinancialRpcError(error: { message?: string } | null | undefined): HttpError {
  const message = error?.message ?? '';
  const token = /^([A-Z_]+):/.exec(message)?.[1];
  const status = token ? RPC_STATUS[token] : undefined;
  if (token && status !== undefined) {
    return new HttpError(status, token, RPC_MESSAGE[token] ?? 'Request failed.');
  }
  logError('admin financial RPC failed', error);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
}

const ACTIVE_ORDER_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'ASSIGNED', 'OUT_FOR_DELIVERY'] as const;
const CUSTOMER_COLUMNS = 'id, full_name, phone, role, is_active, cod_blocked, deletion_requested_at, anonymized_at';

function omitOrderId<T extends { order_id: unknown }>(item: T): Omit<T, 'order_id'> {
  const { order_id, ...rest } = item;
  void order_id;
  return rest;
}

const invalid = (message: string): HttpError => new HttpError(400, 'VALIDATION_ERROR', message);

function canonicalPhone(raw: string): string {
  const phone = normalizeIndianPhone(raw.trim());
  if (phone === null) throw invalid('Enter a valid +91 mobile number.');
  return phone;
}

async function findActiveOrders(userId: string, deliveryDate: string, slotId: string) {
  const res = await getAdminClient()
    .from('orders')
    .select('id, order_number, status, payment_mode, total_amount_paise, created_at')
    .eq('user_id', userId)
    .eq('delivery_date', deliveryDate)
    .eq('slot_id', slotId)
    .in('status', [...ACTIVE_ORDER_STATUSES]);
  if (res.error) throw mapAdminFinancialRpcError(res.error);
  return res.data ?? [];
}

async function findCustomerByPhone(phone: string) {
  const res = await getAdminClient().from('users').select(CUSTOMER_COLUMNS).eq('phone', phone).maybeSingle();
  if (res.error) throw mapAdminFinancialRpcError(res.error);
  return res.data;
}

/* ───────────── Manual order ───────────── */

export async function lookupManualOrderCustomer(query: { phone: string; delivery_date?: string; slot_id?: string }) {
  const phone = canonicalPhone(query.phone);
  const deliveryDate = query.delivery_date === undefined ? undefined : istDateSchema.safeParse(query.delivery_date);
  const slotId = query.slot_id === undefined ? undefined : uuidSchema.safeParse(query.slot_id);
  if (deliveryDate && !deliveryDate.success) throw invalid('delivery_date is invalid.');
  if (slotId && !slotId.success) throw invalid('slot_id is invalid.');

  const customer = await findCustomerByPhone(phone);
  if (!customer) return { phone, customer: null, addresses: [], duplicate_orders: [], has_duplicate: false };

  const addrRes = await getAdminClient()
    .from('addresses')
    .select('id, tag, recipient_name, flat_floor, building_street, landmark, pincode, lat, lng, distance_km, is_default, is_serviceable, service_zone_id')
    .eq('user_id', customer.id)
    .eq('is_deleted', false)
    .order('is_default', { ascending: false })
    .order('updated_at', { ascending: false });
  if (addrRes.error) throw mapAdminFinancialRpcError(addrRes.error);

  const duplicate_orders =
    deliveryDate?.success && slotId?.success ? await findActiveOrders(customer.id, deliveryDate.data, slotId.data) : [];

  return {
    phone,
    customer,
    addresses: addrRes.data ?? [],
    duplicate_orders,
    has_duplicate: duplicate_orders.length > 0,
  };
}

interface ResolvedAddress {
  snapshot: Record<string, unknown>;
  distanceKm: number;
}

async function resolveManualAddress(input: ManualOrderInput, phone: string, userId: string | null): Promise<ResolvedAddress> {
  if (input.address_id !== undefined) {
    const res = await getAdminClient()
      .from('addresses')
      .select('id, user_id, tag, recipient_name, flat_floor, building_street, landmark, pincode, lat, lng, distance_km, is_serviceable, service_zone_id')
      .eq('id', input.address_id)
      .eq('is_deleted', false)
      .maybeSingle();
    if (res.error) throw mapAdminFinancialRpcError(res.error);
    const addr = res.data;
    if (!addr || userId === null || addr.user_id !== userId) throw new HttpError(404, 'NOT_FOUND', 'Address not found.');
    if (addr.is_serviceable !== true) {
      throw new HttpError(422, 'OUT_OF_SERVICE_AREA', RPC_MESSAGE.OUT_OF_SERVICE_AREA ?? 'Out of service area.');
    }
    return {
      distanceKm: addr.distance_km,
      snapshot: {
        address_id: addr.id,
        tag: addr.tag,
        recipient_name: addr.recipient_name,
        phone,
        flat_floor: addr.flat_floor,
        building_street: addr.building_street,
        landmark: addr.landmark,
        city: 'Hyderabad',
        pincode: addr.pincode,
        state: 'Telangana',
        state_code: '36',
        lat: addr.lat,
        lng: addr.lng,
        distance_km: addr.distance_km,
        service_zone_id: addr.service_zone_id,
      },
    };
  }
  const { lat, lng, flat_floor, building_street, pincode } = input;
  if (lat === undefined || lng === undefined || flat_floor === undefined || building_street === undefined || pincode === undefined) {
    throw invalid('A saved address_id or a complete inline address is required.');
  }
  const zone = await assertServiceableCoordinates(lat, lng);
  return {
    distanceKm: zone.distanceKm,
    snapshot: {
      tag: 'OTHER',
      recipient_name: input.full_name ?? '',
      phone,
      flat_floor,
      building_street,
      landmark: input.landmark ?? null,
      city: 'Hyderabad',
      pincode,
      state: 'Telangana',
      state_code: '36',
      lat,
      lng,
      distance_km: zone.distanceKm,
      service_zone_id: zone.serviceZoneId,
    },
  };
}

export async function createAdminManualOrder(
  actor: { userId: string; role: 'OPERATIONS_STAFF' | 'SUPER_ADMIN' },
  input: ManualOrderInput,
  ipAddress?: string | null,
) {
  if (actor.role === 'OPERATIONS_STAFF' && (input.payment_mode !== 'COD' || input.waive_delivery_fee === true)) {
    throw new HttpError(403, 'FORBIDDEN', 'Only Super Admin may create PAID_OFFLINE orders or waive delivery fees.');
  }
  const phone = canonicalPhone(input.phone);
  const existing = await findCustomerByPhone(phone);
  const address = await resolveManualAddress(input, phone, existing?.id ?? null);

  const existingOrders = existing ? await findActiveOrders(existing.id, input.delivery_date, input.slot_id) : [];
  const duplicate_warning = {
    has_duplicate: existingOrders.length > 0,
    existing_order_numbers: existingOrders.map((o) => o.order_number),
  };

  const { data, error } = await getAdminClient().rpc('rpc_admin_create_manual_order', {
    p_actor_user_id: actor.userId,
    p_customer_phone: phone,
    p_customer_name: input.full_name ?? '',
    p_items: input.items,
    p_address_snapshot: address.snapshot as never,
    p_distance_km: address.distanceKm,
    p_slot_id: input.slot_id,
    p_delivery_date: input.delivery_date,
    p_handover_mode: input.handover_mode,
    p_payment_mode: input.payment_mode,
    p_idempotency_key: input.idempotency_key,
    p_waive_delivery_fee: input.waive_delivery_fee,
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapAdminFinancialRpcError(error);
  return { order: data, duplicate_warning };
}

/* ───────────── OOS / cancel / dispute ───────────── */

async function assertExpectedVersion(orderId: string, expected: number | undefined): Promise<void> {
  if (expected === undefined) return;
  const res = await getAdminClient().from('orders').select('version').eq('id', orderId).maybeSingle();
  if (res.error) throw mapAdminFinancialRpcError(res.error);
  if (!res.data) throw new HttpError(404, 'NOT_FOUND', RPC_MESSAGE.NOT_FOUND ?? 'Not found.');
  if (res.data.version !== expected) {
    throw new HttpError(409, 'STALE_ORDER_VERSION', RPC_MESSAGE.STALE_ORDER_VERSION ?? 'Stale order.');
  }
}

export async function markAdminOrderOos(actorId: string, orderId: string, input: AdminOosInput, ipAddress?: string | null) {
  await assertExpectedVersion(orderId, input.expected_version);
  const { data, error } = await getAdminClient().rpc('rpc_admin_mark_order_oos', {
    p_actor_user_id: actorId,
    p_order_id: orderId,
    p_oos_items: input.items,
    p_reason: input.reason,
    p_idempotency_key: input.idempotency_key,
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapAdminFinancialRpcError(error);
  return data;
}

export async function cancelAdminOrder(actorId: string, orderId: string, input: AdminCancelOrderInput, ipAddress?: string | null) {
  await assertExpectedVersion(orderId, input.expected_version);
  const { data, error } = await getAdminClient().rpc('rpc_admin_cancel_order', {
    p_actor_user_id: actorId,
    p_order_id: orderId,
    p_reason: input.reason,
    p_restore_stock: input.restore_stock,
    p_idempotency_key: input.idempotency_key,
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapAdminFinancialRpcError(error);
  return data;
}

export async function resolveAdminDispute(actorId: string, orderId: string, input: ResolveDisputeInput, ipAddress?: string | null) {
  const { data, error } = await getAdminClient().rpc('rpc_resolve_dispute', {
    p_actor_user_id: actorId,
    p_order_id: orderId,
    p_deduction_paise: input.deduction_paise,
    p_note: input.note,
    p_idempotency_key: input.idempotency_key,
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapAdminFinancialRpcError(error);
  return data;
}

/* ───────────── Wallet ───────────── */

export async function adjustAdminCustomerWallet(actorId: string, input: ManualWalletAdjustInput, ipAddress?: string | null) {
  const { data, error } = await getAdminClient().rpc('rpc_admin_adjust_wallet', {
    p_actor_user_id: actorId,
    p_target_user_id: input.user_id,
    p_direction: input.direction,
    p_amount_paise: input.amount_paise,
    p_reason: input.reason,
    p_idempotency_key: input.idempotency_key,
    ...(input.external_ref ? { p_external_ref: input.external_ref } : {}),
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapAdminFinancialRpcError(error);
  return data;
}

export async function getAdminCustomerWalletAudit(query: { user_id?: string; phone?: string; limit?: number }) {
  if ((query.user_id === undefined) === (query.phone === undefined)) {
    throw invalid('Provide exactly one of user_id or phone.');
  }
  const db = getAdminClient();
  let customer: Awaited<ReturnType<typeof findCustomerByPhone>>;
  if (query.phone !== undefined) {
    customer = await findCustomerByPhone(canonicalPhone(query.phone));
  } else {
    const id = uuidSchema.safeParse(query.user_id);
    if (!id.success) throw invalid('user_id is invalid.');
    const res = await db.from('users').select(CUSTOMER_COLUMNS).eq('id', id.data).maybeSingle();
    if (res.error) throw mapAdminFinancialRpcError(res.error);
    customer = res.data;
  }
  if (!customer) throw new HttpError(404, 'NOT_FOUND', RPC_MESSAGE.NOT_FOUND ?? 'Not found.');

  const limit = Math.min(Math.max(Math.trunc(query.limit ?? 25), 1), 100);
  const [walletRes, txnRes] = await Promise.all([
    db.from('wallets').select('user_id, available_balance_paise, locked_balance_paise, updated_at').eq('user_id', customer.id).maybeSingle(),
    db
      .from('wallet_transactions')
      .select('id, txn_type, amount_paise, available_after_paise, locked_after_paise, order_id, reason, external_ref, actor_user_id, created_at')
      .eq('user_id', customer.id)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit),
  ]);
  if (walletRes.error) throw mapAdminFinancialRpcError(walletRes.error);
  if (txnRes.error) throw mapAdminFinancialRpcError(txnRes.error);
  return { customer, wallet: walletRes.data, transactions: txnRes.data ?? [] };
}

export const manualLookupQuerySchema = z.strictObject({
  phone: z.string().trim().min(1).max(20),
  delivery_date: z.string().optional(),
  slot_id: z.string().optional(),
});

const limitSchema = z.coerce.number().int().min(1).max(100).default(25);

export const adminDisputesQuerySchema = z.strictObject({ limit: limitSchema });

export const adminWalletAuditQuerySchema = z
  .strictObject({
    user_id: uuidSchema.optional(),
    phone: z.string().trim().min(1).max(20).optional(),
    limit: limitSchema,
  })
  .refine((q) => (q.user_id === undefined) !== (q.phone === undefined), {
    message: 'Provide exactly one of user_id or phone.',
  });

/* ───────────── Dispute queue ───────────── */

const DISPUTE_POD_TTL_SECONDS = 300;
const POD_GPS_REVIEW_THRESHOLD_M = 250;
const PERSON_COLUMNS = 'id, full_name, phone';
const DISPUTE_ORDER_COLUMNS =
  'id, order_number, user_id, assigned_partner_id, slot_id, delivery_date, status, payment_mode, payment_status, total_amount_paise, locked_amount_paise, pod_storage_path, pod_purged_at, pod_uploaded_at, pod_source, pod_gps_distance_m, failure_fault, failure_reason, updated_at';
const DISPUTE_ITEM_COLUMNS =
  'id, order_id, variant_id, product_name_snapshot, variant_label_snapshot, quantity, oos_refunded_qty, unit_price_paise, line_total_paise';

export async function listAdminDisputes(query: { limit?: number }) {
  const limit = Math.min(Math.max(Math.trunc(query.limit ?? 25), 1), 100);
  const db = getAdminClient();
  const orderRes = await db
    .from('orders')
    .select(DISPUTE_ORDER_COLUMNS)
    .eq('status', 'DISPUTED_HOLD')
    .order('updated_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(limit);
  if (orderRes.error) throw mapAdminFinancialRpcError(orderRes.error);
  const orders = orderRes.data ?? [];
  if (orders.length === 0) return { disputes: [], count: 0, limit };

  const ids = orders.map((o) => o.id);
  const personIds = [...new Set(orders.flatMap((o) => [o.user_id, o.assigned_partner_id]).filter((x): x is string => !!x))];
  const slotIds = [...new Set(orders.map((o) => o.slot_id))];
  const [peopleRes, slotRes, itemRes] = await Promise.all([
    db.from('users').select(PERSON_COLUMNS).in('id', personIds),
    db.from('delivery_slots').select('id, name, slot_type, window_start, window_end').in('id', slotIds),
    db.from('order_items').select(DISPUTE_ITEM_COLUMNS).in('order_id', ids),
  ]);
  if (peopleRes.error) throw mapAdminFinancialRpcError(peopleRes.error);
  if (slotRes.error) throw mapAdminFinancialRpcError(slotRes.error);
  if (itemRes.error) throw mapAdminFinancialRpcError(itemRes.error);
  const people = new Map((peopleRes.data ?? []).map((u) => [u.id, u]));
  const slots = new Map((slotRes.data ?? []).map((sl) => [sl.id, sl]));
  const items = itemRes.data ?? [];

  const disputes = await Promise.all(
    orders.map(async (row) => {
      let pod_signed_url: string | null = null;
      if (row.pod_storage_path !== null && row.pod_purged_at === null) {
        try {
          const signed = await db.storage
            .from('pod-photos')
            .createSignedUrl(normalizePodObjectPath(row.pod_storage_path), DISPUTE_POD_TTL_SECONDS);
          if (signed.error || !signed.data?.signedUrl) {
            logWarn('admin disputes: POD signing failed', { orderId: row.id, err: signed.error });
          } else {
            pod_signed_url = signed.data.signedUrl;
          }
        } catch (err) {
          logWarn('admin disputes: POD signing threw', { orderId: row.id, err });
        }
      }
      return {
        id: row.id,
        order_number: row.order_number,
        delivery_date: row.delivery_date,
        status: row.status,
        payment_mode: row.payment_mode,
        payment_status: row.payment_status,
        total_amount_paise: row.total_amount_paise,
        locked_amount_paise: row.locked_amount_paise,
        customer: people.get(row.user_id) ?? null,
        partner: row.assigned_partner_id ? (people.get(row.assigned_partner_id) ?? null) : null,
        slot: slots.get(row.slot_id) ?? null,
        items: filterBillableOrderItems(items.filter((i) => i.order_id === row.id).map((i) => omitOrderId(i))),
        has_pod: Boolean(row.pod_storage_path),
        pod_purged: Boolean(row.pod_purged_at),
        pod_signed_url,
        pod_uploaded_at: row.pod_uploaded_at,
        pod_source: row.pod_source,
        pod_gps_distance_m: row.pod_gps_distance_m,
        gps_review_flagged: (row.pod_gps_distance_m ?? 0) > POD_GPS_REVIEW_THRESHOLD_M,
        failure_fault: row.failure_fault,
        failure_reason: row.failure_reason,
        updated_at: row.updated_at,
      };
    }),
  );
  return { disputes, count: disputes.length, limit };
}
