import 'server-only';
import distance from '@turf/distance';

export const MAX_GOOGLE_MAPS_STOPS_PER_CHUNK = 9 as const;

type Hub = { lat: number; lng: number };
type Stop = { id: string; lat: number | null; lng: number | null };

const isValidCoord = (lat: number | null, lng: number | null): lat is number =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  !(lat === 0 && lng === 0);

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function computeNearestNeighborRoute<T extends { id: string; lat: number | null; lng: number | null }>(
  hub: Hub,
  stops: readonly T[],
): Array<T & { route_sequence: number }> {
  const remaining = stops.filter((s) => isValidCoord(s.lat, s.lng)).sort(byId);
  const unroutable = stops.filter((s) => !isValidCoord(s.lat, s.lng)).sort(byId);
  const ordered: T[] = [];
  let current: [number, number] = [hub.lng, hub.lat];
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    remaining.forEach((s, i) => {
      const d = distance(current, [s.lng as number, s.lat as number], { units: 'kilometers' });
      // `remaining` is id-sorted, so strict `<` keeps the smallest id on ties.
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    });
    const [next] = remaining.splice(bestIdx, 1) as [T];
    ordered.push(next);
    current = [next.lng as number, next.lat as number];
  }
  return [...ordered, ...unroutable].map((s, i) => ({ ...s, route_sequence: i + 1 }));
}

export function buildGoogleMapsStopUrl(lat: number | null, lng: number | null): string | null {
  if (!isValidCoord(lat, lng)) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
}

export interface GoogleMapsChunk {
  label: string;
  startStop: number;
  endStop: number;
  stopIds: string[];
  url: string;
}

export function buildGoogleMapsChunkedRoutes(hub: Hub | null, orderedStops: readonly Stop[]): GoogleMapsChunk[] {
  const valid = orderedStops.filter((s) => isValidCoord(s.lat, s.lng));
  const chunks: GoogleMapsChunk[] = [];
  for (let offset = 0; offset < valid.length; offset += MAX_GOOGLE_MAPS_STOPS_PER_CHUNK) {
    const group = valid.slice(offset, offset + MAX_GOOGLE_MAPS_STOPS_PER_CHUNK);
    const last = group[group.length - 1] as Stop;
    const point = (s: { lat: number | null; lng: number | null }) => `${s.lat},${s.lng}`;
    let url = 'https://www.google.com/maps/dir/?api=1';
    const origin = offset === 0 ? hub : (valid[offset - 1] as Stop);
    if (origin) url += `&origin=${point(origin)}`;
    url += `&destination=${point(last)}`;
    if (group.length > 1) url += `&waypoints=${group.slice(0, -1).map(point).join('|')}`;
    url += '&travelmode=driving';
    const startStop = offset + 1;
    const endStop = offset + group.length;
    chunks.push({
      label: `Stops ${startStop}–${endStop}`,
      startStop,
      endStop,
      stopIds: group.map((s) => s.id),
      url,
    });
  }
  return chunks;
}
