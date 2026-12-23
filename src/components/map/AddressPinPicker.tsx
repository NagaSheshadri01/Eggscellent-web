'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';

export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const TILE_FAILOVER_MS = 4000;
/** Alwal / Kompally hub. */
export const DEFAULT_CENTER = { lat: 17.5042, lng: 78.4983 } as const;
const DEFAULT_ZOOM = 14;

export interface LatLng {
  lat: number;
  lng: number;
}

/** OSM raster over CARTO raster: if OSM tiles fail, CARTO shows through. Hosts match the CSP in next.config.ts. */
export function createFallbackRasterStyle() {
  return {
    version: 8 as const,
    sources: {
      'carto-fallback': {
        type: 'raster' as const,
        tiles: [
          'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
          'https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
        ],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors © CARTO',
      },
      'osm-fallback': {
        type: 'raster' as const,
        tiles: [
          'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
          'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
          'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png',
        ],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors',
      },
    },
    layers: [
      { id: 'carto-fallback', type: 'raster' as const, source: 'carto-fallback' },
      { id: 'osm-fallback', type: 'raster' as const, source: 'osm-fallback' },
    ],
  };
}

interface MapEventLike {
  lngLat?: { lat: number; lng: number };
}
interface MarkerLike {
  setLngLat(lngLat: [number, number]): MarkerLike;
  addTo(map: MapLike): MarkerLike;
  getLngLat(): { lat: number; lng: number };
  on(type: 'dragend', listener: () => void): MarkerLike;
}
interface MapLike {
  on(type: string, listener: (event: MapEventLike) => void): unknown;
  setStyle(style: unknown): unknown;
  jumpTo(options: { center: [number, number] }): unknown;
  remove(): void;
}
export interface MapLibreLike {
  Map: new (options: { container: HTMLElement; style: unknown; center: [number, number]; zoom: number }) => MapLike;
  Marker: new (options: { draggable: boolean }) => MarkerLike;
}

export interface PinMapController {
  setPosition(position: LatLng): void;
  destroy(): void;
}

export interface PinMapOptions {
  maplibre: MapLibreLike;
  container: HTMLElement;
  initial: LatLng | null;
  onChange: (position: LatLng) => void;
  onFallback: () => void;
  onWebglError: () => void;
}

/** Builds the map, marker and 4 s OpenFreeMap → OSM/CARTO failover. Returns null if WebGL init fails. */
export function createPinMap(options: PinMapOptions): PinMapController | null {
  const { maplibre, container, onChange, onFallback, onWebglError } = options;
  const start = options.initial ?? DEFAULT_CENTER;
  let map: MapLike;
  let marker: MarkerLike;
  try {
    map = new maplibre.Map({
      container,
      style: OPENFREEMAP_STYLE_URL,
      center: [start.lng, start.lat],
      zoom: DEFAULT_ZOOM,
    });
    marker = new maplibre.Marker({ draggable: true }).setLngLat([start.lng, start.lat]).addTo(map);
  } catch {
    onWebglError();
    return null;
  }

  let loaded = false;
  let fellBack = false;
  let destroyed = false;
  const failover = () => {
    if (destroyed || loaded || fellBack) return;
    fellBack = true;
    clearTimeout(timer);
    map.setStyle(createFallbackRasterStyle());
    onFallback();
  };
  const timer = setTimeout(failover, TILE_FAILOVER_MS);

  map.on('load', () => {
    loaded = true;
    clearTimeout(timer);
  });
  map.on('error', failover);
  map.on('click', (event) => {
    if (!event.lngLat) return;
    const position = { lat: event.lngLat.lat, lng: event.lngLat.lng };
    marker.setLngLat([position.lng, position.lat]);
    onChange(position);
  });
  marker.on('dragend', () => {
    const { lat, lng } = marker.getLngLat();
    onChange({ lat, lng });
  });

  return {
    setPosition(position) {
      marker.setLngLat([position.lng, position.lat]);
      map.jumpTo({ center: [position.lng, position.lat] });
    },
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      map.remove();
    },
  };
}

export interface GeolocationLike {
  getCurrentPosition(
    success: (position: { coords: { latitude: number; longitude: number } }) => void,
    failure: (error: { code?: number }) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ): void;
}

export function gpsErrorMessage(code: number | undefined): string {
  if (code === 1) return 'Location permission was denied. Tap the map to place your pin instead.';
  if (code === 3) return 'Locating you took too long. Tap the map to place your pin instead.';
  return 'Your location is unavailable. Tap the map to place your pin instead.';
}

export function locateWithGps(geolocation: GeolocationLike | undefined): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (!geolocation) {
      reject(new Error('GPS is not supported on this device. Tap the map to place your pin instead.'));
      return;
    }
    geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      (error) => reject(new Error(gpsErrorMessage(error.code))),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  });
}

interface AddressPinPickerProps {
  value: LatLng | null;
  onChange: (position: LatLng) => void;
}

export default function AddressPinPicker({ value, onChange }: AddressPinPickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<PinMapController | null>(null);
  const onChangeRef = useRef(onChange);
  const initialRef = useRef(value);
  const [fellBack, setFellBack] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    if (!container) return;
    import('maplibre-gl')
      .then((module) => {
        if (cancelled) return;
        const loadedModule = module as unknown as MapLibreLike & { default?: MapLibreLike };
        const maplibre = loadedModule.Map ? loadedModule : (loadedModule.default as MapLibreLike);
        controllerRef.current = createPinMap({
          maplibre,
          container,
          initial: initialRef.current,
          onChange: (position) => onChangeRef.current(position),
          onFallback: () => setFellBack(true),
          onWebglError: () => setWebglFailed(true),
        });
      })
      .catch(() => setWebglFailed(true));
    return () => {
      cancelled = true;
      controllerRef.current?.destroy();
      controllerRef.current = null;
    };
  }, []);

  async function useGps() {
    setGpsError(null);
    setLocating(true);
    try {
      const position = await locateWithGps(typeof navigator === 'undefined' ? undefined : navigator.geolocation);
      controllerRef.current?.setPosition(position);
      onChangeRef.current(position);
    } catch (err) {
      setGpsError(err instanceof Error ? err.message : gpsErrorMessage(undefined));
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={useGps}
        disabled={locating}
        className="min-h-11 w-full rounded-[16px] border border-forest bg-white px-4 text-sm font-semibold text-forest hover:bg-pale-green-hover disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
      >
        {locating ? 'Finding your location…' : 'Use My Current GPS Location'}
      </button>
      {gpsError ? (
        <p role="alert" className="text-xs text-cutoff">
          {gpsError}
        </p>
      ) : null}
      {webglFailed ? (
        <p className="rounded-[12px] bg-pale-yellow px-3 py-2 text-xs text-forest">
          The map could not load on this device. Use GPS above — you can still save your address.
        </p>
      ) : (
        <div className="relative overflow-hidden rounded-[16px] border border-line">
          <div ref={containerRef} className="h-56 w-full" aria-label="Map: tap or drag the pin to your doorstep" />
          {fellBack ? (
            <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] text-muted">
              Backup map
            </span>
          ) : null}
        </div>
      )}
      <p className="text-xs text-muted">
        {value ? `Pin at ${value.lat.toFixed(5)}, ${value.lng.toFixed(5)}` : 'Tap the map or drag the pin to your doorstep.'}
      </p>
    </div>
  );
}
