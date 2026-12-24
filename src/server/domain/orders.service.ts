import 'server-only';
import { decodeWalletCursor, encodeWalletCursor } from '@/server/domain/wallet.service';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { Database } from '@/shared/types/database.types';

type OrderRow = Database['public']['Tables']['orders']['Row'];
type OrderItemRow = Database['public']['Tables']['order_items']['Row'];
type LegalProfileRow = Database['public']['Tables']['store_legal_profiles']['Row'];
type SlotRow = Database['public']['Tables']['delivery_slots']['Row'];

export const POD_BUCKET = 'pod-photos';
export const POD_SIGNED_URL_TTL_SECONDS = 300;
export const PLACE_OF_SUPPLY = '36-Telangana';

export type BillableOrderItem<T extends { quantity: number; oos_refunded_qty: number }> = T & { net_quantity: number };

export interface OrderActor {
  userId: string;
  role: string;
}

export function normalizePodObjectPath(storagePath: string): string {
  const trimmed = storagePath.replace(/^\/+/, '');
  return trimmed.startsWith(`${POD_BUCKET}/`) ? trimmed.slice(POD_BUCKET.length + 1).replace(/^\/+/, '') : trimmed;
}

export function filterBillableOrderItems<T extends { quantity: number; oos_refunded_qty: number }>(
  items: readonly T[],
): BillableOrderItem<T>[] {
  return items
    .map((item) => ({ ...item, net_quantity: item.quantity - item.oos_refunded_qty }))
    .filter((item) => item.net_quantity > 0);
}

function withNetQuantity<T extends { quantity: number; oos_refunded_qty: number }>(items: readonly T[]) {
  return items.map((item) => ({ ...item, net_quantity: item.quantity - item.oos_refunded_qty }));
}

const LIST_COLUMNS =
  'id, order_number, invoice_number, order_type, source, delivery_date, delivered_at, created_at, status, payment_mode, payment_status, handover_mode, subtotal_paise, delivery_fee_paise, exempt_total_paise, taxable_total_paise, cgst_total_paise, sgst_total_paise, total_amount_paise, address_snapshot, slot_id, pod_storage_path, pod_purged_at';

export async function listCustomerOrders(userId: string, options: { limit?: number; cursor?: string } = {}) {
  const limit = options.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'limit must be between 1 and 100.');
  }
  const decoded = options.cursor ? decodeWalletCursor(options.cursor) : null;
  const db = getAdminClient();

  let query = db.from('orders').select(LIST_COLUMNS).eq('user_id', userId);
  if (decoded) {
    query = query.or(
      `created_at.lt.${decoded.createdAt},and(created_at.eq.${decoded.createdAt},id.lt.${decoded.id})`,
    );
  }
  const res = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);
  if (res.error) throw new Error(`Orders read failed: ${res.error.message}`);

  const rows = (res.data ?? []) as unknown as Array<
    Omit<OrderRow, 'assigned_partner_id' | 'route_sequence' | 'cod_settlement_id' | 'pod_gps_distance_m'>
  >;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? encodeWalletCursor(last.created_at, last.id) : null;

  const orderIds = page.map((o) => o.id);
  const slotIds = [...new Set(page.map((o) => o.slot_id))];
  const itemsByOrder = new Map<string, OrderItemRow[]>();
  const slotsById = new Map<string, Pick<SlotRow, 'id' | 'name' | 'slot_type' | 'window_start' | 'window_end' | 'is_express'>>();

  if (orderIds.length > 0) {
    const [itemsRes, slotsRes] = await Promise.all([
      db.from('order_items').select('*').in('order_id', orderIds),
      db.from('delivery_slots').select('id, name, slot_type, window_start, window_end, is_express').in('id', slotIds),
    ]);
    if (itemsRes.error) throw new Error(`Order items read failed: ${itemsRes.error.message}`);
    if (slotsRes.error) throw new Error(`Delivery slots read failed: ${slotsRes.error.message}`);
    for (const item of itemsRes.data ?? []) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push(item);
      itemsByOrder.set(item.order_id, list);
    }
    for (const slot of slotsRes.data ?? []) slotsById.set(slot.id, slot);
  }

  const orders = page.map((o) => {
    /* eslint-disable @typescript-eslint/no-unused-vars -- omitted columns are intentionally dropped from the response */
    const {
      slot_id,
      pod_storage_path,
      pod_purged_at,
      assigned_partner_id: _partner,
      route_sequence: _route,
      cod_settlement_id: _cod,
      pod_gps_distance_m: _gps,
      ...rest
    } = o as typeof o & Partial<Pick<OrderRow, 'assigned_partner_id' | 'route_sequence' | 'cod_settlement_id' | 'pod_gps_distance_m'>>;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    return {
      ...rest,
      slot: slotsById.get(slot_id) ?? null,
      items: withNetQuantity(itemsByOrder.get(o.id) ?? []),
      has_bill: o.status === 'DELIVERED' && o.invoice_number !== null,
      has_pod: Boolean(pod_storage_path) && pod_purged_at === null,
      pod_purged: Boolean(pod_purged_at),
    };
  });

  return { orders, next_cursor: nextCursor };
}

async function fetchActorOrder(actor: OrderActor, orderId: string): Promise<OrderRow> {
  let query = getAdminClient().from('orders').select('*').eq('id', orderId);
  if (actor.role === 'CUSTOMER') query = query.eq('user_id', actor.userId);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`Order read failed: ${error.message}`);
  if (!data) throw new HttpError(404, 'NOT_FOUND', 'Order not found.');
  return data;
}

export async function getOrderBillOfSupply(actor: OrderActor, orderId: string) {
  const order = await fetchActorOrder(actor, orderId);
  if (order.status !== 'DELIVERED' || !order.invoice_number) {
    throw new HttpError(409, 'BILL_NOT_AVAILABLE', 'Bill of Supply is available only after delivery is completed.');
  }
  if (order.store_legal_profile_id === null || order.store_legal_profile_id === undefined) {
    throw new Error(`Delivered order ${order.id} is missing store_legal_profile_id`);
  }
  const db = getAdminClient();
  const [profileRes, itemsRes] = await Promise.all([
    db
      .from('store_legal_profiles')
      .select('id, legal_name, trade_name, gstin, fssai_number, address_text, state_code, effective_from')
      .eq('id', order.store_legal_profile_id)
      .maybeSingle(),
    db.from('order_items').select('*').eq('order_id', order.id),
  ]);
  if (profileRes.error) throw new Error(`Legal profile read failed: ${profileRes.error.message}`);
  if (itemsRes.error) throw new Error(`Order items read failed: ${itemsRes.error.message}`);
  const profile = profileRes.data as Omit<LegalProfileRow, 'created_by'> | null;
  if (!profile) throw new Error(`Frozen legal profile ${order.store_legal_profile_id} missing for order ${order.id}`);

  return {
    bill: {
      order_id: order.id,
      order_number: order.order_number,
      invoice_number: order.invoice_number,
      delivery_date: order.delivery_date,
      delivered_at: order.delivered_at,
      place_of_supply: PLACE_OF_SUPPLY,
      payment_mode: order.payment_mode,
      payment_status: order.payment_status,
      handover_mode: order.handover_mode,
      address_snapshot: order.address_snapshot,
      legal_profile: profile,
      items: filterBillableOrderItems(itemsRes.data ?? []),
      subtotal_paise: order.subtotal_paise,
      delivery_fee_paise: order.delivery_fee_paise,
      exempt_total_paise: order.exempt_total_paise,
      taxable_total_paise: order.taxable_total_paise,
      cgst_total_paise: order.cgst_total_paise,
      sgst_total_paise: order.sgst_total_paise,
      total_amount_paise: order.total_amount_paise,
    },
  };
}

export async function getOrderPodSignedUrl(actor: OrderActor, orderId: string) {
  const order = await fetchActorOrder(actor, orderId);
  if (order.pod_purged_at !== null) {
    throw new HttpError(
      410,
      'POD_PURGED',
      'Proof of Delivery photo is no longer available after the 30-day retention period.',
    );
  }
  if (!order.pod_storage_path) {
    throw new HttpError(404, 'POD_NOT_FOUND', 'Proof of Delivery photo is not available for this order.');
  }
  const { data, error } = await getAdminClient()
    .storage.from(POD_BUCKET)
    .createSignedUrl(normalizePodObjectPath(order.pod_storage_path), POD_SIGNED_URL_TTL_SECONDS);
  if (error || !data?.signedUrl) {
    logError('orders: POD signed URL failed', { orderId: order.id, err: error });
    throw new HttpError(502, 'STORAGE_ERROR', 'Unable to generate Proof of Delivery link right now.');
  }
  return {
    order_id: order.id,
    signed_url: data.signedUrl,
    expires_in_seconds: POD_SIGNED_URL_TTL_SECONDS,
    pod_uploaded_at: order.pod_uploaded_at,
    pod_source: order.pod_source,
  };
}
