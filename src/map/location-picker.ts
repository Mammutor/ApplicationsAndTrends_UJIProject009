/**
 * Location picker for the submission form: a small map with a draggable pin.
 *
 *   const picker = createLocationPicker(el, { onChange: (v) => …, contextPois: pois });
 *   picker.setValue({ lon, lat });  picker.getValue();  picker.destroy();
 *
 * - click / tap places the pin, drag moves it, arrow keys nudge it (Shift = bigger steps)
 * - "Use my location" (geolocation) and "Center on Baghdad" buttons
 * - positions outside BAGHDAD_MAX_BOUNDS are rejected (onInvalid) and the pin turns red
 * - optional faint context POIs so people can see what is already mapped nearby
 */
import { Marker, type Map as MlMap } from 'maplibre-gl';
import { getCategory } from '../lib/categories';
import { html, qs, render, toElement } from '../lib/dom';
import { icon } from '../lib/icons';
import type { CategoryId, Poi } from '../lib/types';
import { BAGHDAD_CENTER, BAGHDAD_MAX_BOUNDS, isInBaghdad } from '../lib/types';
import { createMapSync, type CreateMapOptions } from './create-map';
import { formatLatLon } from './format';
import { markerSvg } from './markers';
import { toLngLatValue, type LngLatInput, type LngLatValue } from './types';
import { Disposer, motionDuration } from './util';

export interface LocationPickerOptions {
  /** Initial position (none = no pin until the user clicks). */
  value?: LngLatInput | null;
  /** Category of the place (colors the pin). */
  category?: CategoryId;
  onChange: (value: LngLatValue | null) => void;
  /** Called when the user tries to place the pin outside Baghdad. */
  onInvalid?: (value: LngLatValue, message: string) => void;
  /** Faint markers of existing places. */
  contextPois?: readonly Poi[];
  /** Height of the map (CSS length). Default 340px. */
  height?: string;
  /** Extra map options. */
  mapOptions?: CreateMapOptions;
}

export interface LocationPicker {
  readonly map: MlMap;
  getValue(): LngLatValue | null;
  setValue(value: LngLatInput | null, opts?: { fly?: boolean; silent?: boolean }): void;
  setCategory(category: CategoryId): void;
  resize(): void;
  destroy(): void;
}

const OUT_OF_BOUNDS = 'Please place the pin inside Baghdad.';

export function createLocationPicker(container: HTMLElement, options: LocationPickerOptions): LocationPicker {
  const disposer = new Disposer();
  let category: CategoryId = options.category ?? 'other';
  let value: LngLatValue | null = toLngLatValue(options.value ?? null);
  let destroyed = false;

  render(
    container,
    html`
      <div class="sb-picker">
        <div class="sb-picker__map" style="--sb-picker-h: ${options.height ?? '340px'}">
          <p class="sb-picker__hint" aria-hidden="true">${icon('hand-click', { size: 14 })} Click the map to place the pin, then drag it to adjust</p>
        </div>
        <div class="sb-picker__bar">
          <button type="button" class="sb-btn sb-btn--sm sb-btn--secondary" data-action="locate">${icon('current-location', { size: 16 })}<span>Use my location</span></button>
          <button type="button" class="sb-btn sb-btn--sm sb-btn--ghost" data-action="center">${icon('focus-2', { size: 16 })}<span>Center on Baghdad</span></button>
          <output class="sb-picker__readout is-empty" aria-live="polite">${icon('map-pin', { size: 14 })}<span>No location yet</span></output>
        </div>
      </div>`,
  );
  const mapEl = qs<HTMLElement>('.sb-picker__map', container);
  const hint = qs<HTMLElement>('.sb-picker__hint', container);
  const readout = qs<HTMLElement>('.sb-picker__readout span', container);
  const readoutWrap = qs<HTMLElement>('.sb-picker__readout', container);
  const locateBtn = qs<HTMLButtonElement>('[data-action="locate"]', container);
  const centerBtn = qs<HTMLButtonElement>('[data-action="center"]', container);

  const { map, ready } = createMapSync(mapEl, {
    center: value ? [value.lon, value.lat] : BAGHDAD_CENTER,
    zoom: value ? 15 : 11.5,
    minZoom: 9,
    controls: { navigation: { showCompass: false }, geolocate: false, basemapSwitcher: true, resetView: false, scale: false },
    ariaLabel: 'Map to choose the location of the place',
    ...options.mapOptions,
  });

  const markerEl = toElement(html`<div class="sb-picker__marker" role="img" tabindex="0" aria-label="Location pin. Use the arrow keys to move it."></div>`);
  const paintMarker = () => {
    markerEl.innerHTML = markerSvg(category, { size: 55 });
  };
  paintMarker();
  const marker = new Marker({ element: markerEl, draggable: true, anchor: 'bottom', offset: [0, 3] });

  function updateReadout(): void {
    if (value) {
      readout.textContent = formatLatLon(value.lat, value.lon);
      readoutWrap.classList.remove('is-empty');
      hint.classList.add('is-hidden');
    } else {
      readout.textContent = 'No location yet';
      readoutWrap.classList.add('is-empty');
      hint.classList.remove('is-hidden');
    }
  }

  function commit(next: LngLatValue | null, opts: { fly?: boolean; silent?: boolean } = {}): void {
    if (destroyed) return;
    if (next && !isInBaghdad(next.lon, next.lat)) {
      markerEl.classList.add('is-invalid');
      options.onInvalid?.(next, OUT_OF_BOUNDS);
      // keep the previous valid value, snap the pin back
      if (value) marker.setLngLat([value.lon, value.lat]);
      else marker.remove();
      window.setTimeout(() => markerEl.classList.remove('is-invalid'), 1200);
      return;
    }
    markerEl.classList.remove('is-invalid');
    value = next;
    if (value) {
      marker.setLngLat([value.lon, value.lat]);
      if (!marker._map) marker.addTo(map);
      if (opts.fly) map.flyTo({ center: [value.lon, value.lat], zoom: Math.max(map.getZoom(), 15), duration: motionDuration(700) });
    } else {
      marker.remove();
    }
    updateReadout();
    if (!opts.silent) options.onChange(value);
  }

  // Map interactions
  disposer.add(
    map.on('click', (e) => {
      if (destroyed) return;
      commit({ lon: Number(e.lngLat.lng.toFixed(6)), lat: Number(e.lngLat.lat.toFixed(6)) });
    }).unsubscribe,
  );
  marker.on('dragstart', () => markerEl.classList.add('is-dragging'));
  marker.on('dragend', () => {
    markerEl.classList.remove('is-dragging');
    const ll = marker.getLngLat();
    commit({ lon: Number(ll.lng.toFixed(6)), lat: Number(ll.lat.toFixed(6)) });
  });

  // Keyboard nudging
  const onKey = (e: KeyboardEvent) => {
    if (!value) return;
    const step = (e.shiftKey ? 0.001 : 0.0001) * (e.altKey ? 10 : 1);
    let { lon, lat } = value;
    switch (e.key) {
      case 'ArrowUp':
        lat += step;
        break;
      case 'ArrowDown':
        lat -= step;
        break;
      case 'ArrowLeft':
        lon -= step;
        break;
      case 'ArrowRight':
        lon += step;
        break;
      default:
        return;
    }
    e.preventDefault();
    commit({ lon: Number(lon.toFixed(6)), lat: Number(lat.toFixed(6)) });
  };
  markerEl.addEventListener('keydown', onKey);
  disposer.add(() => markerEl.removeEventListener('keydown', onKey));

  // Buttons
  const setBusy = (btn: HTMLButtonElement, busy: boolean) => {
    btn.toggleAttribute('aria-busy', busy);
    btn.disabled = busy;
  };
  const onLocate = () => {
    if (!('geolocation' in navigator)) {
      options.onInvalid?.(value ?? { lon: 0, lat: 0 }, 'Your browser does not support location access.');
      return;
    }
    setBusy(locateBtn, true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(locateBtn, false);
        const next = { lon: Number(pos.coords.longitude.toFixed(6)), lat: Number(pos.coords.latitude.toFixed(6)) };
        if (!isInBaghdad(next.lon, next.lat)) {
          options.onInvalid?.(next, 'That spot seems to be outside Baghdad, so the pin stays where it is. Click inside the city to place it.');
          return;
        }
        commit(next, { fly: true });
      },
      (err) => {
        setBusy(locateBtn, false);
        const msg =
          err.code === err.PERMISSION_DENIED
            ? 'Location access is blocked. Allow it in your browser settings, or click the map instead.'
            : 'Your location could not be determined right now. Click the map to place the pin.';
        options.onInvalid?.(value ?? { lon: 0, lat: 0 }, msg);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };
  const onCenter = () => {
    map.flyTo({ center: BAGHDAD_CENTER, zoom: 11.5, duration: motionDuration(700) });
  };
  locateBtn.addEventListener('click', onLocate);
  centerBtn.addEventListener('click', onCenter);
  disposer.add(() => locateBtn.removeEventListener('click', onLocate));
  disposer.add(() => centerBtn.removeEventListener('click', onCenter));

  // Context POIs (faint dots)
  void ready.then(() => {
    if (destroyed) return;
    const pois = options.contextPois ?? [];
    if (!pois.length) return;
    const src = 'sb-picker-context';
    if (map.getSource(src)) return;
    map.addSource(src, {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: pois.map((p) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
          properties: { color: getCategory(p.category).color, name: p.name },
        })),
      },
    });
    map.addLayer({
      id: 'sb-picker-context-dots',
      type: 'circle',
      source: src,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 11, 2.5, 16, 5],
        'circle-color': ['get', 'color'],
        'circle-opacity': 0.55,
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 1,
      },
    });
    map.addLayer({
      id: 'sb-picker-context-labels',
      type: 'symbol',
      source: src,
      minzoom: 15.5,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 10.5, 'text-anchor': 'top', 'text-offset': [0, 0.5], 'text-optional': true },
      paint: { 'text-color': '#5c6873', 'text-halo-color': '#fff', 'text-halo-width': 1.2 },
    });
  });

  if (value) {
    marker.setLngLat([value.lon, value.lat]).addTo(map);
  }
  updateReadout();

  // Constrain panning softly: the map already has BAGHDAD_MAX_BOUNDS as maxBounds (createMap default).
  void BAGHDAD_MAX_BOUNDS;

  return {
    map,
    getValue: () => value,
    setValue(v, opts = {}) {
      const next = toLngLatValue(v);
      commit(next, { fly: opts.fly ?? true, silent: opts.silent ?? true });
    },
    setCategory(c) {
      category = c;
      paintMarker();
    },
    resize() {
      map.resize();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      disposer.run();
      marker.remove();
      map.remove();
      container.replaceChildren();
    },
  };
}
