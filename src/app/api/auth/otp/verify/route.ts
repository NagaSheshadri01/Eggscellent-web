import {
  assertSafeMockOtpConfig,
  authErrorResponse,
  extractClientIp,
  hashOtp,
  hashPhoneRestriction,
} from '@/server/auth/otp.service';
import {
  buildClearPinGateCookieHeader,
  buildClearSessionCookieHeader,
  buildPinGateCookieHeader,
  buildSessionCookieHeader,
  generateOpaqueToken,
  sha256Hex,
} from '@/server/auth/sessions';
import { jsonError, jsonOk } from '@/server/http/errors';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { getAdminClient } from '@/server/supabase/adminClient';
import { otpVerifySchema } from '@/shared/schemas/auth';

interface VerifyRpcResult {
  ok: boolean;
  error_code?: string;
  attempts_remaining?: number;
  pin_required?: boolean;
  role?: string;
}

const OTP_FAILURE_CODES = new Set(['INVALID_OTP', 'OTP_EXPIRED', 'OTP_CONSUMED', 'OTP_MAX_ATTEMPTS']);
const CUSTOMER_MAX_AGE_SECONDS = 30 * 24 * 3600;
const PIN_GATE_MAX_AGE_SECONDS = 300;

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    assertSafeMockOtpConfig();
    const body = await readBoundedJson(request, otpVerifySchema, { maxBytes: BODY_CAPS.AUTH });

    const sessionToken = generateOpaqueToken();
    const pinGateNonce = generateOpaqueToken();
    const { data, error } = await getAdminClient().rpc('rpc_verify_otp_challenge', {
      p_challenge_id: body.challenge_id,
      p_phone: body.phone,
      p_otp_hash: await hashOtp(body.challenge_id, body.otp),
      p_phone_restriction_hash: await hashPhoneRestriction(body.phone),
      p_session_token_hash: await sha256Hex(sessionToken),
      p_pin_gate_nonce_hash: await sha256Hex(pinGateNonce),
      ...(extractClientIp(request) ? { p_ip_address: extractClientIp(request) as string } : {}),
    });
    if (error) throw new Error(`rpc_verify_otp_challenge failed: ${error.message}`);
    const result = data as unknown as VerifyRpcResult;

    if (!result.ok) {
      const code = result.error_code ?? '';
      if (OTP_FAILURE_CODES.has(code)) {
        return jsonError(401, code, 'The code is invalid or has expired.', {
          details: { attempts_remaining: result.attempts_remaining ?? 0 },
        });
      }
      if (code === 'ACCOUNT_INACTIVE') {
        return jsonError(403, 'ACCOUNT_INACTIVE', 'Unable to sign in. Contact support.');
      }
      throw new Error(`rpc_verify_otp_challenge returned unexpected error_code: ${code}`);
    }

    const role = result.role as string;
    if (result.pin_required === true) {
      const res = jsonOk({ pin_required: true, role, redirect_to: '/login?step=pin' });
      res.headers.append('Set-Cookie', buildClearSessionCookieHeader());
      res.headers.append('Set-Cookie', buildPinGateCookieHeader(pinGateNonce, PIN_GATE_MAX_AGE_SECONDS));
      return res;
    }
    const res = jsonOk({ pin_required: false, role, redirect_to: '/' });
    res.headers.append('Set-Cookie', buildSessionCookieHeader(sessionToken, CUSTOMER_MAX_AGE_SECONDS));
    res.headers.append('Set-Cookie', buildClearPinGateCookieHeader());
    return res;
  } catch (err) {
    return authErrorResponse('AUTH_OTP_VERIFY', err);
  }
}
