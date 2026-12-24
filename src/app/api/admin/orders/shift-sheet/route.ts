import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { extractClientIp } from '@/server/auth/otp.service';
import { generateShiftSheetCsvExport } from '@/server/domain/export.service';
import { HttpError, errorToResponse } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { shiftSheetQuerySchema } from '@/shared/schemas/ops';

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['OPERATIONS_STAFF', 'SUPER_ADMIN']);
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const query = shiftSheetQuerySchema.parse(params);
    const result = await generateShiftSheetCsvExport(session.userId, query, extractClientIp(request));
    return new NextResponse(result.csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError('GET /api/admin/orders/shift-sheet', err);
    return errorToResponse(err);
  }
}
