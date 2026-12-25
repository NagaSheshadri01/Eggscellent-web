'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import type { GeoJSONSource, Map as MlMap, Marker as MlMarker, StyleSpecification } from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ServiceZonePolygon } from '@/shared/schemas/admin-config';
import {
  DEFAULT_CENTER,
  OPENFREEMAP_STYLE_URL,
  TILE_FAILOVER_MS,
  createFallbackRasterStyle,
  type LatLng,
} from './AddressPinPicker';

export type Vertex = [number, number];
export type ClosedPolygon = { type: 'Polygon'; coordinates: Vertex[][] };

/** `>= 3` distinct `[lng, lat]` vertices -> closed GeoJSON Polygon; otherwise `null`. */
export function buildClosedPolygonFromVertices(vertices: Vertex[]): ClosedPolygon | null {
  const first = vertices[0];
  if (!first || vertices.length < 3) return null;
  const distinct = new Set(vertices.map((v) => `${v[0]},${v[1]}`));
  if (distinct.size < 3) return null;
  return { type: 'Polygon', coordinates: [[...vertices, first]] };
}

export function verticesFromPolygon(polygon: ServiceZonePolygon | null): Vertex[] {
  if (!polygon || polygon.type !== 'Polygon') return [];
  const ring = polygon.coordinates[0];
  if (!ring) return [];
  return ring.slice(0, -1).map((p) => [p[0], p[1]] as Vertex);
}

type Mode = 'vertex' | 'hub';

interface Props {
  polygon: ServiceZonePolygon | null;
  hub: LatLng | null;
  onChangePolygon: (polygon: ServiceZonePolygon | null) => void;
  onChangeHub: (hub: LatLng) => void;
}

const SOURCE_ID = 'zone-editor';

function buildFeatures(polygon: ServiceZonePolygon | null, vertices: Vertex[]) {
  const features: unknown[] = [];
  if (polygon) {
    features.push({ type: 'Feature', properties: {}, geometry: polygon });
  } else if (vertices.length >= 2) {
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: vertices } });
  }
  for (const v of vertices) {
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: v } });
  }
  return { type: 'FeatureCollection' as const, features };
}

const toolbarBtn =
  'min-h-9 rounded-md border border-line bg-white px-3 py-1.5 text-xs font-bold text-forest hover:bg-pale-green focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold';

export default function ServiceZoneEditorMap({ polygon, hub, onChangePolygon, onChangeHub }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<MlMarker | null>(null);
  const modeRef = useRef<Mode>('vertex');
  const polygonRef = useRef(polygon);
  const verticesRef = useRef<Vertex[]>(verticesFromPolygon(polygon));
  const hubRef = useRef(hub);
  const onChangePolygonRef = useRef(onChangePolygon);
  const onChangeHubRef = useRef(onChangeHub);
  const redrawRef = useRef<() => void>(() => undefined);
  const [mode, setMode] = useState<Mode>('vertex');
  const [vertices, setVertices] = useState<Vertex[]>(() => verticesFromPolygon(polygon));
  const [fellBack, setFellBack] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    onChangePolygonRef.current = onChangePolygon;
    onChangeHubRef.current = onChangeHub;
  }, [onChangePolygon, onChangeHub]);

  const commit = useCallback((next: Vertex[]) => {
    verticesRef.current = next;
    setVertices(next);
    onChangePolygonRef.current(buildClosedPolygonFromVertices(next));
  }, []);

  // Mount the map once.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const container = containerRef.current;
    if (!container) return;

    import('maplibre-gl')
      .then((mod) => {
        if (cancelled) return;
        const ml = (mod as unknown as { default?: typeof mod }).default ?? mod;
        const start = hubRef.current ?? DEFAULT_CENTER;
        let map: MlMap;
        try {
          map = new ml.Map({
            container,
            style: OPENFREEMAP_STYLE_URL,
            center: [start.lng, start.lat],
            zoom: 13,
          });
        } catch {
          setWebglFailed(true);
          return;
        }
        mapRef.current = map;
        const marker = new ml.Marker({ draggable: true }).setLngLat([start.lng, start.lat]).addTo(map);
        markerRef.current = marker;

        const redraw = () => {
          const source = map.getSource(SOURCE_ID) as GeoJSONSource | undefined;
          source?.setData(buildFeatures(polygonRef.current, verticesRef.current) as never);
        };
        redrawRef.current = redraw;

        const ensureLayers = () => {
          if (map.getSource(SOURCE_ID)) return;
          map.addSource(SOURCE_ID, { type: 'geojson', data: buildFeatures(polygonRef.current, verticesRef.current) as never });
          map.addLayer({
            id: 'zone-fill',
            type: 'fill',
            source: SOURCE_ID,
            filter: ['==', '$type', 'Polygon'],
            paint: { 'fill-color': '#0a3622', 'fill-opacity': 0.18 },
          });
          map.addLayer({
            id: 'zone-line',
            type: 'line',
            source: SOURCE_ID,
            filter: ['!=', '$type', 'Point'],
            paint: { 'line-color': '#0a3622', 'line-width': 2 },
          });
          map.addLayer({
            id: 'zone-vertices',
            type: 'circle',
            source: SOURCE_ID,
            filter: ['==', '$type', 'Point'],
            paint: { 'circle-radius': 5, 'circle-color': '#f4b41a', 'circle-stroke-color': '#0a3622', 'circle-stroke-width': 2 },
          });
        };
        map.on('style.load', ensureLayers);

        let loaded = false;
        let fellBackLocal = false;
        const failover = () => {
          if (cancelled || loaded || fellBackLocal) return;
          fellBackLocal = true;
          if (timer) clearTimeout(timer);
          map.setStyle(createFallbackRasterStyle() as unknown as StyleSpecification);
          setFellBack(true);
        };
        timer = setTimeout(failover, TILE_FAILOVER_MS);
        map.on('load', () => {
          loaded = true;
          if (timer) clearTimeout(timer);
        });
        map.on('error', failover);

        map.on('click', (event) => {
          const { lng, lat } = event.lngLat;
          if (modeRef.current === 'hub') {
            marker.setLngLat([lng, lat]);
            onChangeHubRef.current({ lat, lng });
          } else {
            commit([...verticesRef.current, [lng, lat]]);
          }
        });
        marker.on('dragend', () => {
          const { lat, lng } = marker.getLngLat();
          onChangeHubRef.current({ lat, lng });
        });
      })
      .catch(() => setWebglFailed(true));

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      markerRef.current = null;
      try {
        mapRef.current?.remove();
      } catch {
        mapRef.current = null;
      }
      mapRef.current = null;
    };
  }, [commit]);

  // External polygon changes (JSON textarea, switching zones) re-seed the vertex list.
  useEffect(() => {
    polygonRef.current = polygon;
    const built = buildClosedPolygonFromVertices(verticesRef.current);
    if (JSON.stringify(built) !== JSON.stringify(polygon) && !(polygon === null && verticesRef.current.length < 3)) {
      const next = verticesFromPolygon(polygon);
      verticesRef.current = next;
      setVertices(next);
    }
    redrawRef.current();
  }, [polygon]);

  useEffect(() => {
    redrawRef.current();
  }, [vertices]);

  useEffect(() => {
    hubRef.current = hub;
    if (hub) markerRef.current?.setLngLat([hub.lng, hub.lat]);
  }, [hub]);

  function chooseMode(next: Mode) {
    modeRef.current = next;
    setMode(next);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={mode === 'vertex'} onClick={() => chooseMode('vertex')} className={`${toolbarBtn} ${mode === 'vertex' ? 'bg-pale-green' : ''}`}>
          Click to Add Polygon Vertices
        </button>
        <button type="button" aria-pressed={mode === 'hub'} onClick={() => chooseMode('hub')} className={`${toolbarBtn} ${mode === 'hub' ? 'bg-pale-green' : ''}`}>
          Click/Drag to Move Hub Pin
        </button>
        <button type="button" onClick={() => commit(verticesRef.current.slice(0, -1))} disabled={vertices.length === 0} className={toolbarBtn}>
          Undo Vertex
        </button>
        <button
          type="button"
          onClick={() => {
            commit([]);
            onChangePolygonRef.current(null);
          }}
          className={toolbarBtn}
        >
          Clear Polygon
        </button>
      </div>
      {webglFailed ? (
        <p className="rounded-md bg-pale-yellow px-3 py-2 text-xs text-forest">
          The map could not load on this device. Edit the GeoJSON and hub coordinates manually below.
        </p>
      ) : (
        <div className="relative overflow-hidden rounded-md border border-line">
          <div ref={containerRef} className="h-80 w-full" aria-label="Map: draw the service zone polygon and place the hub pin" />
          {fellBack ? <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] text-muted">Backup map</span> : null}
        </div>
      )}
      <p className="text-xs text-muted">{vertices.length} vertices placed{vertices.length < 3 ? ' (at least 3 needed)' : ''}.</p>
    </div>
  );
}
