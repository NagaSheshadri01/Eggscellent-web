import { authErrorResponse } from '@/server/auth/otp.service';
import { requireApiRole } from '@/server/auth/guards';
import { buildClearPinGateCookieHeader, buildClearSessionCookieHeader } from '@/server/auth/sessions';
import { jsonOk } from '@/server/http/errors';
import { BODY_CAPS, assertCsrfOrigin, readBoundedBytes, readBoundedJson } from '@/server/http/request';
import { getAdminClient } from '@/server/supabase/adminClient';
import { logoutSchema } from '@/shared/schemas/auth';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, [
      'CUSTOMER',
      'DELIVERY_PARTNER',
      'OPERATIONS_STAFF',
      'SUPER_ADMIN',
    ]);

    const probe = await readBoundedBytes(request.clone(), BODY_CAPS.AUTH);
    const body = probe.length === 0 ? {} : await readBoundedJson(request, logoutSchema, { maxBytes: BODY_CAPS.AUTH });

    const query = getAdminClient()
      .from('user_sessions')
      .update({ revoked_at: new Date().toISOString() })
      .is('revoked_at', null);
    const { error } = await (body.all_devices === true
      ? query.eq('user_id', session.userId)
      : query.eq('id', session.sessionId));
    if (error) throw new Error(`Session revoke failed: ${error.message}`);

    const res = jsonOk({ ok: true });
    res.headers.append('Set-Cookie', buildClearSessionCookieHeader());
    res.headers.append('Set-Cookie', buildClearPinGateCookieHeader());
    return res;
  } catch (err) {
    return authErrorResponse('AUTH_LOGOUT', err);
  }
}
