import 'server-only';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import distance from '@turf/distance';
import { HttpError } from '@/server/http/errors';
import { getAdminClient } from '@/server/supabase/adminClient';
import type { Json } from '@/shared/types/database.types';

type Position = [number, number];
type Ring = Position[];
export type ZonePolygon =
  | { type: 'Polygon'; coordinates: Ring[] }
  | { type: 'MultiPolygon'; coordinates: Ring[][] };

export interface ServiceZone {
  id: string;
  name: string;
  hub_lat: number;
  hub_lng: number;
  polygon_geojson: unknown;
}

export type ZoneEvaluation =
  | { serviceable: true; serviceZoneId: string; serviceZoneName: string; distanceKm: number }
  | { serviceable: false };

const invalid = (message: string): never => {
  throw new HttpError(400, 'VALIDATION_ERROR', message);
};

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function assertRing(ring: unknown): void {
  if (!Array.isArray(ring) || ring.length < 4) invalid('Each polygon ring needs at least 4 coordinates.');
  const points = ring as unknown[];
  for (const p of points) {
    if (!Array.isArray(p) || p.length < 2 || !isFiniteNumber(p[0]) || !isFiniteNumber(p[1])) {
      invalid('Polygon coordinates must be finite [lng, lat] pairs.');
    }
    const [lng, lat] = p as number[];
    if (lng! < -180 || lng! > 180 || lat! < -90 || lat! > 90) {
      invalid('Polygon coordinates are outside WGS84 range.');
    }
  }
  const first = points[0] as number[];
  const last = points[points.length - 1] as number[];
  if (first[0] !== last[0] || first[1] !== last[1]) invalid('Polygon rings must be closed.');
  const distinct = new Set(points.slice(0, -1).map((p) => `${(p as number[])[0]},${(p as number[])[1]}`));
  if (distinct.size < 3) invalid('Polygon rings must have at least 3 distinct vertices.');
}

export function validateServiceZoneGeometry(polygonGeoJson: unknown, hubLat: number, hubLng: number): ZonePolygon {
  if (!isFiniteNumber(hubLat) || hubLat < -90 || hubLat > 90 || !isFiniteNumber(hubLng) || hubLng < -180 || hubLng > 180) {
    invalid('Hub coordinates are invalid.');
  }
  if (hubLat === 0 && hubLng === 0) invalid('Hub coordinates (0, 0) are not a valid location.');
  const geo = polygonGeoJson as { type?: unknown; coordinates?: unknown } | null;
  if (!geo || typeof geo !== 'object' || !Array.isArray(geo.coordinates)) {
    return invalid('Zone geometry must be a GeoJSON Polygon or MultiPolygon.');
  }
  if (geo.type === 'Polygon') {
    if (geo.coordinates.length === 0) invalid('Polygon needs at least one ring.');
    geo.coordinates.forEach(assertRing);
  } else if (geo.type === 'MultiPolygon') {
    if (geo.coordinates.length === 0) invalid('MultiPolygon needs at least one polygon.');
    for (const poly of geo.coordinates as unknown[]) {
      if (!Array.isArray(poly) || poly.length === 0) invalid('Each polygon needs at least one ring.');
      (poly as unknown[]).forEach(assertRing);
    }
  } else {
    invalid('Zone geometry must be a GeoJSON Polygon or MultiPolygon.');
  }
  return geo as ZonePolygon;
}

export function evaluatePointAgainstZones(lat: number, lng: number, zones: readonly ServiceZone[]): ZoneEvaluation {
  if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) return { serviceable: false };
  let best: { id: string; name: string; km: number } | undefined;
  for (const zone of zones) {
    let polygon: ZonePolygon;
    try {
      polygon = validateServiceZoneGeometry(zone.polygon_geojson, zone.hub_lat, zone.hub_lng);
    } catch (err) {
      if (err instanceof HttpError) continue; // Malformed stored geometry never serves a customer.
      throw err;
    }
    if (!booleanPointInPolygon([lng, lat], polygon)) continue;
    const km = Math.round(distance([zone.hub_lng, zone.hub_lat], [lng, lat], { units: 'kilometers' }) * 100) / 100;
    if (!best || km < best.km || (km === best.km && zone.id < best.id)) {
      best = { id: zone.id, name: zone.name, km };
    }
  }
  return best
    ? { serviceable: true, serviceZoneId: best.id, serviceZoneName: best.name, distanceKm: best.km }
    : { serviceable: false };
}

export async function evaluateAddressCoordinates(lat: number, lng: number): Promise<ZoneEvaluation> {
  const { data, error } = await getAdminClient()
    .from('service_zones')
    .select('id, name, hub_lat, hub_lng, polygon_geojson')
    .eq('is_active', true);
  if (error) throw new HttpError(500, 'INTERNAL_ERROR', 'Unable to evaluate service area.');
  return evaluatePointAgainstZones(lat, lng, data ?? []);
}

export async function assertServiceableCoordinates(
  lat: number,
  lng: number,
): Promise<Extract<ZoneEvaluation, { serviceable: true }>> {
  const result = await evaluateAddressCoordinates(lat, lng);
  if (!result.serviceable) {
    throw new HttpError(422, 'OUT_OF_SERVICE_AREA', 'This location is outside our current Alwal and Kompally service coverage.');
  }
  return result;
}

export const GEO_REEVAL_MAX_BATCH_SIZE = 500 as const;
/** Max UUIDs per PostgREST `.in()` filter (keeps request URLs bounded). */
export const GEO_REEVAL_IN_CHUNK_SIZE = 100 as const;
const GEO_REEVAL_MAX_PAGES = 200;

export interface AddressReevaluationSummary {
  totalEvaluated: number;
  updatedCount: number;
  serviceableCount: number;
  unserviceableCount: number;
  newlyUnserviceableAddressCount: number;
  newlyUnserviceableActiveSubscriberCount: number;
  affectedSubscriberUserIds: string[];
  skipped?: boolean;
}

const chunk = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

const subscriberLookupFailed = (): HttpError =>
  new HttpError(500, 'INTERNAL_ERROR', 'Unable to resolve affected subscribers.');
const subscriberLookupCeiling = (): HttpError =>
  new HttpError(500, 'INTERNAL_ERROR', 'Affected subscriber lookup exceeded its page safety ceiling.');

async function findActiveSubscribersForAddresses(addressIds: readonly string[]): Promise<string[]> {
  const db = getAdminClient();
  const userIds = new Set<string>();
  for (const ids of chunk(addressIds, GEO_REEVAL_IN_CHUNK_SIZE)) {
    let cursor: string | null = null;
    for (let page = 0; ; page += 1) {
      if (page >= GEO_REEVAL_MAX_PAGES) throw subscriberLookupCeiling();
      let query = db
        .from('users')
        .select('id')
        .in('subscription_address_id', ids)
        .order('id', { ascending: true })
        .limit(GEO_REEVAL_MAX_BATCH_SIZE);
      if (cursor !== null) query = query.gt('id', cursor);
      const { data, error } = await query;
      if (error) throw subscriberLookupFailed();
      const rows = data ?? [];
      for (const u of rows) userIds.add(u.id);
      if (rows.length < GEO_REEVAL_MAX_BATCH_SIZE) break;
      cursor = rows[rows.length - 1]!.id;
    }
  }
  const active = new Set<string>();
  for (const ids of chunk([...userIds].sort(), GEO_REEVAL_IN_CHUNK_SIZE)) {
    let subCursor: string | null = null;
    for (let page = 0; ; page += 1) {
      if (page >= GEO_REEVAL_MAX_PAGES) throw subscriberLookupCeiling();
      let query = db
        .from('subscriptions')
        .select('id, user_id')
        .eq('status', 'ACTIVE')
        .in('user_id', ids)
        .order('id', { ascending: true })
        .limit(GEO_REEVAL_MAX_BATCH_SIZE);
      if (subCursor !== null) query = query.gt('id', subCursor);
      const { data, error } = await query;
      if (error) throw subscriberLookupFailed();
      const rows = data ?? [];
      for (const s of rows) active.add(s.user_id);
      if (rows.length < GEO_REEVAL_MAX_BATCH_SIZE) break;
      subCursor = rows[rows.length - 1]!.id;
    }
  }
  return [...active].sort();
}

/** Strictly non-PII columns: zero recipient/flat/street text is read or written back. */
const ADDRESS_REEVAL_COLUMNS = 'id, lat, lng, distance_km, is_serviceable, service_zone_id';
const MAX_DISTANCE_KM = 9999.99;

export type AddressServiceabilityUpdate = {
  id: string;
  is_serviceable: boolean;
  service_zone_id: string | null;
  distance_km: number;
  expected_lat: number;
  expected_lng: number;
};

const boundKm = (km: number): number => (Number.isFinite(km) && km >= 0 ? Math.min(km, MAX_DISTANCE_KM) : 0);

/** Re-evaluates every non-deleted address against active zones via keyset pagination (<= 500 rows/page). */
export async function reevaluateAllActiveAddresses(options: { pageSize?: number } = {}): Promise<AddressReevaluationSummary> {
  const requested = options.pageSize;
  const pageSize =
    typeof requested === 'number' && Number.isFinite(requested)
      ? Math.min(GEO_REEVAL_MAX_BATCH_SIZE, Math.max(1, Math.floor(requested)))
      : GEO_REEVAL_MAX_BATCH_SIZE;
  const db = getAdminClient();

  const { data: zones, error: zoneError } = await db
    .from('service_zones')
    .select('id, name, hub_lat, hub_lng, polygon_geojson')
    .eq('is_active', true);
  if (zoneError) throw new HttpError(500, 'INTERNAL_ERROR', 'Unable to load service zones.');
  const activeZones = zones ?? [];

  let totalEvaluated = 0;
  let updatedCount = 0;
  let serviceableCount = 0;
  let unserviceableCount = 0;
  const newlyUnserviceable: string[] = [];
  let cursor: string | null = null;

  for (let page = 0; ; page += 1) {
    if (page >= GEO_REEVAL_MAX_PAGES) {
      throw new HttpError(500, 'INTERNAL_ERROR', 'Address re-evaluation exceeded its page safety ceiling.');
    }
    let query = db
      .from('addresses')
      .select(ADDRESS_REEVAL_COLUMNS)
      .eq('is_deleted', false)
      .order('id', { ascending: true })
      .limit(pageSize);
    if (cursor !== null) query = query.gt('id', cursor);
    const { data: rows, error } = await query;
    if (error) throw new HttpError(500, 'INTERNAL_ERROR', 'Unable to load addresses for re-evaluation.');
    const batch = rows ?? [];
    const pageUpdates: AddressServiceabilityUpdate[] = [];

    for (const row of batch) {
      totalEvaluated += 1;
      const result = evaluatePointAgainstZones(row.lat, row.lng, activeZones);
      const currentKm = Number(row.distance_km);
      const safeKm = boundKm(currentKm);
      let next: Pick<AddressServiceabilityUpdate, 'is_serviceable' | 'service_zone_id' | 'distance_km'> | null = null;
      if (result.serviceable) {
        serviceableCount += 1;
        if (!row.is_serviceable || row.service_zone_id !== result.serviceZoneId || currentKm !== result.distanceKm) {
          next = { is_serviceable: true, service_zone_id: result.serviceZoneId, distance_km: boundKm(result.distanceKm) };
        }
      } else {
        unserviceableCount += 1;
        if (row.is_serviceable || row.service_zone_id !== null) {
          next = { is_serviceable: false, service_zone_id: null, distance_km: safeKm }; // NOT NULL >= 0
          if (row.is_serviceable) newlyUnserviceable.push(row.id);
        }
      }
      if (next) pageUpdates.push({ id: row.id, ...next, expected_lat: row.lat, expected_lng: row.lng });
    }

    if (pageUpdates.length > 0) {
      // Pure UPDATE RPC (never INSERT): deleted DPDP rows cannot resurrect; moved pins are skipped via CAS.
      const { data: rpcData, error: rpcError } = await db.rpc('rpc_bulk_update_address_serviceability', {
        p_updates: pageUpdates satisfies Json,
      });
      if (rpcError) throw new HttpError(500, 'INTERNAL_ERROR', 'Failed to persist address re-evaluation updates.');
      const reported = (rpcData as { updated_count?: unknown } | null)?.updated_count;
      updatedCount += typeof reported === 'number' && Number.isFinite(reported) ? reported : pageUpdates.length;
    }

    if (batch.length < pageSize) break;
    cursor = batch[batch.length - 1]!.id;
  }

  const affectedSubscriberUserIds =
    newlyUnserviceable.length > 0 ? await findActiveSubscribersForAddresses(newlyUnserviceable) : [];

  return {
    totalEvaluated,
    updatedCount,
    serviceableCount,
    unserviceableCount,
    newlyUnserviceableAddressCount: newlyUnserviceable.length,
    newlyUnserviceableActiveSubscriberCount: affectedSubscriberUserIds.length,
    affectedSubscriberUserIds,
    skipped: false,
  };
}
