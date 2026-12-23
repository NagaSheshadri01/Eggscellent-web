import 'server-only';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import distance from '@turf/distance';
import { HttpError } from '@/server/http/errors';
import { getAdminClient } from '@/server/supabase/adminClient';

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
}

export function validateServiceZoneGeometry(polygonGeoJson: unknown, hubLat: number, hubLng: number): ZonePolygon {
  if (!isFiniteNumber(hubLat) || hubLat < -90 || hubLat > 90 || !isFiniteNumber(hubLng) || hubLng < -180 || hubLng > 180) {
    invalid('Hub coordinates are invalid.');
  }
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
