import 'server-only';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getPaymentGateway, isStubPaymentAllowed } from '@/server/integrations/payment.adapter';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { CartQuoteInput, OneTimeCheckoutInput } from '@/shared/schemas/commerce';
import type { Database, Json } from '@/shared/types/database.types';
import { addIstDays, formatIstDate } from '@/shared/utils/istTime';

type OrderRow = Database['public']['Tables']['orders']['Row'];

export interface PgCheckout {
  provider: string;
  pg_order_id: string;
  amount_paise: number;
  currency: 'INR';
  expires_at: string | null;
}

export interface OneTimeCheckoutResult {
  order: OrderRow;
  pg_checkout: PgCheckout | null;
  idempotent_replay: boolean;
}

interface RpcErrorShape {
  message?: string;
}

const RPC_ERROR_MAP: Record<string, { status: number; code: string; message: string; details?: Record<string, unknown> }> = {
  VALIDATION_ERROR: { status: 400, code: 'VALIDATION_ERROR', message: 'The order details are not valid. Please review your cart, date and slot.' },
  OUT_OF_STOCK: { status: 409, code: 'OUT_OF_STOCK', message: 'One or more items are out of stock.' },
  COD_BLOCKED: { status: 403, code: 'COD_BLOCKED', message: 'Cash on Delivery is not available for this account.' },
  COD_LIMIT_REACHED: { status: 409, code: 'COD_LIMIT_REACHED', message: 'You have reached the maximum number of open COD orders.' },
  COD_MAX_EXCEEDED: { status: 422, code: 'COD_MAX_EXCEEDED', message: 'This order exceeds the maximum Cash on Delivery amount.' },
  RATE_LIMITED: { status: 429, code: 'RATE_LIMITED', message: 'Please wait a moment before placing another COD order.', details: { reason: 'COD_COOLDOWN' } },
  PENDING_PG_LIMIT: { status: 409, code: 'PENDING_PG_LIMIT', message: 'You have too many unpaid online orders. Complete or wait for them to expire.' },
  INSUFFICIENT_WALLET_BALANCE: { status: 402, code: 'INSUFFICIENT_WALLET_BALANCE', message: 'Your wallet balance is not enough for this order.' },
  OUT_OF_SERVICE_AREA: { status: 422, code: 'OUT_OF_SERVICE_AREA', message: 'This address is outside our delivery area.' },
  CUTOFF_PASSED: { status: 423, code: 'CUTOFF_PASSED', message: 'The cutoff time for this delivery slot has passed.' },
  ACCOUNT_DELETION_PENDING: { status: 409, code: 'ACCOUNT_DELETION_PENDING', message: 'Cancel your account deletion request before placing orders.' },
  NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: 'Not found.' },
  FORBIDDEN: { status: 403, code: 'FORBIDDEN', message: 'You do not have access to this resource.' },
};

/** Maps a PostgREST/SQL RPC error to a safe HttpError; unknown errors are returned as plain Errors (500). */
export function mapCheckoutRpcError(err: RpcErrorShape | Error | null | undefined): Error {
  const message = err?.message ?? '';
  const token = /^([A-Z_]+):/.exec(message)?.[1];
  const mapped = token ? RPC_ERROR_MAP[token] : undefined;
  if (mapped) {
    return new HttpError(mapped.status, mapped.code, mapped.message, mapped.details ? { details: mapped.details } : {});
  }
  return new Error(`Checkout RPC failed: ${message}`);
}

function notFound(): HttpError {
  return new HttpError(404, 'NOT_FOUND', 'Not found.');
}

async function loadOwnedAddress(userId: string, addressId: string) {
  const { data, error } = await getAdminClient()
    .from('addresses')
    .select('id, is_serviceable, distance_km')
    .eq('id', addressId)
    .eq('user_id', userId)
    .eq('is_deleted', false)
    .maybeSingle();
  if (error) throw new Error(`Address lookup failed: ${error.message}`);
  if (!data) throw notFound();
  return data;
}

function itemsJson(input: CartQuoteInput | OneTimeCheckoutInput): Json {
  return input.items.map((item) => ({ variant_id: item.variant_id, quantity: item.quantity }));
}

export async function listActiveDeliverySlots() {
  const db = getAdminClient();
  const [slotsRes, scheduleRes] = await Promise.all([
    db
      .from('delivery_slots')
      .select('id, name, slot_type, window_start, window_end, cutoff_time, is_express, express_modifier_type, express_modifier_paise, sort_order')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('window_start', { ascending: true }),
    db.from('automation_schedules').select('run_time_ist').eq('job_key', 'MORNING_CUTOFF').maybeSingle(),
  ]);
  if (slotsRes.error) throw new Error(`Slot list failed: ${slotsRes.error.message}`);
  if (scheduleRes.error) throw new Error(`Schedule read failed: ${scheduleRes.error.message}`);
  const today = formatIstDate();
  return {
    slots: slotsRes.data ?? [],
    morning_cutoff_ist: scheduleRes.data?.run_time_ist ?? null,
    today_ist: today,
    max_delivery_date_ist: addIstDays(today, 7),
  };
}

async function runQuote(input: CartQuoteInput | OneTimeCheckoutInput, distanceKm: number): Promise<Json> {
  const { data, error } = await getAdminClient().rpc('rpc_calculate_order_quote', {
    p_items: itemsJson(input),
    p_distance_km: distanceKm,
    p_slot_id: input.slot_id,
    p_fee_scope: 'ONE_TIME',
  });
  if (error) throw mapCheckoutRpcError(error);
  return data;
}

export async function calculateCustomerCartQuote(userId: string, input: CartQuoteInput): Promise<Json> {
  const address = await loadOwnedAddress(userId, input.address_id);
  if (address.is_serviceable === false || address.distance_km === null) {
    throw new HttpError(422, 'OUT_OF_SERVICE_AREA', 'This address is outside our delivery area.');
  }
  return runQuote(input, address.distance_km);
}

function pgCheckoutFor(order: OrderRow, pgOrderId: string): PgCheckout {
  return {
    provider: getPaymentGateway().providerName,
    pg_order_id: pgOrderId,
    amount_paise: order.total_amount_paise,
    currency: 'INR',
    expires_at: order.expires_at,
  };
}

export async function executeOneTimeCheckout(
  userId: string,
  input: OneTimeCheckoutInput,
): Promise<OneTimeCheckoutResult> {
  const db = getAdminClient();

  const userRes = await db
    .from('users')
    .select('deletion_requested_at, anonymized_at')
    .eq('id', userId)
    .maybeSingle();
  if (userRes.error) throw new Error(`Profile read failed: ${userRes.error.message}`);
  if (!userRes.data) throw notFound();
  if (userRes.data.deletion_requested_at !== null || userRes.data.anonymized_at !== null) {
    throw new HttpError(409, 'ACCOUNT_DELETION_PENDING', RPC_ERROR_MAP.ACCOUNT_DELETION_PENDING!.message);
  }

  const address = await loadOwnedAddress(userId, input.address_id);
  if (address.is_serviceable === false) {
    throw new HttpError(422, 'OUT_OF_SERVICE_AREA', 'This address is outside our delivery area.');
  }

  const rpcRes = await db.rpc('rpc_checkout_one_time', {
    p_user_id: userId,
    p_source: 'WEB',
    p_items: itemsJson(input),
    p_address_id: input.address_id,
    p_slot_id: input.slot_id,
    p_delivery_date: input.delivery_date,
    p_handover_mode: input.handover_mode,
    p_payment_mode: input.payment_mode,
    p_expected_total_paise: input.expected_total_paise,
    p_idempotency_key: input.idempotency_key,
  });
  if (rpcRes.error) throw mapCheckoutRpcError(rpcRes.error);

  const result = rpcRes.data as {
    ok?: boolean;
    error_code?: string;
    fresh_quote?: Json;
    idempotent_replay?: boolean;
    order_id?: string;
  } | null;
  if (!result || typeof result !== 'object') throw new Error('Checkout RPC returned an empty payload');

  if (result.ok === false) {
    if (result.error_code === 'PRICE_CHANGED') {
      throw new HttpError(409, 'PRICE_CHANGED', 'Prices have changed. Please review the updated total.', {
        details: { fresh_quote: result.fresh_quote ?? (await runQuote(input, address.distance_km ?? 0)) },
      });
    }
    throw mapCheckoutRpcError({ message: `${result.error_code ?? 'UNKNOWN'}: checkout rejected` });
  }
  if (!result.order_id) throw new Error('Checkout RPC returned no order_id');

  const orderRes = await db
    .from('orders')
    .select('*')
    .eq('id', result.order_id)
    .eq('user_id', userId)
    .single();
  if (orderRes.error) throw new Error(`Order read failed: ${orderRes.error.message}`);
  let order = orderRes.data;
  const replay = result.idempotent_replay === true;

  if (order.payment_mode !== 'ONLINE_PG' || order.status !== 'PENDING_PAYMENT') {
    return { order, pg_checkout: null, idempotent_replay: replay };
  }
  if (order.pg_order_id) {
    return { order, pg_checkout: pgCheckoutFor(order, order.pg_order_id), idempotent_replay: replay };
  }

  let providerOrderId: string;
  try {
    const created = await getPaymentGateway().createOrder({
      receipt: order.id,
      amountPaise: order.total_amount_paise,
      currency: 'INR',
      metadata: { purpose: 'ORDER', ref_id: order.id, user_id: userId },
    });
    providerOrderId = created.providerOrderId;
  } catch (err) {
    logError('checkout: payment gateway createOrder failed', { orderId: order.id, err });
    throw new HttpError(502, 'PAYMENT_GATEWAY_ERROR', 'Payment gateway is unavailable. Please retry.');
  }

  const updated = await db
    .from('orders')
    .update({ pg_order_id: providerOrderId, updated_at: new Date().toISOString() })
    .eq('id', order.id)
    .eq('user_id', userId)
    .select('*')
    .single();
  if (updated.error) throw new Error(`Order pg_order_id update failed: ${updated.error.message}`);
  order = updated.data;
  return { order, pg_checkout: pgCheckoutFor(order, providerOrderId), idempotent_replay: replay };
}

export async function confirmStubOrderPayment(userId: string, orderId: string): Promise<{ order: OrderRow }> {
  if (!isStubPaymentAllowed() || getPaymentGateway().providerName !== 'stub') throw notFound();

  const db = getAdminClient();
  const found = await db
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .eq('user_id', userId)
    .eq('payment_mode', 'ONLINE_PG')
    .maybeSingle();
  if (found.error) throw new Error(`Order lookup failed: ${found.error.message}`);
  if (!found.data) throw notFound();
  const order = found.data;
  if (order.status !== 'PENDING_PAYMENT') {
    throw new HttpError(409, 'ORDER_NOT_PAYABLE', 'This order is no longer awaiting online payment.');
  }

  const { error } = await db.rpc('rpc_confirm_pg_order', {
    p_purpose: 'ORDER',
    p_ref_id: order.id,
    p_pg_order_id: order.pg_order_id ?? `stub_order_${order.id}`,
    p_pg_payment_id: `stub_pay_${order.id}`,
    p_amount_paise: order.total_amount_paise,
    p_currency: 'INR',
  });
  if (error) throw mapCheckoutRpcError(error);

  const confirmed = await db.from('orders').select('*').eq('id', order.id).eq('user_id', userId).single();
  if (confirmed.error) throw new Error(`Order read failed: ${confirmed.error.message}`);
  return { order: confirmed.data };
}
