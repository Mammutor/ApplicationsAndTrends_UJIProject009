/**
 * Map factory — every map in the product (public map, manager, form picker, hub) is created here so
 * they share basemaps, controls, marker images, attribution and accessibility defaults.
 *
 * Importing this module also imports MapLibre's CSS and our map.css (control/popup restyling), so
 * pages never have to import map CSS themselves.
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
// MapLibre 6 builds its worker URL at runtime (new URL(`./${name}`, import.meta.url)), which the
// production bundler cannot see. Import the worker as an asset and hand its URL over explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {
  AttributionControl,
  FullscreenControl,
  GeolocateControl,
  Map as MlMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type ControlPosition,
  type IControl,
  type MapOptions,
} from 'maplibre-gl';
import type { BasemapId } from '../lib/config';
import { BAGHDAD_CENTER, BAGHDAD_MAX_BOUNDS } from '../lib/types';
import {
  basemapStyle,
  getBasemapDef,
  GLYPHS_URL,
  initBasemapState,
  transformBasemapStyle,
} from './basemaps';
import {
  BasemapSwitcherControl,
  decorateBuiltInControls,
  ResetViewControl,
  type BasemapSwitcherOptions,
  type ResetViewOptions,
} from './controls';
import { installMarkerImages, registerMarkerImages, type RegisterMarkerOptions } from './markers';
import type { BBox, StyleSpecification } from './types';

setWorkerUrl(workerUrl);

type Positioned<T = object> = boolean | (T & { position?: ControlPosition });

export interface MapControlsOptions {
  /** Zoom buttons + compass. Default true (top-right). */
  navigation?: Positioned<{ showCompass?: boolean }>;
  /** "Find my location" (MapLibre GeolocateControl, tracking enabled). Default true. */
  geolocate?: Positioned<{ trackUserLocation?: boolean; onOutOfBounds?: () => void; onError?: (message: string) => void }>;
  /** Fullscreen toggle. Default false. */
  fullscreen?: Positioned<{ container?: HTMLElement }>;
  /** Metric scale bar. Default true (bottom-left). */
  scale?: Positioned;
  /** Light / Streets / Dark / Satellite picker. Default true (top-right). */
  basemapSwitcher?: Positioned<BasemapSwitcherOptions>;
  /** Back-to-start button. Default true. */
  resetView?: Positioned<ResetViewOptions>;
}

export interface CreateMapOptions {
  /** Initial basemap. Default: `getConfig().defaultBasemap` ("light"). */
  basemap?: BasemapId;
  /** Default BAGHDAD_CENTER. */
  center?: [number, number];
  /** Default 12 (whole city). */
  zoom?: number;
  /** Fit these bounds initially (overrides center/zoom). */
  bounds?: BBox;
  /** Default 9. */
  minZoom?: number;
  /** Default 19 (satellite imagery limit). */
  maxZoom?: number;
  /** Panning limit. Default BAGHDAD_MAX_BOUNDS; `null` = unlimited. */
  maxBounds?: BBox | null;
  bearing?: number;
  pitch?: number;
  /** Default true. `false` = static map (hero backgrounds); no controls by default. */
  interactive?: boolean;
  /** Ctrl/⌘ + scroll to zoom, two-finger pan on touch (maps embedded in scrolling pages). Default false. */
  cooperativeGestures?: boolean;
  /** Which controls to show; `false` = none. */
  controls?: MapControlsOptions | false;
  /** Attribution style. Default 'compact' (an ⓘ button). */
  attribution?: 'compact' | 'expanded';
  /** Extra attribution HTML (trusted constant strings only). */
  customAttribution?: string | string[];
  /** Marker images to register before `ready`; `false` skips eager registration (still resolved on demand). */
  markers?: RegisterMarkerOptions | false;
  /** Accessible name of the map canvas. Default "Map of Baghdad". */
  ariaLabel?: string;
  /** Escape hatch for any other MapLibre option. */
  mapOptions?: Partial<MapOptions>;
}

export interface MapHandle {
  map: MlMap;
  /** Resolves after the first style load with marker images registered. */
  ready: Promise<MlMap>;
}

/** Minimal style used when the basemap cannot be loaded (offline / blocked): POIs still render. */
export function fallbackStyle(): StyleSpecification {
  return {
    version: 8,
    name: 'Salam Baghdad offline',
    glyphs: GLYPHS_URL,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef0eb' } }],
  };
}

function pos<T extends object>(v: Positioned<T> | undefined, dflt: boolean, fallback: ControlPosition) {
  if (v === undefined ? !dflt : v === false) return null;
  const o = (typeof v === 'object' ? v : {}) as T & { position?: ControlPosition };
  return { opts: o, position: o.position ?? fallback };
}

function addControls(map: MlMap, controls: MapControlsOptions, interactive: boolean): void {
  const add = (ctrl: IControl, position: ControlPosition) => {
    map.addControl(ctrl, position);
  };
  const basemap = pos(controls.basemapSwitcher, interactive, 'top-right');
  if (basemap) add(new BasemapSwitcherControl(basemap.opts), basemap.position);

  const nav = pos(controls.navigation, interactive, 'top-right');
  if (nav) add(new NavigationControl({ showCompass: nav.opts.showCompass ?? true, visualizePitch: true }), nav.position);

  const geo = pos(controls.geolocate, interactive, 'top-right');
  if (geo) {
    const ctrl = new GeolocateControl({
      positionOptions: { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
      trackUserLocation: geo.opts.trackUserLocation ?? true,
      showAccuracyCircle: true,
      fitBoundsOptions: { maxZoom: 16 },
    });
    ctrl.on('outofmaxbounds', () => geo.opts.onOutOfBounds?.());
    ctrl.on('error', (e: { code?: number }) =>
      geo.opts.onError?.(
        e?.code === 1
          ? 'Location access is blocked. Allow it in your browser settings to see where you are.'
          : 'Your location could not be determined right now.',
      ),
    );
    add(ctrl, geo.position);
  }

  const reset = pos(controls.resetView, interactive, 'top-right');
  if (reset) add(new ResetViewControl(reset.opts), reset.position);

  const full = pos(controls.fullscreen, false, 'top-right');
  if (full) add(new FullscreenControl(full.opts.container ? { container: full.opts.container } : {}), full.position);

  const scale = pos(controls.scale, interactive, 'bottom-left');
  if (scale) add(new ScaleControl({ unit: 'metric', maxWidth: 110 }), scale.position);

  decorateBuiltInControls(map.getContainer());
}

/**
 * Create a map synchronously (for components that need the instance immediately, e.g. the location
 * picker). Prefer {@link createMap} when you can await.
 */
export function createMapSync(container: HTMLElement | string, options: CreateMapOptions = {}): MapHandle {
  const basemap = getBasemapDef(options.basemap).id;
  const interactive = options.interactive ?? true;
  const maxBounds = options.maxBounds === undefined ? BAGHDAD_MAX_BOUNDS : options.maxBounds;
  const styleInput = basemapStyle(basemap);
  const styleUrl = typeof styleInput === 'string' ? styleInput : null;

  const map = new MlMap({
    container,
    style: styleInput,
    transformStyle: (previous, next) => transformBasemapStyle(basemap, previous, next),
    center: options.center ?? BAGHDAD_CENTER,
    zoom: options.zoom ?? 12,
    bounds: options.bounds ? [...options.bounds] : undefined,
    fitBoundsOptions: options.bounds ? { padding: 24 } : undefined,
    minZoom: options.minZoom ?? 9,
    maxZoom: options.maxZoom ?? 19,
    maxBounds: maxBounds ? [...maxBounds] : undefined,
    bearing: options.bearing ?? 0,
    pitch: options.pitch ?? 0,
    interactive,
    cooperativeGestures: options.cooperativeGestures ?? false,
    attributionControl: false,
    maplibreLogo: false,
    fadeDuration: 200,
    locale: { 'Map.Title': options.ariaLabel ?? 'Map of Baghdad' },
    ...options.mapOptions,
  });
  initBasemapState(map, basemap);
  // Development only: expose the last created map for debugging in the console / tests.
  if (import.meta.env?.DEV) (window as unknown as { __sbMap?: MlMap }).__sbMap = map;
  installMarkerImages(map);
  map.getContainer().classList.add('sb-map');

  map.addControl(
    new AttributionControl({
      compact: (options.attribution ?? 'compact') === 'compact',
      customAttribution: options.customAttribution,
    }),
    'bottom-right',
  );
  if (options.controls !== false) addControls(map, options.controls ?? {}, interactive);

  // Basemap unreachable (offline, blocked CDN): fall back to a plain style so POIs still show.
  const onError = (ev: unknown) => {
    const e = ev as { error?: { url?: string; status?: number; message?: string }; sourceId?: string };
    // Attaching an 'error' listener silences MapLibre's default console output: keep it visible.
    console.error('[map]', e.error?.message ?? e.error ?? ev);
    if (styleUrl && !e.sourceId && e.error?.url === styleUrl && !map.isStyleLoaded()) {
      console.warn('[map] basemap style could not be loaded, so the offline fallback style is used.');
      map.setStyle(fallbackStyle(), { diff: false, transformStyle: (prev, next) => transformBasemapStyle(basemap, prev, next) });
    }
  };
  map.on('error', onError);

  const markers = options.markers === false ? Promise.resolve() : registerMarkerImages(map, options.markers ?? {});
  const loaded = new Promise<void>((resolve) => {
    if (map.loaded()) resolve();
    else map.once('load', () => resolve());
  });
  const ready = Promise.all([loaded, markers]).then(() => {
    // Compact attribution starts collapsed (MapLibre opens it on load); the ⓘ button expands it.
    map.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')?.classList.remove('maplibregl-compact-show');
    return map;
  });
  return { map, ready };
}

/**
 * Create a map and resolve once it is loaded with marker images registered.
 *
 * ```ts
 * const map = await createMap(el, { controls: { fullscreen: true } });
 * const layer = addPoiLayer(map, { mode: 'public' });
 * ```
 */
export function createMap(container: HTMLElement | string, options: CreateMapOptions = {}): Promise<MlMap> {
  return createMapSync(container, options).ready;
}
