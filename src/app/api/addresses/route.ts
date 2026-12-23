import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { assertServiceableCoordinates } from '@/server/domain/geo.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { getAdminClient } from '@/server/supabase/adminClient';
import { createAddressSchema } from '@/shared/schemas/commerce';

const MAX_ADDRESSES = 5;

function fail(scope: string, err: unknown): Response {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(scope, err);
  return errorToResponse(err);
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireApiRole(request, ['CUSTOMER']);
    const db = getAdminClient();
    const [addressesRes, userRes] = await Promise.all([
      db
        .from('addresses')
        .select('*')
        .eq('user_id', session.userId)
        .eq('is_deleted', false)
        .order('is_default', { ascending: false })
        .order('updated_at', { ascending: false }),
      db.from('users').select('subscription_address_id').eq('id', session.userId).single(),
    ]);
    if (addressesRes.error) throw new Error(`Address list failed: ${addressesRes.error.message}`);
    if (userRes.error) throw new Error(`Profile read failed: ${userRes.error.message}`);
    return jsonOk({
      addresses: addressesRes.data ?? [],
      subscription_address_id: userRes.data.subscription_address_id,
      max_addresses: MAX_ADDRESSES,
    });
  } catch (err) {
    return fail('GET /api/addresses', err);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const parsed = await readBoundedJson(request, createAddressSchema, { maxBytes: BODY_CAPS.ADDRESS });
    const db = getAdminClient();

    const countRes = await db
      .from('addresses')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', session.userId)
      .eq('is_deleted', false);
    if (countRes.error) throw new Error(`Address count failed: ${countRes.error.message}`);
    const count = countRes.count ?? 0;
    if (count >= MAX_ADDRESSES) {
      throw new HttpError(422, 'ADDRESS_LIMIT_REACHED', `You can save up to ${MAX_ADDRESSES} addresses.`);
    }

    const zone = await assertServiceableCoordinates(parsed.lat, parsed.lng);
    const makeDefault = count === 0 || parsed.is_default === true;
    if (makeDefault) {
      const cleared = await db
        .from('addresses')
        .update({ is_default: false, updated_at: new Date().toISOString() })
        .eq('user_id', session.userId)
        .eq('is_default', true)
        .eq('is_deleted', false);
      if (cleared.error) throw new Error(`Default reset failed: ${cleared.error.message}`);
    }

    const inserted = await db
      .from('addresses')
      .insert({
        user_id: session.userId,
        tag: parsed.tag,
        recipient_name: parsed.recipient_name,
        flat_floor: parsed.flat_floor,
        building_street: parsed.building_street,
        landmark: parsed.landmark ?? null,
        pincode: parsed.pincode,
        lat: parsed.lat,
        lng: parsed.lng,
        is_default: makeDefault,
        is_serviceable: true,
        service_zone_id: zone.serviceZoneId,
        distance_km: zone.distanceKm,
      })
      .select('*')
      .single();
    if (inserted.error) throw new Error(`Address insert failed: ${inserted.error.message}`);
    return jsonOk({ address: inserted.data }, { status: 201 });
  } catch (err) {
    return fail('POST /api/addresses', err);
  }
}
