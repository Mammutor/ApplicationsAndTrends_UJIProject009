/**
 * Basemap registry and switching.
 *
 *   light     OpenFreeMap Positron (DEFAULT) — muted, so the colored pins pop; lightly tuned
 *             (bluer Tigris, greener parks, darker road labels) for orientation.
 *   streets   OpenFreeMap Liberty — full color streets (its own POI icons are hidden so they
 *             never compete with our pins).
 *   dark      OpenFreeMap Dark — tuned water/labels for legibility; fixes two missing sprite icons.
 *   satellite Esri World Imagery + Esri Boundaries & Places reference overlay (raster), with the
 *             OpenFreeMap glyph server so our labels and cluster counts still render.
 *
 * `setBasemap(map, id)` swaps the style while PRESERVING every app source / layer (ids starting with
 * `sb-`) via `transformStyle`; runtime marker images survive diffs and are re-resolved after full
 * rebuilds (see markers.ts). Our own text layers must use {@link FONT_REGULAR} / {@link FONT_BOLD},
 * which exist on the glyph server (incl. the Arabic ranges; MapLibre 6 shapes Arabic natively).
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { BasemapId } from '../lib/config';
import { getConfig } from '../lib/config';
import type { IconName } from '../lib/icons';
import type { LayerSpecification, SourceSpecification, StyleSpecification } from './types';
import { isAppId } from './util';

/** Glyph server (OpenFreeMap). Fonts available: "Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic". */
export const GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
/** Text font stacks that exist on {@link GLYPHS_URL} (verified, incl. Arabic glyph ranges). */
export const FONT_REGULAR = ['Noto Sans Regular'];
export const FONT_BOLD = ['Noto Sans Bold'];
export const FONT_ITALIC = ['Noto Sans Italic'];

const LINK = (href: string, text: string) =>
  `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

/** Attribution of the OpenFreeMap vector basemaps. */
export const OPENFREEMAP_ATTRIBUTION = [
  LINK('https://openfreemap.org', 'OpenFreeMap'),
  LINK('https://www.openmaptiles.org/', '© OpenMapTiles'),
  `Data from ${LINK('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')}`,
].join(' ');

/** Attribution of the Esri imagery (service text: "Esri, Vantor, Earthstar Geographics, and the GIS User Community"; Vantor = formerly Maxar). */
export const ESRI_IMAGERY_ATTRIBUTION = `Powered by ${LINK('https://www.esri.com/', 'Esri')} · Imagery: Esri, Vantor (Maxar), Earthstar Geographics, and the GIS User Community`;
export const ESRI_REFERENCE_ATTRIBUTION =
  'Labels: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community';

const ESRI_IMAGERY_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_REFERENCE_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';

/** Raster satellite style built from Esri World Imagery + the reference overlay. */
export function satelliteStyle(): StyleSpecification {
  return {
    version: 8,
    name: 'Salam Baghdad satellite',
    glyphs: GLYPHS_URL,
    sources: {
      'esri-imagery': {
        type: 'raster',
        tiles: [ESRI_IMAGERY_TILES],
        tileSize: 256,
        maxzoom: 19,
        attribution: ESRI_IMAGERY_ATTRIBUTION,
      },
      'esri-reference': {
        type: 'raster',
        tiles: [ESRI_REFERENCE_TILES],
        tileSize: 256,
        maxzoom: 19,
        attribution: ESRI_REFERENCE_ATTRIBUTION,
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#24302a' } },
      {
        id: 'esri-imagery',
        type: 'raster',
        source: 'esri-imagery',
        // A touch darker/calmer so white-outlined pins and labels keep their contrast.
        paint: { 'raster-brightness-max': 0.9, 'raster-saturation': -0.12, 'raster-fade-duration': 150 },
      },
      { id: 'esri-reference', type: 'raster', source: 'esri-reference', paint: { 'raster-opacity': 0.92 } },
    ],
  };
}

/** Colors our overlay layers (labels, clusters) use on a basemap. */
export interface OverlayTheme {
  dark: boolean;
  text: string;
  textMuted: string;
  halo: string;
  haloWidth: number;
}

export interface BasemapDef {
  id: BasemapId;
  label: string;
  description: string;
  icon: IconName;
  /** Style URL or a factory for a style object. */
  style: string | (() => StyleSpecification);
  attribution: string;
  /** Thumbnail CSS class (defined in map.css): `sb-basemap-swatch sb-basemap-swatch--<id>`. */
  swatchClass: string;
  theme: OverlayTheme;
}

const LIGHT_THEME: OverlayTheme = { dark: false, text: '#18232d', textMuted: '#4a5661', halo: '#ffffff', haloWidth: 1.6 };

export const BASEMAPS: Readonly<Record<BasemapId, BasemapDef>> = {
  light: {
    id: 'light',
    label: 'Light',
    description: 'Muted map that lets symbols stand out',
    icon: 'sun-high',
    style: 'https://tiles.openfreemap.org/styles/positron',
    attribution: OPENFREEMAP_ATTRIBUTION,
    swatchClass: 'sb-basemap-swatch sb-basemap-swatch--light',
    theme: LIGHT_THEME,
  },
  streets: {
    id: 'streets',
    label: 'Streets',
    description: 'Colorful street map',
    icon: 'map-2',
    style: 'https://tiles.openfreemap.org/styles/liberty',
    attribution: OPENFREEMAP_ATTRIBUTION,
    swatchClass: 'sb-basemap-swatch sb-basemap-swatch--streets',
    theme: LIGHT_THEME,
  },
  dark: {
    id: 'dark',
    label: 'Dark',
    description: 'Low-light map for the evening',
    icon: 'moon-stars',
    style: 'https://tiles.openfreemap.org/styles/dark',
    attribution: OPENFREEMAP_ATTRIBUTION,
    swatchClass: 'sb-basemap-swatch sb-basemap-swatch--dark',
    theme: { dark: true, text: '#f2f5f7', textMuted: '#c3cbd2', halo: 'rgba(8, 12, 16, 0.92)', haloWidth: 1.6 },
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    description: 'Aerial imagery by Esri',
    icon: 'world',
    style: satelliteStyle,
    attribution: ESRI_IMAGERY_ATTRIBUTION,
    swatchClass: 'sb-basemap-swatch sb-basemap-swatch--satellite',
    theme: { dark: true, text: '#ffffff', textMuted: '#eef2f4', halo: 'rgba(0, 0, 0, 0.88)', haloWidth: 1.8 },
  },
};

export const BASEMAP_IDS: readonly BasemapId[] = ['light', 'streets', 'dark', 'satellite'];

export function isBasemapId(x: unknown): x is BasemapId {
  return typeof x === 'string' && (BASEMAP_IDS as readonly string[]).includes(x);
}

/** Definition for an id, falling back to the configured default (then "light"). */
export function getBasemapDef(id?: string | null): BasemapDef {
  if (isBasemapId(id)) return BASEMAPS[id];
  const def = getConfig().defaultBasemap;
  return BASEMAPS[isBasemapId(def) ? def : 'light'];
}

/** The style (URL or object) of a basemap, ready for `new Map({ style })` / `map.setStyle()`. */
export function basemapStyle(id: BasemapId): string | StyleSpecification {
  const s = BASEMAPS[id].style;
  return typeof s === 'function' ? s() : s;
}

// ---------------------------------------------------------------------------------------------
// Style tuning
// ---------------------------------------------------------------------------------------------

type LayerPatch = {
  paint?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  /** Replace the whole paint object instead of merging. */
  replacePaint?: Record<string, unknown>;
};

const TUNING: Partial<Record<BasemapId, Record<string, LayerPatch | 'hide'>>> = {
  light: {
    water: { paint: { 'fill-color': 'rgb(186, 211, 225)' } },
    waterway: { paint: { 'line-color': 'rgb(176, 204, 220)' } },
    park: { paint: { 'fill-color': 'rgb(219, 233, 213)' } },
    'highway-name-major': { paint: { 'text-color': '#56616b' } },
    'highway-name-minor': { paint: { 'text-color': '#5f6a73' } },
    'highway-name-path': { paint: { 'text-color': '#7a838b' } },
    waterway_line_label: { paint: { 'text-color': '#4a6880' } },
    water_name_line_label: { paint: { 'text-color': '#3d5d86' } },
    water_name_point_label: { paint: { 'text-color': '#3d5d86' } },
  },
  streets: {
    // Liberty's own POI icons would compete with (and be confused with) our category pins.
    poi_r20: 'hide',
    poi_r7: 'hide',
    poi_r1: 'hide',
  },
  dark: {
    water: { paint: { 'fill-color': 'rgb(22, 37, 50)' } },
    waterway: { paint: { 'line-color': 'rgb(26, 44, 60)' } },
    landuse_park: { paint: { 'fill-color': 'rgb(24, 33, 26)' } },
    // The sprite has no "wood-pattern": use a flat fill instead (avoids missing-image warnings).
    landcover_wood: { replacePaint: { 'fill-color': 'rgb(26, 30, 26)', 'fill-opacity': 0.45 } },
    highway_name_other: { paint: { 'text-color': '#8d959c' } },
    highway_name_motorway: { paint: { 'text-color': '#8d959c' } },
    water_name: { paint: { 'text-color': '#6f8ca3', 'text-halo-color': 'rgba(0,0,0,0.6)' } },
  },
};

const NUMERIC_COMPARISONS = new Set(['<', '<=', '>', '>=']);

/**
 * Make numeric comparisons on feature properties null-safe: `["<=", ["get", "k"], 6]` becomes
 * `["all", ["has", "k"], ["<=", ["get", "k"], 6]]`. OpenFreeMap's shield layers compare
 * `ref_length` this way, and every road without a ref would otherwise log "Expected value to be of
 * type number, but found null instead" from the worker. The result is unchanged (false either way).
 */
export function guardNullComparisons(expr: unknown): unknown {
  if (!Array.isArray(expr)) return expr;
  const [op, a, b] = expr;
  if (
    expr.length === 3 &&
    typeof op === 'string' &&
    NUMERIC_COMPARISONS.has(op) &&
    Array.isArray(a) &&
    a.length === 2 &&
    a[0] === 'get' &&
    typeof a[1] === 'string' &&
    typeof b === 'number'
  ) {
    return ['all', ['has', a[1]], expr];
  }
  return expr.map(guardNullComparisons);
}

function tuneLayer(id: BasemapId, layer: LayerSpecification): LayerSpecification {
  let out = layer as LayerSpecification & { paint?: Record<string, unknown>; layout?: Record<string, unknown> };
  if ('filter' in out && out.filter) {
    out = { ...out, filter: guardNullComparisons(out.filter) } as typeof out;
  }
  const patch = TUNING[id]?.[layer.id];
  if (patch === 'hide') {
    return { ...out, layout: { ...(out.layout ?? {}), visibility: 'none' } } as LayerSpecification;
  }
  if (patch) {
    // Never emit `layout: undefined` — the style validator rejects it ("object expected").
    const next = { ...out, paint: patch.replacePaint ? { ...patch.replacePaint } : { ...(out.paint ?? {}), ...(patch.paint ?? {}) } } as typeof out;
    if (patch.layout) next.layout = { ...(out.layout ?? {}), ...patch.layout };
    else if (out.layout === undefined) delete next.layout;
    out = next;
  }
  if (id === 'dark' && out.type === 'symbol') {
    // Brighter place labels (stock: rgb(101,101,101) on near-black) and a sprite-name fix.
    const paint = out.paint as Record<string, unknown> | undefined;
    if (paint && paint['text-color'] === 'rgb(101,101,101)') out = { ...out, paint: { ...paint, 'text-color': '#a3abb2' } } as typeof out;
    const layout = out.layout as Record<string, unknown> | undefined;
    if (layout && JSON.stringify(layout['icon-image'] ?? '').includes('circle-11')) {
      out = { ...out, layout: { ...layout, 'icon-image': JSON.parse(JSON.stringify(layout['icon-image']).replace(/circle-11/g, 'circle_11')) } } as typeof out;
    }
  }
  return out as LayerSpecification;
}

/**
 * Prepare a basemap style for our app: tuning, correct attributions, glyphs, and — when `previous` is
 * given — carry over every app source/layer (`sb-*`) so overlays survive the switch untouched.
 */
export function transformBasemapStyle(
  id: BasemapId,
  previous: StyleSpecification | undefined,
  next: StyleSpecification,
): StyleSpecification {
  const def = BASEMAPS[id];
  const sources: Record<string, SourceSpecification> = {};
  for (const [key, src] of Object.entries(next.sources ?? {})) {
    if (isAppId(key)) continue; // never let a basemap shadow our ids
    if (key === 'openmaptiles' && src.type === 'vector') sources[key] = { ...src, attribution: def.attribution };
    else sources[key] = src;
  }
  const layers: LayerSpecification[] = (next.layers ?? []).filter((l) => !isAppId(l.id)).map((l) => tuneLayer(id, l));

  if (previous) {
    for (const [key, src] of Object.entries(previous.sources ?? {})) if (isAppId(key)) sources[key] = src;
    for (const l of previous.layers ?? []) if (isAppId(l.id)) layers.push(l);
  }
  return { ...next, glyphs: next.glyphs ?? GLYPHS_URL, sources, layers };
}

// ---------------------------------------------------------------------------------------------
// Switching + per-map state
// ---------------------------------------------------------------------------------------------

type BasemapListener = (id: BasemapId) => void;
interface BasemapState {
  id: BasemapId;
  seq: number;
  listeners: Set<BasemapListener>;
}
const states = new WeakMap<MlMap, BasemapState>();

function stateOf(map: MlMap): BasemapState {
  let s = states.get(map);
  if (!s) {
    s = { id: getBasemapDef().id, seq: 0, listeners: new Set() };
    states.set(map, s);
  }
  return s;
}

/** @internal Record the basemap a map was created with (called by createMap). */
export function initBasemapState(map: MlMap, id: BasemapId): void {
  stateOf(map).id = id;
}

/** The basemap currently shown (or being switched to) on a map. */
export function getBasemap(map: MlMap): BasemapId {
  return stateOf(map).id;
}

/** Overlay colors for the map's current basemap. */
export function getOverlayTheme(map: MlMap): OverlayTheme {
  return BASEMAPS[getBasemap(map)].theme;
}

/** Subscribe to basemap changes (fired after the new style has loaded). Returns unsubscribe. */
export function onBasemapChange(map: MlMap, listener: BasemapListener): () => void {
  const s = stateOf(map);
  s.listeners.add(listener);
  return () => s.listeners.delete(listener);
}

/**
 * Switch the basemap, keeping all app sources, layers, images and the current selection.
 * No-op when the basemap is already active.
 */
export function setBasemap(map: MlMap, id: BasemapId): void {
  const def = getBasemapDef(id);
  const s = stateOf(map);
  if (s.id === def.id) return;
  s.id = def.id;
  const seq = ++s.seq;
  map.once('style.load', () => {
    if (seq !== s.seq) return; // superseded by a later switch
    for (const fn of [...s.listeners]) {
      try {
        fn(def.id);
      } catch (err) {
        console.error('[map] basemap listener failed', err);
      }
    }
  });
  map.setStyle(basemapStyle(def.id), {
    transformStyle: (previous, next) => transformBasemapStyle(def.id, previous, next),
  });
}
