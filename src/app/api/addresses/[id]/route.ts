import { ZodError } from 'zod';
import { requireApiRole } from '@/server/auth/guards';
import { assertServiceableCoordinates } from '@/server/domain/geo.service';
import { HttpError, errorToResponse, jsonOk } from '@/server/http/errors';
import { logError } from '@/server/http/redact';
import { BODY_CAPS, assertCsrfOrigin, readBoundedJson } from '@/server/http/request';
import { getAdminClient } from '@/server/supabase/adminClient';
import { updateAddressSchema, uuidSchema } from '@/shared/schemas/commerce';
import type { Database } from '@/shared/types/database.types';

type RouteContext = { params: Promise<{ id: string }> };

function fail(scope: string, err: unknown): Response {
  if (!(err instanceof HttpError) && !(err instanceof ZodError)) logError(scope, err);
  return errorToResponse(err);
}

async function parseId(context: RouteContext): Promise<string> {
  const { id } = await context.params;
  const result = uuidSchema.safeParse(id);
  if (!result.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid address id.');
  return result.data;
}

async function loadOwnedAddress(userId: string, id: string) {
  const res = await getAdminClient()
    .from('addresses')
    .select('*')
    .eq('id', id)
    .eq('user_id', userId)
    .eq('is_deleted', false)
    .maybeSingle();
  if (res.error) throw new Error(`Address read failed: ${res.error.message}`);
  if (!res.data) throw new HttpError(404, 'NOT_FOUND', 'Address not found.');
  return res.data;
}

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const id = await parseId(context);
    const body = await readBoundedJson(request, updateAddressSchema, { maxBytes: BODY_CAPS.ADDRESS });
    const db = getAdminClient();
    await loadOwnedAddress(session.userId, id);

    const now = new Date().toISOString();
    const update: Database['public']['Tables']['addresses']['Update'] = { updated_at: now };
    if (body.tag !== undefined) update.tag = body.tag;
    if (body.recipient_name !== undefined) update.recipient_name = body.recipient_name;
    if (body.flat_floor !== undefined) update.flat_floor = body.flat_floor;
    if (body.building_street !== undefined) update.building_street = body.building_street;
    if (body.landmark !== undefined) update.landmark = body.landmark;
    if (body.pincode !== undefined) update.pincode = body.pincode;
    if (body.lat !== undefined && body.lng !== undefined) {
      const zone = await assertServiceableCoordinates(body.lat, body.lng);
      update.lat = body.lat;
      update.lng = body.lng;
      update.is_serviceable = true;
      update.service_zone_id = zone.serviceZoneId;
      update.distance_km = zone.distanceKm;
    }
    // A default is only ever replaced by promoting another address, never unset directly.
    if (body.is_default === true) {
      const cleared = await db
        .from('addresses')
        .update({ is_default: false, updated_at: now })
        .eq('user_id', session.userId)
        .eq('is_default', true)
        .eq('is_deleted', false)
        .neq('id', id);
      if (cleared.error) throw new Error(`Default reset failed: ${cleared.error.message}`);
      update.is_default = true;
    }

    const updated = await db
      .from('addresses')
      .update(update)
      .eq('id', id)
      .eq('user_id', session.userId)
      .eq('is_deleted', false)
      .select('*')
      .single();
    if (updated.error) throw new Error(`Address update failed: ${updated.error.message}`);
    return jsonOk({ address: updated.data });
  } catch (err) {
    return fail('PATCH /api/addresses/[id]', err);
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertCsrfOrigin(request);
    const session = await requireApiRole(request, ['CUSTOMER']);
    const id = await parseId(context);
    const db = getAdminClient();
    const existing = await loadOwnedAddress(session.userId, id);

    const userRes = await db.from('users').select('subscription_address_id').eq('id', session.userId).single();
    if (userRes.error) throw new Error(`Profile read failed: ${userRes.error.message}`);

    if (userRes.data.subscription_address_id === id) {
      const [subs, addons] = await Promise.all([
        db
          .from('subscriptions')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', session.userId)
          .in('status', ['ACTIVE', 'PAUSED']),
        db
          .from('subscription_ledger_overrides')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', session.userId)
          .eq('override_type', 'ONE_TIME_ADDON')
          .eq('is_materialized', false),
      ]);
      if (subs.error) throw new Error(`Subscription check failed: ${subs.error.message}`);
      if (addons.error) throw new Error(`Add-on check failed: ${addons.error.message}`);
      if ((subs.count ?? 0) > 0 || (addons.count ?? 0) > 0) {
        throw new HttpError(
          409,
          'ADDRESS_IN_USE_BY_SUBSCRIPTION',
          'This is your morning subscription flat. Pause or cancel your subscription and add-ons before deleting it.',
        );
      }
      const cleared = await db
        .from('users')
        .update({ subscription_address_id: null, updated_at: new Date().toISOString() })
        .eq('id', session.userId);
      if (cleared.error) throw new Error(`Subscription address clear failed: ${cleared.error.message}`);
    }

    const deleted = await db
      .from('addresses')
      .update({ is_deleted: true, is_default: false, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', session.userId);
    if (deleted.error) throw new Error(`Address delete failed: ${deleted.error.message}`);

    if (existing.is_default) {
      const next = await db
        .from('addresses')
        .select('id')
        .eq('user_id', session.userId)
        .eq('is_deleted', false)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (next.error) throw new Error(`Default promotion lookup failed: ${next.error.message}`);
      if (next.data) {
        const promoted = await db
          .from('addresses')
          .update({ is_default: true, updated_at: new Date().toISOString() })
          .eq('id', next.data.id)
          .eq('user_id', session.userId);
        if (promoted.error) throw new Error(`Default promotion failed: ${promoted.error.message}`);
      }
    }
    return jsonOk({ ok: true, deleted_id: id });
  } catch (err) {
    return fail('DELETE /api/addresses/[id]', err);
  }
}
