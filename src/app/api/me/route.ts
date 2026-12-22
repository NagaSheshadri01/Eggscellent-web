import { ZodError } from 'zod';
import { extractClientIp } from '@/server/auth/otp.service';
import { getOptionalApiSession, requireApiRole } from '@/server/auth/guards';
import { buildClearSessionCookieHeader } from '@/server/auth/sessions';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { getAdminClient } from '@/server/supabase/adminClient';
import { updateMeSchema } from '@/shared/schemas/auth';
import type { Database } from '@/shared/types/database.types';

const USER_COLUMNS =
  'id, phone, full_name, role, cod_blocked, subscription_address_id, terms_accepted_at, policy_version_accepted, marketing_whatsapp_opt_in, deletion_requested_at';

function fail(scope: string, err: unknown): Response {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(scope, err);
  return errorToResponse(err);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const { session, shouldClearCookie } = await getOptionalApiSession(request);
    if (!session) {
      const res = jsonOk({ authenticated: false });
      if (shouldClearCookie) res.headers.append('Set-Cookie', buildClearSessionCookieHeader());
      return res;
    }
    const db = getAdminClient();
    const [userRes, walletRes, unreadRes] = await Promise.all([
      db.from('users').select(USER_COLUMNS).eq('id', session.userId).single(),
      db
        .from('wallets')
        .select('available_balance_paise, locked_balance_paise')
        .eq('user_id', session.userId)
        .maybeSingle(),
      db
        .from('user_notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', session.userId)
        .eq('is_read', false),
    ]);
    if (userRes.error) throw new Error(`Profile query failed: ${userRes.error.message}`);
    if (walletRes.error) throw new Error(`Wallet query failed: ${walletRes.error.message}`);
    if (unreadRes.error) throw new Error(`Notifications query failed: ${unreadRes.error.message}`);
    return jsonOk({
      authenticated: true,
      user: userRes.data,
      wallet_summary: walletRes.data ?? null,
      unread_notifications: unreadRes.count ?? 0,
    });
  } catch (err) {
    return fail('GET /api/me', err);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const body = await readBoundedJson(request, updateMeSchema, { maxBytes: BODY_CAPS.AUTH });
    const db = getAdminClient();

    const current = await db
      .from('users')
      .select('marketing_whatsapp_opt_in')
      .eq('id', session.userId)
      .single();
    if (current.error) throw new Error(`Profile read failed: ${current.error.message}`);

    const now = new Date().toISOString();
    const update: Database['public']['Tables']['users']['Update'] = { updated_at: now };
    if (body.full_name !== undefined) update.full_name = body.full_name;
    if (body.accept_terms !== undefined) {
      update.terms_accepted_at = now;
      update.policy_version_accepted = body.accept_terms.policy_version;
    }
    if (body.marketing_whatsapp_opt_in !== undefined) {
      update.marketing_whatsapp_opt_in = body.marketing_whatsapp_opt_in;
    }

    const updated = await db.from('users').update(update).eq('id', session.userId).select(USER_COLUMNS).single();
    if (updated.error) throw new Error(`Profile update failed: ${updated.error.message}`);

    const previous = current.data.marketing_whatsapp_opt_in;
    if (body.marketing_whatsapp_opt_in !== undefined && body.marketing_whatsapp_opt_in !== previous) {
      const audit = await db.from('security_audit_logs').insert({
        actor_user_id: session.userId,
        actor_role: session.role,
        action: 'MARKETING_WHATSAPP_OPT_IN_CHANGED',
        target_type: 'user',
        target_id: session.userId,
        metadata_json: { previous, next: body.marketing_whatsapp_opt_in },
        ip_address: extractClientIp(request),
      });
      if (audit.error) throw new Error(`Audit insert failed: ${audit.error.message}`);
    }
    return jsonOk({ user: updated.data });
  } catch (err) {
    return fail('PATCH /api/me', err);
  }
}
