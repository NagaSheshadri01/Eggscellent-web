import 'server-only';
import { decodeWalletCursor, encodeWalletCursor } from '@/server/domain/wallet.service';
import { HttpError } from '@/server/http/errors';
import { getAdminClient } from '@/server/supabase/adminClient';
import { sanitizeNotificationLink, type MarkNotificationsReadInput } from '@/shared/schemas/commerce';

export const OPEN_DELETION_BLOCKING_ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'ASSIGNED',
  'OUT_FOR_DELIVERY',
  'DISPUTED_HOLD',
] as const;

export type DeletionBlocker =
  | { code: 'OPEN_ORDERS' | 'PENDING_WALLET_TOPUPS' | 'OPEN_GRIEVANCES'; count: number; message: string }
  | {
      code: 'NON_ZERO_WALLET_BALANCE';
      available_balance_paise: number;
      locked_balance_paise: number;
      total_balance_paise: number;
      message: string;
    };

async function countUnread(userId: string): Promise<number> {
  const res = await getAdminClient()
    .from('user_notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false);
  if (res.error) throw new Error(`Unread count failed: ${res.error.message}`);
  return res.count ?? 0;
}

export async function listCustomerNotifications(
  userId: string,
  options: { limit?: number; cursor?: string } = {},
) {
  const limit = options.limit ?? 25;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'limit must be between 1 and 100.');
  }
  const decoded = options.cursor ? decodeWalletCursor(options.cursor) : null;
  let query = getAdminClient()
    .from('user_notifications')
    .select('id, title, body, link_url, is_read, created_at')
    .eq('user_id', userId);
  if (decoded) {
    query = query.or(
      `created_at.lt.${decoded.createdAt},and(created_at.eq.${decoded.createdAt},id.lt.${decoded.id})`,
    );
  }
  const [res, unreadCount] = await Promise.all([
    query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1),
    countUnread(userId),
  ]);
  if (res.error) throw new Error(`Notifications read failed: ${res.error.message}`);
  const rows = res.data ?? [];
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    notifications: page.map((n) => ({ ...n, link_url: sanitizeNotificationLink(n.link_url) })),
    unread_count: unreadCount,
    next_cursor: rows.length > limit && last ? encodeWalletCursor(last.created_at, last.id) : null,
  };
}

export async function markCustomerNotificationsRead(userId: string, input: MarkNotificationsReadInput) {
  let update = getAdminClient()
    .from('user_notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);
  if ('notification_ids' in input) update = update.in('id', input.notification_ids);
  const res = await update.select('id');
  if (res.error) throw new Error(`Notifications update failed: ${res.error.message}`);
  return { ok: true as const, updated_count: res.data?.length ?? 0, unread_count: await countUnread(userId) };
}

export async function checkAccountDeletionBlockers(userId: string) {
  const db = getAdminClient();
  const [orders, topups, grievances, wallet] = await Promise.all([
    db
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .in('status', [...OPEN_DELETION_BLOCKING_ORDER_STATUSES]),
    db
      .from('wallet_topups')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'PENDING'),
    db
      .from('grievances')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'OPEN'),
    db.from('wallets').select('available_balance_paise, locked_balance_paise').eq('user_id', userId).maybeSingle(),
  ]);
  for (const r of [orders, topups, grievances, wallet]) {
    if (r.error) throw new Error(`Deletion blocker check failed: ${r.error.message}`);
  }
  const blockers: DeletionBlocker[] = [];
  if ((orders.count ?? 0) > 0) {
    blockers.push({
      code: 'OPEN_ORDERS',
      count: orders.count ?? 0,
      message: 'Wait for your open orders to be delivered or cancelled.',
    });
  }
  if ((topups.count ?? 0) > 0) {
    blockers.push({
      code: 'PENDING_WALLET_TOPUPS',
      count: topups.count ?? 0,
      message: 'Wait for pending wallet top-ups to complete or expire.',
    });
  }
  if ((grievances.count ?? 0) > 0) {
    blockers.push({
      code: 'OPEN_GRIEVANCES',
      count: grievances.count ?? 0,
      message: 'Wait for your open grievances to be resolved.',
    });
  }
  const available = wallet.data?.available_balance_paise ?? 0;
  const locked = wallet.data?.locked_balance_paise ?? 0;
  if (available + locked > 0) {
    blockers.push({
      code: 'NON_ZERO_WALLET_BALANCE',
      available_balance_paise: available,
      locked_balance_paise: locked,
      total_balance_paise: available + locked,
      message: 'Wallet balance must be ₹0 before account deletion.',
    });
  }
  return { can_request: blockers.length === 0, blockers };
}

async function fetchCustomer(userId: string) {
  const res = await getAdminClient()
    .from('users')
    .select('id, deletion_requested_at')
    .eq('id', userId)
    .eq('role', 'CUSTOMER')
    .is('anonymized_at', null)
    .maybeSingle();
  if (res.error) throw new Error(`User read failed: ${res.error.message}`);
  if (!res.data) throw new HttpError(404, 'NOT_FOUND', 'Account not found.');
  return res.data;
}

async function recordEvent(
  userId: string,
  action: string,
  ipAddress: string | null | undefined,
  notification: { title: string; body: string },
) {
  const db = getAdminClient();
  const note = await db
    .from('user_notifications')
    .insert({ user_id: userId, title: notification.title, body: notification.body, link_url: '/profile' });
  if (note.error) throw new Error(`Notification insert failed: ${note.error.message}`);
  const audit = await db.from('security_audit_logs').insert({
    actor_user_id: userId,
    actor_role: 'CUSTOMER',
    action,
    target_type: 'user',
    target_id: userId,
    ip_address: ipAddress ?? null,
  });
  if (audit.error) throw new Error(`Audit insert failed: ${audit.error.message}`);
}

export async function requestAccountDeletion(userId: string, ipAddress?: string | null) {
  const user = await fetchCustomer(userId);
  if (user.deletion_requested_at !== null) {
    return { ok: true as const, deletion_requested_at: user.deletion_requested_at, already_requested: true };
  }
  const check = await checkAccountDeletionBlockers(userId);
  if (!check.can_request) {
    throw new HttpError(409, 'ACCOUNT_DELETION_BLOCKED', 'Account deletion cannot be requested while active blockers exist.', {
      details: { blockers: check.blockers },
    });
  }
  const requestedAt = new Date().toISOString();
  const upd = await getAdminClient()
    .from('users')
    .update({ deletion_requested_at: requestedAt })
    .eq('id', userId)
    .eq('role', 'CUSTOMER')
    .is('anonymized_at', null);
  if (upd.error) throw new Error(`Deletion request update failed: ${upd.error.message}`);
  await recordEvent(userId, 'ACCOUNT_DELETION_REQUESTED', ipAddress, {
    title: 'Account Deletion Requested',
    body: 'Checkout, subscriptions and wallet top-ups are frozen while a Super Admin reviews your request. You can cancel it from your profile.',
  });
  return { ok: true as const, deletion_requested_at: requestedAt, already_requested: false };
}

export async function cancelAccountDeletionRequest(userId: string, ipAddress?: string | null) {
  const user = await fetchCustomer(userId);
  if (user.deletion_requested_at === null) {
    throw new HttpError(409, 'NO_PENDING_DELETION_REQUEST', 'No pending account deletion request to cancel.');
  }
  const upd = await getAdminClient()
    .from('users')
    .update({ deletion_requested_at: null })
    .eq('id', userId)
    .not('deletion_requested_at', 'is', null)
    .is('anonymized_at', null);
  if (upd.error) throw new Error(`Deletion cancel update failed: ${upd.error.message}`);
  await recordEvent(userId, 'ACCOUNT_DELETION_REQUEST_CANCELLED', ipAddress, {
    title: 'Account Deletion Request Cancelled',
    body: 'Your account deletion request was cancelled and the account freeze has been lifted.',
  });
  return { ok: true as const, deletion_requested_at: null };
}
