import { authErrorResponse, extractClientIp, requestOtp } from '@/server/auth/otp.service';
import { jsonOk } from '@/server/http/errors';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { otpRequestSchema } from '@/shared/schemas/auth';

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const body = await readBoundedJson(request, otpRequestSchema, { maxBytes: BODY_CAPS.AUTH });
    const result = await requestOtp({
      phone: body.phone,
      turnstileToken: body.turnstile_token,
      ipAddress: extractClientIp(request),
    });
    return jsonOk(result);
  } catch (err) {
    return authErrorResponse('AUTH_OTP_REQUEST', err);
  }
}
