/**
 * Clustered POI layer with category/status pins, name labels, selection and filtering.
 *
 *   const layer = addPoiLayer(map, { mode: 'public', onSelect: (poi) => … });
 *   layer.setData(pois);
 *   layer.setFilter({ categories: ['cafe', 'hotel'] });
 *   layer.select('osm-node-123', { fly: true, openPopup: true });
 *
 * Sources / layers (all prefixed `sb-`, so they survive basemap switches — see basemaps.ts):
 *   sb-pois           clustered GeoJSON of the filtered POIs
 *     sb-poi-clusters       cluster circles          sb-poi-cluster-count   count label
 *     sb-poi-pins           category pins            sb-poi-labels          names (zoom ≥ 15)
 *   sb-poi-emphasis   unclustered POIs of `emphasizeStatus` (manager: pending always visible)
 *     sb-poi-emphasis-pulse / sb-poi-emphasis-pins
 *   sb-poi-selected   the selected POI (never hidden inside a cluster)
 *     sb-poi-selected-halo / sb-poi-selected-pin
 */
import type { Feature, FeatureCollection, Point } from 'geojson';
import type { GeoJSONSource, Map as MlMap, MapGeoJSONFeature, MapMouseEvent, Popup } from 'maplibre-gl';
import { getCategory } from '../lib/categories';
import type { CategoryId, Poi, PoiStatus } from '../lib/types';
import { BAGHDAD_BBOX } from '../lib/types';
import { FONT_BOLD, FONT_REGULAR, getOverlayTheme, onBasemapChange } from './basemaps';
import { markerImageId, PIN_ICON_OFFSET } from './markers';
import { SELECTED_PIN_SCALE, showPoiPopup, type PoiPopupOptions } from './popup';
import type { ExpressionSpecification, LayerSpecification } from './types';
import { Disposer, hexToRgba, motionDuration } from './util';

export interface PoiFilter {
  categories?: readonly CategoryId[];
  statuses?: readonly PoiStatus[];
  ids?: readonly string[];
  predicate?: (poi: Poi) => boolean;
}

export interface PoiLayerOptions {
  /** Prefix for source/layer ids (default 'sb-poi'); only needed for two layers on one map. */
  id?: string;
  /** 'public' = category pins; 'manager' = status-styled pins. */
  mode: 'public' | 'manager';
  /** Cluster nearby pins. Default true. */
  cluster?: boolean;
  /** Pixel radius of clusters. Default 48. */
  clusterRadius?: number;
  /** Show name labels at zoom ≥ 15. Default true. */
  labels?: boolean;
  /** Manager: POIs with this status are never clustered, drawn on top with a pulse. */
  emphasizeStatus?: PoiStatus;
  /** Fit the map to the data the first time `setData` is called. Default false. */
  fitOnFirstData?: boolean;
  /** Padding for fitTo / fitOnFirstData. Default 48. */
  fitPadding?: number | { top: number; bottom: number; left: number; right: number };
  /** Open the POI popup on click (default true); set false to render your own panel in onSelect. */
  popup?: boolean | Omit<PoiPopupOptions, 'onClose'>;
  onSelect?: (poi: Poi | null) => void;
  onHover?: (poi: Poi | null) => void;
}

export interface SelectOptions {
  /** Fly to the POI. Default true. */
  fly?: boolean;
  /** Zoom used when flying (default: max(current, 15.5)). */
  zoom?: number;
  /** Open the popup (default: the layer's `popup` option). */
  openPopup?: boolean;
}

export interface PoiLayer {
  readonly map: MlMap;
  setData(pois: readonly Poi[]): void;
  getData(): readonly Poi[];
  setFilter(filter: PoiFilter | null): void;
  getFilter(): PoiFilter | null;
  /** POIs that pass the current filter. */
  getFiltered(): readonly Poi[];
  select(id: string | null, opts?: SelectOptions): void;
  getSelected(): Poi | null;
  /** POIs (filtered) whose coordinates are inside the current viewport. */
  getVisiblePois(): Poi[];
  fitTo(pois?: readonly Poi[], opts?: { maxZoom?: number; animate?: boolean }): void;
  destroy(): void;
}

interface PoiProps {
  id: string;
  name: string;
  category: CategoryId;
  status: PoiStatus;
  icon: string;
  sort: number;
}

const CLUSTER_SMALL = 10;
const CLUSTER_LARGE = 50;

function passes(poi: Poi, f: PoiFilter | null): boolean {
  if (!f) return true;
  if (f.categories && !f.categories.includes(poi.category)) return false;
  if (f.statuses && !f.statuses.includes(poi.status)) return false;
  if (f.ids && !f.ids.includes(poi.id)) return false;
  if (f.predicate && !f.predicate(poi)) return false;
  return true;
}

function toFeature(poi: Poi, mode: 'public' | 'manager'): Feature<Point, PoiProps> {
  const status = mode === 'manager' ? poi.status : undefined;
  return {
    type: 'Feature',
    id: undefined,
    geometry: { type: 'Point', coordinates: [poi.lon, poi.lat] },
    properties: {
      id: poi.id,
      name: poi.name,
      category: getCategory(poi.category).id,
      status: poi.status,
      icon: markerImageId(poi.category, status),
      sort: status === 'pending' ? 3 : status === 'rejected' ? 1 : 2,
    },
  };
}

function collection(features: Feature[]): FeatureCollection {
  return { type: 'FeatureCollection', features };
}

/** Add the POI layer to a loaded map. */
export function addPoiLayer(map: MlMap, options: PoiLayerOptions): PoiLayer {
  const P = options.id ?? 'sb-poi';
  const SRC = `${P}s`;
  const SRC_EMPH = `${P}-emphasis`;
  const SRC_SEL = `${P}-selected`;
  const L = {
    clusters: `${P}-clusters`,
    count: `${P}-cluster-count`,
    pins: `${P}-pins`,
    labels: `${P}-labels`,
    emphPulse: `${P}-emphasis-pulse`,
    emphPins: `${P}-emphasis-pins`,
    selHalo: `${P}-selected-halo`,
    selPin: `${P}-selected-pin`,
  };
  const mode = options.mode;
  const cluster = options.cluster ?? true;
  const labels = options.labels ?? true;
  const emphasize = options.emphasizeStatus;
  const disposer = new Disposer();

  let all: readonly Poi[] = [];
  let filter: PoiFilter | null = null;
  let filtered: readonly Poi[] = [];
  let byId = new Map<string, Poi>();
  let selectedId: string | null = null;
  let popup: Popup | null = null;
  let hoverId: string | null = null;
  let firstData = true;
  let destroyed = false;

  const pinSize: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 10, 0.62, 13, 0.78, 16, 1];

  function addSources(): void {
    if (!map.getSource(SRC)) {
      map.addSource(SRC, {
        type: 'geojson',
        data: collection([]),
        cluster,
        clusterRadius: options.clusterRadius ?? 48,
        clusterMaxZoom: 16,
        promoteId: 'id',
      });
    }
    if (!map.getSource(SRC_EMPH)) map.addSource(SRC_EMPH, { type: 'geojson', data: collection([]), promoteId: 'id' });
    if (!map.getSource(SRC_SEL)) map.addSource(SRC_SEL, { type: 'geojson', data: collection([]), promoteId: 'id' });
  }

  function themed(): { text: string; halo: string; haloWidth: number } {
    const t = getOverlayTheme(map);
    return { text: t.text, halo: t.halo, haloWidth: t.haloWidth };
  }

  function layerSpecs(): LayerSpecification[] {
    const theme = themed();
    const primary = getComputedStyle(document.documentElement).getPropertyValue('--sb-color-primary').trim() || '#0e5a73';
    const specs: LayerSpecification[] = [];
    if (cluster) {
      specs.push(
        {
          id: L.clusters,
          type: 'circle',
          source: SRC,
          filter: ['has', 'point_count'],
          paint: {
            // Minimal: white discs with a thin primary ring; size alone carries the count.
            'circle-color': '#ffffff',
            'circle-radius': ['step', ['get', 'point_count'], 14, CLUSTER_SMALL, 17, CLUSTER_LARGE, 21],
            'circle-stroke-width': ['step', ['get', 'point_count'], 1.5, CLUSTER_LARGE, 2],
            'circle-stroke-color': primary,
            'circle-opacity': 1,
          },
        },
        {
          id: L.count,
          type: 'symbol',
          source: SRC,
          filter: ['has', 'point_count'],
          layout: {
            'text-field': ['get', 'point_count_abbreviated'],
            'text-font': FONT_BOLD,
            'text-size': ['step', ['get', 'point_count'], 12, CLUSTER_LARGE, 13],
            'text-allow-overlap': true,
            'text-ignore-placement': true,
          },
          paint: { 'text-color': primary },
        },
      );
    }
    specs.push({
      id: L.pins,
      type: 'symbol',
      source: SRC,
      filter: cluster ? ['!', ['has', 'point_count']] : ['all'],
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-size': pinSize,
        'icon-anchor': 'bottom',
        'icon-offset': PIN_ICON_OFFSET,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'symbol-sort-key': ['-', 10, ['get', 'sort']],
        'icon-padding': 0,
      },
      paint: {
        'icon-opacity': mode === 'manager' ? ['case', ['==', ['get', 'status'], 'rejected'], 0.72, 1] : 1,
      },
    });
    if (labels) {
      specs.push({
        id: L.labels,
        type: 'symbol',
        source: SRC,
        minzoom: 15,
        filter: cluster ? ['!', ['has', 'point_count']] : ['all'],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT_REGULAR,
          'text-size': ['interpolate', ['linear'], ['zoom'], 15, 11.5, 18, 13.5],
          'text-anchor': 'top',
          'text-offset': [0, 0.55],
          'text-max-width': 9,
          'text-optional': true,
          'text-padding': 2,
        },
        paint: {
          'text-color': theme.text,
          'text-halo-color': theme.halo,
          'text-halo-width': theme.haloWidth,
          'text-halo-blur': 0.4,
        },
      });
    }
    if (emphasize) {
      const color = emphasize === 'pending' ? '#b86e00' : emphasize === 'rejected' ? '#c93a3a' : '#1f9254';
      specs.push(
        {
          id: L.emphPulse,
          type: 'circle',
          source: SRC_EMPH,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 9, 16, 16],
            'circle-color': color,
            'circle-opacity': 0.22,
            'circle-stroke-color': color,
            'circle-stroke-width': 1.5,
            'circle-stroke-opacity': 0.55,
            'circle-translate': [0, -4],
          },
        },
        {
          id: L.emphPins,
          type: 'symbol',
          source: SRC_EMPH,
          layout: {
            'icon-image': ['get', 'icon'],
            'icon-size': pinSize,
            'icon-anchor': 'bottom',
            'icon-offset': PIN_ICON_OFFSET,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'text-field': labels ? ['get', 'name'] : '',
            'text-font': FONT_REGULAR,
            'text-size': 11.5,
            'text-anchor': 'top',
            'text-offset': [0, 0.55],
            'text-max-width': 9,
            'text-optional': true,
          },
          paint: { 'text-color': theme.text, 'text-halo-color': theme.halo, 'text-halo-width': theme.haloWidth },
        },
      );
    }
    specs.push(
      {
        id: L.selHalo,
        type: 'circle',
        source: SRC_SEL,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 16, 16, 24],
          'circle-color': hexToRgba(primary, 0.18),
          'circle-stroke-color': primary,
          'circle-stroke-width': 2,
          'circle-translate': [0, -6],
          'circle-pitch-alignment': 'map',
        },
      },
      {
        id: L.selPin,
        type: 'symbol',
        source: SRC_SEL,
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.62 * SELECTED_PIN_SCALE, 16, SELECTED_PIN_SCALE],
          'icon-anchor': 'bottom',
          'icon-offset': PIN_ICON_OFFSET,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'text-field': ['get', 'name'],
          'text-font': FONT_BOLD,
          'text-size': 12.5,
          'text-anchor': 'top',
          'text-offset': [0, 0.6],
          'text-max-width': 10,
          'text-optional': true,
          'text-allow-overlap': true,
        },
        paint: { 'text-color': theme.text, 'text-halo-color': theme.halo, 'text-halo-width': theme.haloWidth + 0.4 },
      },
    );
    return specs;
  }

  function addLayers(): void {
    for (const spec of layerSpecs()) if (!map.getLayer(spec.id)) map.addLayer(spec);
  }

  function applyTheme(): void {
    const theme = themed();
    for (const id of [L.labels, L.emphPins, L.selPin]) {
      if (!map.getLayer(id)) continue;
      map.setPaintProperty(id, 'text-color', theme.text);
      map.setPaintProperty(id, 'text-halo-color', theme.halo);
      map.setPaintProperty(id, 'text-halo-width', id === L.selPin ? theme.haloWidth + 0.4 : theme.haloWidth);
    }
  }

  function source(id: string): GeoJSONSource | undefined {
    return map.getSource(id) as GeoJSONSource | undefined;
  }

  function pushData(): void {
    filtered = all.filter((p) => passes(p, filter));
    byId = new Map(filtered.map((p) => [p.id, p]));
    const main: Feature[] = [];
    const emph: Feature[] = [];
    for (const poi of filtered) {
      const f = toFeature(poi, mode);
      if (emphasize && poi.status === emphasize) emph.push(f);
      else main.push(f);
    }
    void source(SRC)?.setData(collection(main));
    void source(SRC_EMPH)?.setData(collection(emph));
    if (selectedId && !byId.has(selectedId)) select(null);
    else pushSelected();
  }

  function pushSelected(): void {
    const poi = selectedId ? byId.get(selectedId) : undefined;
    void source(SRC_SEL)?.setData(collection(poi ? [toFeature(poi, mode)] : []));
    // The regular pin of the selected POI is hidden so the enlarged one is not drawn twice.
    const hide: ExpressionSpecification = selectedId ? ['!=', ['get', 'id'], selectedId] : ['literal', true];
    const base: ExpressionSpecification = cluster ? ['!', ['has', 'point_count']] : ['literal', true];
    for (const id of [L.pins, L.labels]) if (map.getLayer(id)) map.setFilter(id, ['all', base, hide]);
    for (const id of [L.emphPins, L.emphPulse]) if (map.getLayer(id)) map.setFilter(id, hide);
  }

  function closePopup(): void {
    if (popup) {
      const p = popup;
      popup = null;
      p.remove();
    }
  }

  function openPopup(poi: Poi): void {
    closePopup();
    const opts = typeof options.popup === 'object' ? options.popup : {};
    const p = showPoiPopup(map, poi, {
      ...opts,
      closeOnClick: false,
      showStatus: opts.showStatus ?? mode === 'manager',
      onClose: () => {
        if (popup === p) {
          popup = null;
          if (selectedId === poi.id) select(null, { fly: false });
        }
      },
    });
    popup = p;
  }

  function select(id: string | null, opts: SelectOptions = {}): void {
    if (destroyed) return;
    const poi = id ? (byId.get(id) ?? all.find((p) => p.id === id) ?? null) : null;
    const next = poi ? poi.id : null;
    const changed = next !== selectedId;
    selectedId = next;
    pushSelected();
    if (!poi) {
      closePopup();
      if (changed) options.onSelect?.(null);
      return;
    }
    const wantPopup = opts.openPopup ?? options.popup !== false;
    const fly = opts.fly ?? true;
    const show = () => {
      if (destroyed || selectedId !== poi.id) return;
      if (wantPopup) openPopup(poi);
    };
    if (fly) {
      const zoom = opts.zoom ?? Math.max(map.getZoom(), 15.5);
      const duration = motionDuration(900);
      map.once('moveend', show);
      map.flyTo({ center: [poi.lon, poi.lat], zoom, duration, essential: true, padding: map.getPadding() });
      if (duration === 0) show();
    } else show();
    if (changed) options.onSelect?.(poi);
  }

  function featurePoi(f: MapGeoJSONFeature | undefined): Poi | null {
    const id = f?.properties?.id;
    return typeof id === 'string' ? (byId.get(id) ?? null) : null;
  }

  function pinLayers(): string[] {
    return [L.selPin, L.emphPins, L.pins].filter((id) => map.getLayer(id));
  }

  const onClick = (e: MapMouseEvent): void => {
    if (destroyed) return;
    const layers = [...pinLayers(), ...(cluster && map.getLayer(L.clusters) ? [L.clusters] : [])];
    if (!layers.length) return;
    const hits = map.queryRenderedFeatures(e.point, { layers });
    const first = hits[0];
    if (!first) {
      if (selectedId) select(null, { fly: false });
      return;
    }
    const clusterId = first.properties?.cluster_id;
    if (typeof clusterId === 'number' && first.layer.id === L.clusters) {
      const src = source(SRC);
      const geom = first.geometry as Point;
      void src?.getClusterExpansionZoom(clusterId).then((zoom) => {
        if (destroyed) return;
        map.easeTo({ center: geom.coordinates as [number, number], zoom: Math.min(zoom + 0.3, 18), duration: motionDuration(600) });
      });
      return;
    }
    const poi = featurePoi(first);
    if (poi) select(poi.id, { fly: false });
  };

  const onMove = (e: MapMouseEvent): void => {
    if (destroyed) return;
    const layers = [...pinLayers(), ...(cluster && map.getLayer(L.clusters) ? [L.clusters] : [])];
    if (!layers.length) return;
    const hit = map.queryRenderedFeatures(e.point, { layers })[0];
    map.getCanvas().style.cursor = hit ? 'pointer' : '';
    const poi = hit && hit.layer.id !== L.clusters ? featurePoi(hit) : null;
    const id = poi?.id ?? null;
    if (id !== hoverId) {
      hoverId = id;
      options.onHover?.(poi);
    }
  };

  const onLeave = (): void => {
    map.getCanvas().style.cursor = '';
    if (hoverId !== null) {
      hoverId = null;
      options.onHover?.(null);
    }
  };

  function install(): void {
    addSources();
    addLayers();
    pushData();
  }

  install();
  disposer.add(map.on('click', onClick).unsubscribe);
  disposer.add(map.on('mousemove', onMove).unsubscribe);
  disposer.add(map.on('mouseout', onLeave).unsubscribe);
  // After a full style rebuild (basemap switch) our sources/layers are carried over by
  // transformStyle; a style set without it (offline fallback) needs a re-install.
  disposer.add(
    map.on('style.load', () => {
      if (destroyed) return;
      if (!map.getSource(SRC)) install();
      else applyTheme();
    }).unsubscribe,
  );
  disposer.add(onBasemapChange(map, () => applyTheme()));

  function fitTo(pois: readonly Poi[] = filtered, opts: { maxZoom?: number; animate?: boolean } = {}): void {
    if (destroyed) return;
    const [bw, bs, be, bn] = BAGHDAD_BBOX;
    let w = Infinity;
    let s = Infinity;
    let e = -Infinity;
    let n = -Infinity;
    for (const p of pois) {
      if (p.lon < w) w = p.lon;
      if (p.lon > e) e = p.lon;
      if (p.lat < s) s = p.lat;
      if (p.lat > n) n = p.lat;
    }
    if (!pois.length || !Number.isFinite(w)) {
      w = bw;
      s = bs;
      e = be;
      n = bn;
    }
    if (e - w < 0.004) {
      w -= 0.002;
      e += 0.002;
    }
    if (n - s < 0.004) {
      s -= 0.002;
      n += 0.002;
    }
    map.fitBounds([w, s, e, n], {
      padding: options.fitPadding ?? 48,
      maxZoom: opts.maxZoom ?? 16,
      duration: opts.animate === false ? 0 : motionDuration(800),
    });
  }

  return {
    map,
    setData(pois) {
      if (destroyed) return;
      all = [...pois];
      pushData();
      if (firstData) {
        firstData = false;
        if (options.fitOnFirstData && all.length) fitTo(all, { animate: false });
      }
    },
    getData: () => all,
    setFilter(f) {
      if (destroyed) return;
      filter = f;
      pushData();
    },
    getFilter: () => filter,
    getFiltered: () => filtered,
    select,
    getSelected: () => (selectedId ? (byId.get(selectedId) ?? null) : null),
    getVisiblePois() {
      const b = map.getBounds();
      return filtered.filter((p) => b.contains([p.lon, p.lat]));
    },
    fitTo,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      closePopup();
      disposer.run();
      try {
        for (const id of Object.values(L)) if (map.getLayer(id)) map.removeLayer(id);
        for (const id of [SRC, SRC_EMPH, SRC_SEL]) if (map.getSource(id)) map.removeSource(id);
        map.getCanvas().style.cursor = '';
      } catch {
        /* map already removed */
      }
    },
  };
}
