import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import {
  adjustAdminCustomerWallet,
  adminWalletAuditQuerySchema,
  getAdminCustomerWalletAudit,
} from '@/server/domain/admin-financial-ops.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { manualWalletAdjustSchema } from '@/shared/schemas/ops';

export async function GET(request: Request): Promise<Response> {
  try {
    await requireApiRole(request, ['SUPER_ADMIN']);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = adminWalletAuditQuerySchema.parse(params);
    return jsonOk(await getAdminCustomerWalletAudit(query));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/wallet/adjust', err);
    return errorToResponse(err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['SUPER_ADMIN']);
    const parsed = await readBoundedJson(request, manualWalletAdjustSchema, { maxBytes: BODY_CAPS.JSON_DEFAULT });
    return jsonOk(await adjustAdminCustomerWallet(session.userId, parsed, extractClientIp(request)));
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/admin/wallet/adjust', err);
    return errorToResponse(err);
  }
}
