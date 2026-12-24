import 'server-only';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getPaymentGateway, isStubPaymentAllowed } from '@/server/integrations/payment.adapter';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { WalletTopupInput } from '@/shared/schemas/commerce';
import type { Database } from '@/shared/types/database.types';

type TopupRow = Database['public']['Tables']['wallet_topups']['Row'];
type TxnRow = Database['public']['Tables']['wallet_transactions']['Row'];

const DEFAULT_MAX_BALANCE_PAISE = 500000;
const DEFAULT_LOW_BALANCE_PAISE = 15000;
const TOPUP_TTL_MS = 15 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WalletSummary {
  available_balance_paise: number;
  locked_balance_paise: number;
  pending_topups_paise: number;
  max_balance_paise: number;
  low_balance_threshold_paise: number;
  remaining_topup_headroom_paise: number;
  is_low_balance: boolean;
  deletion_requested_at: string | null;
}

export interface WalletTransactionView extends TxnRow {
  order_number: string | null;
}

export interface CustomerWalletResult {
  wallet: WalletSummary;
  transactions: WalletTransactionView[];
  next_cursor: string | null;
}

export interface WalletTopupResult {
  topup_id: string;
  status: 'COMPLETED' | 'PENDING';
  amount_paise: number;
  pg_checkout: {
    provider: string;
    pg_order_id: string;
    amount_paise: number;
    currency: 'INR';
    expires_at: string;
  } | null;
  stub_settled: boolean;
  replayed: boolean;
  wallet?: WalletSummary;
}

function validationError(message: string): HttpError {
  return new HttpError(400, 'VALIDATION_ERROR', message);
}

function readPaise(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

async function readWalletCaps(): Promise<{ max: number; low: number }> {
  const { data, error } = await getAdminClient()
    .from('cms_and_settings')
    .select('value_json')
    .eq('key', 'wallet_caps')
    .maybeSingle();
  if (error) throw new Error(`Wallet caps read failed: ${error.message}`);
  const json = (data?.value_json ?? {}) as Record<string, unknown>;
  return {
    max: readPaise(json.global_max_wallet_balance_paise, DEFAULT_MAX_BALANCE_PAISE),
    low: readPaise(json.type1_low_balance_warning_paise, DEFAULT_LOW_BALANCE_PAISE),
  };
}

export function encodeWalletCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');
}

export function decodeWalletCursor(cursor: string): { createdAt: string; id: string } {
  let decoded = '';
  try {
    decoded = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    throw validationError('Invalid cursor.');
  }
  const sep = decoded.lastIndexOf('|');
  const createdAt = sep > 0 ? decoded.slice(0, sep) : '';
  const id = sep > 0 ? decoded.slice(sep + 1) : '';
  if (!createdAt || Number.isNaN(Date.parse(createdAt)) || !UUID_RE.test(id) || !/^[0-9TZ:.+\- ]+$/.test(createdAt)) {
    throw validationError('Invalid cursor.');
  }
  return { createdAt, id };
}

async function readBalances(userId: string) {
  const db = getAdminClient();
  const nowIso = new Date().toISOString();
  const [walletRes, userRes, pendingRes, caps] = await Promise.all([
    db
      .from('wallets')
      .select('available_balance_paise, locked_balance_paise, updated_at')
      .eq('user_id', userId)
      .maybeSingle(),
    db.from('users').select('deletion_requested_at, anonymized_at').eq('id', userId).maybeSingle(),
    db
      .from('wallet_topups')
      .select('amount_paise')
      .eq('user_id', userId)
      .eq('status', 'PENDING')
      .gt('expires_at', nowIso),
    readWalletCaps(),
  ]);
  if (walletRes.error) throw new Error(`Wallet read failed: ${walletRes.error.message}`);
  if (userRes.error) throw new Error(`Profile read failed: ${userRes.error.message}`);
  if (pendingRes.error) throw new Error(`Pending top-up read failed: ${pendingRes.error.message}`);
  if (!userRes.data) throw new HttpError(404, 'NOT_FOUND', 'Not found.');

  const available = walletRes.data?.available_balance_paise ?? 0;
  const locked = walletRes.data?.locked_balance_paise ?? 0;
  const pending = (pendingRes.data ?? []).reduce((sum, row) => sum + row.amount_paise, 0);
  const committed = available + locked + pending;
  const summary: WalletSummary = {
    available_balance_paise: available,
    locked_balance_paise: locked,
    pending_topups_paise: pending,
    max_balance_paise: caps.max,
    low_balance_threshold_paise: caps.low,
    remaining_topup_headroom_paise: Math.max(0, caps.max - committed),
    is_low_balance: available <= caps.low,
    deletion_requested_at: userRes.data.deletion_requested_at,
  };
  return { summary, committed, frozen: userRes.data.deletion_requested_at !== null || userRes.data.anonymized_at !== null };
}

export async function getCustomerWallet(
  userId: string,
  options: { limit?: number; cursor?: string } = {},
): Promise<CustomerWalletResult> {
  const limit = options.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw validationError('limit must be between 1 and 100.');
  const decoded = options.cursor ? decodeWalletCursor(options.cursor) : null;

  const { summary } = await readBalances(userId);

  let query = getAdminClient().from('wallet_transactions').select('*').eq('user_id', userId);
  if (decoded) {
    query = query.or(
      `created_at.lt.${decoded.createdAt},and(created_at.eq.${decoded.createdAt},id.lt.${decoded.id})`,
    );
  }
  const txRes = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit + 1);
  if (txRes.error) throw new Error(`Wallet ledger read failed: ${txRes.error.message}`);

  const rows = txRes.data ?? [];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? encodeWalletCursor(last.created_at, last.id) : null;

  const orderIds = [...new Set(page.map((r) => r.order_id).filter((v): v is string => v !== null))];
  const numbers = new Map<string, string>();
  if (orderIds.length > 0) {
    const ordRes = await getAdminClient()
      .from('orders')
      .select('id, order_number')
      .eq('user_id', userId)
      .in('id', orderIds);
    if (ordRes.error) throw new Error(`Order number lookup failed: ${ordRes.error.message}`);
    for (const o of ordRes.data ?? []) numbers.set(o.id, o.order_number);
  }

  return {
    wallet: summary,
    transactions: page.map((r) => ({ ...r, order_number: r.order_id ? (numbers.get(r.order_id) ?? null) : null })),
    next_cursor: nextCursor,
  };
}

async function findTopupByKey(key: string): Promise<TopupRow | null> {
  const { data, error } = await getAdminClient()
    .from('wallet_topups')
    .select('*')
    .eq('idempotency_key', key)
    .maybeSingle();
  if (error) throw new Error(`Top-up lookup failed: ${error.message}`);
  return data;
}

export async function initiateWalletTopup(userId: string, input: WalletTopupInput): Promise<WalletTopupResult> {
  const db = getAdminClient();

  const { summary, committed, frozen } = await readBalances(userId);
  if (frozen) {
    throw new HttpError(
      409,
      'ACCOUNT_DELETION_PENDING',
      'Cancel your account deletion request before topping up your wallet.',
    );
  }

  let topup = await findTopupByKey(input.idempotency_key);
  let replayed = false;

  if (topup) {
    if (topup.user_id !== userId) {
      throw new HttpError(409, 'CONFLICT', 'This idempotency key is already in use.');
    }
    replayed = true;
  } else {
    if (committed + input.amount_paise > summary.max_balance_paise) {
      throw new HttpError(422, 'CAP_EXCEEDED', 'Wallet top-up exceeds maximum allowed wallet balance.', {
        details: {
          max_balance_paise: summary.max_balance_paise,
          current_committed_paise: committed,
          remaining_headroom_paise: Math.max(0, summary.max_balance_paise - committed),
        },
      });
    }
    const inserted = await db
      .from('wallet_topups')
      .insert({
        user_id: userId,
        amount_paise: input.amount_paise,
        idempotency_key: input.idempotency_key,
        status: 'PENDING',
        expires_at: new Date(Date.now() + TOPUP_TTL_MS).toISOString(),
      })
      .select('*')
      .single();
    if (inserted.error) {
      if ((inserted.error as { code?: string }).code === '23505') {
        const raced = await findTopupByKey(input.idempotency_key);
        if (!raced || raced.user_id !== userId) {
          throw new HttpError(409, 'CONFLICT', 'This idempotency key is already in use.');
        }
        topup = raced;
        replayed = true;
      } else {
        throw new Error(`Top-up insert failed: ${inserted.error.message}`);
      }
    } else {
      topup = inserted.data;
    }
  }
  if (!topup) throw new Error('Top-up row missing');

  if (topup.status === 'COMPLETED') {
    const live = await readBalances(userId);
    return {
      topup_id: topup.id,
      status: 'COMPLETED',
      amount_paise: topup.amount_paise,
      pg_checkout: null,
      stub_settled: false,
      replayed: true,
      wallet: live.summary,
    };
  }
  if (topup.status !== 'PENDING') {
    throw new HttpError(409, 'TOPUP_NOT_PAYABLE', 'This top-up can no longer be paid. Please start a new top-up.');
  }

  const gateway = getPaymentGateway();
  let pgOrderId = topup.pg_order_id;
  if (!pgOrderId) {
    try {
      const created = await gateway.createOrder({
        receipt: topup.id,
        amountPaise: topup.amount_paise,
        currency: 'INR',
        metadata: { purpose: 'WALLET_TOPUP', ref_id: topup.id, user_id: userId },
      });
      pgOrderId = created.providerOrderId;
    } catch (err) {
      logError('wallet: payment gateway createOrder failed', { topupId: topup.id, err });
      throw new HttpError(502, 'PAYMENT_GATEWAY_ERROR', 'Payment gateway is unavailable. Please retry.');
    }
    const updated = await db
      .from('wallet_topups')
      .update({ pg_order_id: pgOrderId, updated_at: new Date().toISOString() })
      .eq('id', topup.id)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (updated.error) throw new Error(`Top-up pg_order_id update failed: ${updated.error.message}`);
    topup = updated.data;
  }

  const pgCheckout = {
    provider: gateway.providerName,
    pg_order_id: pgOrderId,
    amount_paise: topup.amount_paise,
    currency: 'INR' as const,
    expires_at: topup.expires_at,
  };

  if (isStubPaymentAllowed() && gateway.providerName === 'stub') {
    const { error } = await db.rpc('rpc_confirm_pg_order', {
      p_purpose: 'WALLET_TOPUP',
      p_ref_id: topup.id,
      p_pg_order_id: pgOrderId,
      p_pg_payment_id: `stub_topup_${topup.id}`,
      p_amount_paise: topup.amount_paise,
      p_currency: 'INR',
    });
    if (error) {
      const token = /^([A-Z_]+):/.exec(error.message ?? '')?.[1];
      if (token === 'VALIDATION_ERROR') throw validationError('The top-up could not be confirmed.');
      if (token === 'NOT_FOUND') throw new HttpError(404, 'NOT_FOUND', 'Not found.');
      throw new Error(`Top-up confirmation failed: ${error.message}`);
    }
    const live = await readBalances(userId);
    return {
      topup_id: topup.id,
      status: 'COMPLETED',
      amount_paise: topup.amount_paise,
      pg_checkout: pgCheckout,
      stub_settled: true,
      replayed,
      wallet: live.summary,
    };
  }

  return {
    topup_id: topup.id,
    status: 'PENDING',
    amount_paise: topup.amount_paise,
    pg_checkout: pgCheckout,
    stub_settled: false,
    replayed,
  };
}
