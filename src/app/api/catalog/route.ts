import { NextResponse } from 'next/server';
import { listPublicCatalog } from '@/server/domain/catalog.service';
import { HttpError, errorToResponse } from '@/server/http/errors';
import { logError } from '@/server/http/redact';

export async function GET(request: Request): Promise<Response> {
  try {
    const raw = new URL(request.url).searchParams.get('category');
    const category = raw?.trim();
    if (category && category.length > 64) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Category is too long.');
    }
    const products = await listPublicCatalog(category ? { category } : undefined);
    return NextResponse.json(
      { products },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } },
    );
  } catch (err) {
    if (!(err instanceof HttpError)) logError('GET /api/catalog', err);
    return errorToResponse(err);
  }
}
