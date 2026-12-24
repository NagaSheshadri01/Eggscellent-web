import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { initiateWalletTopup } from '@/server/domain/wallet.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { walletTopupSchema } from '@/shared/schemas/commerce';

const TOPUP_BODY_CAP = 4096;

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const parsed = await readBoundedJson(request, walletTopupSchema, { maxBytes: TOPUP_BODY_CAP });
    const result = await initiateWalletTopup(session.userId, parsed);
    return jsonOk(result, { status: result.replayed ? 200 : 201 });
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('POST /api/wallet/topup', err);
    return errorToResponse(err);
  }
}
