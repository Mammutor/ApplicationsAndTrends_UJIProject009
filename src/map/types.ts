/**
 * Shared types of the map core.
 *
 * Style-spec types are re-exported from `@maplibre/maplibre-gl-style-spec` (a dependency of
 * maplibre-gl, type-only import, erased at build time) so the rest of src/map imports them
 * from ONE place.
 */
export type {
  CircleLayerSpecification,
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSourceSpecification,
  LayerSpecification,
  RasterSourceSpecification,
  SourceSpecification,
  StyleSpecification,
  SymbolLayerSpecification,
} from '@maplibre/maplibre-gl-style-spec';

/** A WGS84 position with the same field names as `Poi` (`lon`, `lat`). */
export interface LngLatValue {
  lon: number;
  lat: number;
}

/** Anything we accept as a position: `{ lon, lat }`, MapLibre's `{ lng, lat }` or a `[lon, lat]` tuple. */
export type LngLatInput = LngLatValue | { lng: number; lat: number } | readonly [number, number];

/** [west, south, east, north] in degrees. */
export type BBox = readonly [number, number, number, number];

/** Normalize any accepted position to `{ lon, lat }`; returns null for invalid / non-finite input. */
export function toLngLatValue(input: LngLatInput | null | undefined): LngLatValue | null {
  if (!input) return null;
  let lon: number;
  let lat: number;
  if (Array.isArray(input)) {
    lon = Number(input[0]);
    lat = Number(input[1]);
  } else if ('lon' in input) {
    lon = Number(input.lon);
    lat = Number(input.lat);
  } else if ('lng' in input) {
    lon = Number(input.lng);
    lat = Number(input.lat);
  } else {
    return null;
  }
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lon, lat };
}

/** True when the position lies inside the bbox (inclusive). */
export function isInBBox(p: LngLatValue, [w, s, e, n]: BBox): boolean {
  return p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n;
}
