import 'server-only';
import { checkAccountDeletionBlockers } from '@/server/domain/account.service';
import { sanitizeSearchTerm } from '@/server/domain/admin-orders.service';
import { writeAuditLog } from '@/server/domain/export.service';
import { decryptPin, encryptPin } from '@/server/auth/pinCrypto';
import { hashPhoneRestriction } from '@/server/auth/otp.service';
import type { AppRole } from '@/server/auth/sessions';
import { HttpError } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { getAdminClient } from '@/server/supabase/adminClient';
import type {
  ApproveAccountDeletionInput,
  CreateStaffInput,
  UpdateCustomerCodBlockedInput,
  UpdateStaffInput,
} from '@/shared/schemas/admin-config';

export interface StaffActor {
  userId: string;
  role: AppRole;
}

/** Explicit non-PIN projection: `pin_encrypted` must never appear in list/create/update DTOs. */
export const ADMIN_USER_COLUMNS =
  'id, phone, full_name, role, is_active, cod_blocked, pin_failed_attempts, pin_locked_until, deletion_requested_at, anonymized_at, last_active_at, created_at, updated_at';

export const DELETION_WARNING_BANNER =
  'Confirm no PG bank refund or manual debit occurred within the last 14 days before approving.';

const STAFF_ROLES = ['DELIVERY_PARTNER', 'OPERATIONS_STAFF', 'SUPER_ADMIN'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const internal = (context: string, err: { message?: string }): HttpError => {
  logError(context, err);
  return new HttpError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
};

type RawUser = {
  pin_locked_until: string | null;
} & Record<string, unknown>;

function toSafeUser<T extends RawUser>(row: T) {
  const { pin_locked_until } = row;
  const safe = { ...row } as Record<string, unknown>;
  delete safe.pin_encrypted;
  delete safe.pin;
  return {
    ...(safe as Omit<T, 'pin_encrypted'>),
    is_pin_locked: pin_locked_until !== null && new Date(pin_locked_until).getTime() > Date.now(),
  };
}

export async function revokeUserSessionsAndChallenges(userId: string): Promise<void> {
  const db = getAdminClient();
  const now = new Date().toISOString();
  const sessions = await db
    .from('user_sessions')
    .update({ revoked_at: now })
    .eq('user_id', userId)
    .is('revoked_at', null);
  if (sessions.error) throw internal('session revoke failed', sessions.error);
  const challenges = await db
    .from('pin_gate_challenges')
    .update({ consumed_at: now })
    .eq('user_id', userId)
    .is('consumed_at', null);
  if (challenges.error) throw internal('pin challenge revoke failed', challenges.error);
}

export async function listAdminUsers(options: { view?: 'staff' | 'customers'; q?: string; limit?: number } = {}) {
  const view = options.view ?? 'staff';
  const db = getAdminClient();
  if (view === 'staff') {
    const { data, error } = await db
      .from('users')
      .select(ADMIN_USER_COLUMNS)
      .in('role', [...STAFF_ROLES])
      .is('anonymized_at', null)
      .order('role', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw internal('staff list failed', error);
    return { view, users: (data ?? []).map((row) => toSafeUser(row)) };
  }
  const limit = Math.min(100, Math.max(1, Math.trunc(options.limit ?? 50)));
  let query = db
    .from('users')
    .select(ADMIN_USER_COLUMNS)
    .eq('role', 'CUSTOMER')
    .is('anonymized_at', null);
  const term = options.q ? sanitizeSearchTerm(options.q.slice(0, 100)) : '';
  if (term !== '') query = query.or(`phone.ilike.%${term}%,full_name.ilike.%${term}%`);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
  if (error) throw internal('customer list failed', error);
  return { view, users: (data ?? []).map((row) => toSafeUser(row)) };
}

export async function createStaffAccount(
  actor: StaffActor,
  input: CreateStaffInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const userId = crypto.randomUUID();
  const isActive = input.is_active ?? true;
  const { data, error } = await db
    .from('users')
    .insert({
      id: userId,
      phone: input.phone,
      full_name: input.full_name,
      role: input.role,
      pin_encrypted: await encryptPin(input.pin, userId),
      is_active: isActive,
      pin_failed_attempts: 0,
      pin_locked_until: null,
    })
    .select(ADMIN_USER_COLUMNS)
    .single();
  if (error || !data) {
    if (error?.code === '23505') {
      throw new HttpError(409, 'DUPLICATE_PHONE', 'An account with this phone number already exists.');
    }
    throw internal('staff create failed', error ?? { message: 'no row returned' });
  }
  const wallet = await db
    .from('wallets')
    .upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true });
  if (wallet.error) throw internal('staff wallet ensure failed', wallet.error);
  await writeAuditLog({
    action: 'STAFF_ACCOUNT_CREATED',
    actor_user_id: actor.userId,
    target_type: 'user',
    target_id: userId,
    metadata: { role: input.role, is_active: isActive ? 1 : 0 },
    ipAddress,
  });
  return { staff: toSafeUser(data) };
}

export async function updateStaffAccount(
  actor: StaffActor,
  targetUserId: string,
  input: UpdateStaffInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const found = await db
    .from('users')
    .select('id, role, is_active')
    .eq('id', targetUserId)
    .is('anonymized_at', null)
    .maybeSingle();
  if (found.error) throw internal('staff lookup failed', found.error);
  const target = found.data;
  if (!target) throw new HttpError(404, 'NOT_FOUND', 'Account not found.');
  if (target.role === 'CUSTOMER') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Use the customer COD block control for customer accounts.');
  }

  const losesAdmin = input.is_active === false || (input.role !== undefined && input.role !== 'SUPER_ADMIN');
  if (actor.userId === targetUserId && losesAdmin) {
    throw new HttpError(
      409,
      'SELF_LOCKOUT_FORBIDDEN',
      'You cannot deactivate or demote your own Super Admin account.',
    );
  }
  if (target.role === 'SUPER_ADMIN' && target.is_active === true && losesAdmin) {
    const others = await db
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'SUPER_ADMIN')
      .eq('is_active', true)
      .is('anonymized_at', null)
      .neq('id', targetUserId);
    if (others.error) throw internal('super admin count failed', others.error);
    if ((others.count ?? 0) === 0) {
      throw new HttpError(409, 'SOLE_SUPER_ADMIN_REQUIRED', 'Cannot deactivate or demote the last active Super Admin.');
    }
  }

  const patch: {
    full_name?: string;
    role?: (typeof STAFF_ROLES)[number];
    is_active?: boolean;
    pin_encrypted?: string;
    pin_failed_attempts?: number;
    pin_locked_until?: null;
    updated_at: string;
  } = { updated_at: new Date().toISOString() };
  if (input.full_name !== undefined) patch.full_name = input.full_name;
  if (input.role !== undefined) patch.role = input.role;
  if (input.is_active !== undefined) patch.is_active = input.is_active;
  if (input.pin !== undefined) {
    patch.pin_encrypted = await encryptPin(input.pin, targetUserId);
    patch.pin_failed_attempts = 0;
    patch.pin_locked_until = null;
  }

  const { data, error } = await db
    .from('users')
    .update(patch)
    .eq('id', targetUserId)
    .select(ADMIN_USER_COLUMNS)
    .single();
  if (error || !data) throw internal('staff update failed', error ?? { message: 'no row returned' });

  const revoke = input.pin !== undefined || (input.role !== undefined && input.role !== target.role) || input.is_active === false;
  if (revoke) await revokeUserSessionsAndChallenges(targetUserId);

  await writeAuditLog({
    action: 'STAFF_ACCOUNT_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'user',
    target_id: targetUserId,
    metadata: {
      changed_fields: Object.keys(input).sort().join(','),
      sessions_revoked: revoke ? 1 : 0,
    },
    ipAddress,
  });
  return { staff: toSafeUser(data), sessions_revoked: revoke ? 1 : 0 };
}

export async function updateCustomerCodBlocked(
  actor: StaffActor,
  targetUserId: string,
  input: UpdateCustomerCodBlockedInput,
  ipAddress?: string | null,
) {
  const db = getAdminClient();
  const found = await db
    .from('users')
    .select('id, role')
    .eq('id', targetUserId)
    .is('anonymized_at', null)
    .maybeSingle();
  if (found.error) throw internal('customer lookup failed', found.error);
  if (!found.data) throw new HttpError(404, 'NOT_FOUND', 'Account not found.');
  if (found.data.role !== 'CUSTOMER') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'COD block applies only to customer accounts.');
  }
  const { data, error } = await db
    .from('users')
    .update({ cod_blocked: input.cod_blocked, updated_at: new Date().toISOString() })
    .eq('id', targetUserId)
    .select(ADMIN_USER_COLUMNS)
    .single();
  if (error || !data) throw internal('customer cod block update failed', error ?? { message: 'no row returned' });
  await writeAuditLog({
    action: 'CUSTOMER_COD_BLOCK_UPDATED',
    actor_user_id: actor.userId,
    target_type: 'user',
    target_id: targetUserId,
    metadata: { cod_blocked: input.cod_blocked ? 1 : 0, reason: input.reason },
    ipAddress,
  });
  return { customer: toSafeUser(data) };
}

export async function revealStaffPin(actor: StaffActor, targetUserId: string, ipAddress?: string | null) {
  const found = await getAdminClient()
    .from('users')
    .select('id, role, pin_encrypted, is_active, anonymized_at')
    .eq('id', targetUserId)
    .is('anonymized_at', null)
    .maybeSingle();
  if (found.error) throw internal('pin reveal lookup failed', found.error);
  const target = found.data;
  if (!target) throw new HttpError(404, 'NOT_FOUND', 'Account not found.');
  if (target.role === 'CUSTOMER') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Customer accounts do not have a staff PIN.');
  }
  if (!target.pin_encrypted) {
    throw new HttpError(409, 'PIN_NOT_SET', 'No PIN is configured for this staff account.');
  }
  const pin = await decryptPin(target.pin_encrypted, target.id);
  await writeAuditLog({
    action: 'STAFF_PIN_REVEALED',
    actor_user_id: actor.userId,
    target_type: 'user',
    target_id: target.id,
    metadata: { target_role: target.role },
    ipAddress,
  });
  return { user_id: target.id, pin };
}

/* ───────────── DPDP deletion queue & approval ───────────── */

export async function listPendingAccountDeletions() {
  const { data, error } = await getAdminClient()
    .from('users')
    .select(ADMIN_USER_COLUMNS)
    .eq('role', 'CUSTOMER')
    .not('deletion_requested_at', 'is', null)
    .is('anonymized_at', null)
    .order('deletion_requested_at', { ascending: true })
    .limit(100);
  if (error) throw internal('deletion queue read failed', error);
  const requests = await Promise.all(
    (data ?? []).map(async (row) => {
      const blockers = await checkAccountDeletionBlockers(row.id);
      return { ...toSafeUser(row), can_approve: blockers.can_request, blockers: blockers.blockers };
    }),
  );
  return { requests, warning_banner: DELETION_WARNING_BANNER };
}

const RPC_STATUS: Record<string, number> = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  BLOCKED_NONZERO_WALLET: 409,
  BLOCKED_OPEN_ORDERS: 409,
  BLOCKED_PENDING_TOPUPS: 409,
  BLOCKED_OPEN_GRIEVANCES: 409,
};
const RPC_MESSAGE: Record<string, string> = {
  VALIDATION_ERROR: 'Request validation failed.',
  NOT_FOUND: 'Customer not found.',
  FORBIDDEN: 'You do not have access to this action.',
  BLOCKED_NONZERO_WALLET: 'Wallet balance must be zero before deletion.',
  BLOCKED_OPEN_ORDERS: 'Customer has open orders.',
  BLOCKED_PENDING_TOPUPS: 'Customer has pending wallet top-ups.',
  BLOCKED_OPEN_GRIEVANCES: 'Customer has open grievances.',
};

function mapDeletionRpcError(err: { message?: string }): HttpError {
  const code = /^([A-Z_]+):/.exec(err.message ?? '')?.[1];
  const status = code ? RPC_STATUS[code] : undefined;
  if (code && status !== undefined) {
    return new HttpError(status, code, RPC_MESSAGE[code] ?? 'Request failed.');
  }
  return internal('account deletion rpc failed', err);
}

export async function approveAccountDeletion(
  actor: StaffActor,
  targetUserId: string,
  _input: ApproveAccountDeletionInput,
  ipAddress?: string | null,
) {
  if (!UUID_RE.test(targetUserId)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid user id.');
  const db = getAdminClient();
  const found = await db
    .from('users')
    .select('id, role, phone, cod_blocked, deletion_requested_at, anonymized_at')
    .eq('id', targetUserId)
    .maybeSingle();
  if (found.error) throw internal('deletion target lookup failed', found.error);
  const target = found.data;
  if (!target || target.anonymized_at !== null) throw new HttpError(404, 'NOT_FOUND', 'Customer not found.');
  if (target.role !== 'CUSTOMER') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Account deletion approval applies only to customer accounts.');
  }
  if (target.deletion_requested_at === null) {
    throw new HttpError(409, 'NO_PENDING_DELETION_REQUEST', 'This customer has no pending deletion request.');
  }
  const phoneRestrictionHash = target.cod_blocked ? await hashPhoneRestriction(target.phone) : undefined;
  const { data, error } = await db.rpc('rpc_approve_account_deletion', {
    p_actor_user_id: actor.userId,
    p_target_user_id: targetUserId,
    ...(phoneRestrictionHash !== undefined ? { p_phone_restriction_hash: phoneRestrictionHash } : {}),
    ...(ipAddress ? { p_ip_address: ipAddress } : {}),
  });
  if (error) throw mapDeletionRpcError(error);
  await writeAuditLog({
    action: 'ACCOUNT_DELETION_APPROVED',
    actor_user_id: actor.userId,
    target_type: 'user',
    target_id: targetUserId,
    metadata: { cod_blocked_hash_stored: target.cod_blocked ? 1 : 0 },
    ipAddress,
  });
  return { ok: true as const, user_id: targetUserId, cod_blocked_hash_stored: target.cod_blocked, rpc_result: data };
}
