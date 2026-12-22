import { authErrorResponse, extractClientIp } from '@/server/auth/otp.service';
import { constantTimeEqual, decryptPin } from '@/server/auth/pinCrypto';
import {
  buildClearPinGateCookieHeader,
  buildSessionCookieHeader,
  generateOpaqueToken,
  getPinGateCookieName,
  readCookieValue,
  sha256Hex,
} from '@/server/auth/sessions';
import { jsonError, jsonOk } from '@/server/http/errors';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { getAdminClient } from '@/server/supabase/adminClient';
import { pinVerifySchema } from '@/shared/schemas/auth';

interface ClaimRpcResult {
  ok: boolean;
  error_code?: string;
  locked_until?: string | null;
  challenge_id?: string;
  user_id?: string;
  role?: string;
  pin_encrypted?: string;
  attempts_used?: number;
  attempts_remaining?: number;
}

interface CompleteRpcResult {
  ok: boolean;
  error_code?: string;
  role?: string;
}

const STAFF_MAX_AGE_SECONDS = 12 * 3600;

function withClearedGate(response: Response): Response {
  response.headers.append('Set-Cookie', buildClearPinGateCookieHeader());
  return response;
}

function gateFailure(code: string): Response | null {
  if (code === 'INVALID_PIN_GATE') {
    return withClearedGate(jsonError(401, 'INVALID_PIN_GATE', 'Sign-in session expired. Please start again.'));
  }
  if (code === 'ACCOUNT_INACTIVE') {
    return withClearedGate(jsonError(403, 'ACCOUNT_INACTIVE', 'Unable to sign in. Contact support.'));
  }
  return null;
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const body = await readBoundedJson(request, pinVerifySchema, { maxBytes: BODY_CAPS.PIN });

    const nonce = readCookieValue(request.headers.get('cookie'), getPinGateCookieName());
    if (!nonce) return gateFailure('INVALID_PIN_GATE') as Response;
    const nonceHash = await sha256Hex(nonce);
    const db = getAdminClient();

    const { data: claimData, error: claimErr } = await db.rpc('rpc_claim_pin_attempt', {
      p_nonce_hash: nonceHash,
    });
    if (claimErr) throw new Error(`rpc_claim_pin_attempt failed: ${claimErr.message}`);
    const claim = claimData as unknown as ClaimRpcResult;

    if (!claim.ok) {
      const code = claim.error_code ?? '';
      const failure = gateFailure(code);
      if (failure) return failure;
      if (code === 'PIN_LOCKED') {
        return withClearedGate(
          jsonError(423, 'PIN_LOCKED', 'Too many attempts. Try again later.', {
            details: { locked_until: claim.locked_until ?? null },
          }),
        );
      }
      throw new Error(`rpc_claim_pin_attempt returned unexpected error_code: ${code}`);
    }

    const decrypted = await decryptPin(claim.pin_encrypted as string, claim.user_id as string);
    if (!constantTimeEqual(decrypted, body.pin)) {
      if ((claim.attempts_used ?? 0) >= 5) {
        const { error: stampErr } = await db
          .from('pin_gate_challenges')
          .update({ consumed_at: new Date().toISOString() })
          .eq('id', claim.challenge_id as string);
        if (stampErr) throw new Error(`pin gate consume failed: ${stampErr.message}`);
        return withClearedGate(
          jsonError(423, 'PIN_LOCKED', 'Too many attempts. Try again later.', {
            details: { locked_until: claim.locked_until ?? null, attempts_remaining: 0 },
          }),
        );
      }
      return jsonError(401, 'INVALID_PIN', 'Incorrect PIN.', {
        details: { attempts_remaining: claim.attempts_remaining ?? 0 },
      });
    }

    const sessionToken = generateOpaqueToken();
    const ip = extractClientIp(request);
    const { data: doneData, error: doneErr } = await db.rpc('rpc_complete_pin_login', {
      p_nonce_hash: nonceHash,
      p_session_token_hash: await sha256Hex(sessionToken),
      ...(ip ? { p_ip_address: ip } : {}),
    });
    if (doneErr) throw new Error(`rpc_complete_pin_login failed: ${doneErr.message}`);
    const done = doneData as unknown as CompleteRpcResult;
    if (!done.ok) {
      const failure = gateFailure(done.error_code ?? '');
      if (failure) return failure;
      throw new Error(`rpc_complete_pin_login returned unexpected error_code: ${done.error_code}`);
    }

    const role = (done.role ?? claim.role) as string;
    const res = jsonOk({ role, redirect_to: role === 'DELIVERY_PARTNER' ? '/delivery' : '/admin' });
    res.headers.append('Set-Cookie', buildClearPinGateCookieHeader());
    res.headers.append('Set-Cookie', buildSessionCookieHeader(sessionToken, STAFF_MAX_AGE_SECONDS));
    return res;
  } catch (err) {
    return authErrorResponse('AUTH_PIN_VERIFY', err);
  }
}
