/**
 * Map controls: the basemap switcher, a reset-view button, and Tabler icons for MapLibre's own
 * controls (zoom, compass, geolocate, fullscreen) so every control matches the design system.
 */
import type { IControl, LngLatBoundsLike, Map as MlMap } from 'maplibre-gl';
import type { BasemapId } from '../lib/config';
import { html, render, toElement } from '../lib/dom';
import { icon, type IconName } from '../lib/icons';
import { BASEMAP_IDS, BASEMAPS, getBasemap, onBasemapChange, setBasemap } from './basemaps';
import { Disposer, motionDuration, uid } from './util';

// ---------------------------------------------------------------------------------------------
// Tabler icons for MapLibre's built-in controls
// ---------------------------------------------------------------------------------------------

const BUILTIN_ICONS: Array<[selector: string, icons: IconName[]]> = [
  ['.maplibregl-ctrl-zoom-in', ['plus']],
  ['.maplibregl-ctrl-zoom-out', ['minus']],
  ['.maplibregl-ctrl-compass', ['navigation']],
  ['.maplibregl-ctrl-geolocate', ['current-location']],
  ['.maplibregl-ctrl-fullscreen, .maplibregl-ctrl-shrink', ['maximize', 'minimize']],
];

/**
 * Replace the background-image icons of MapLibre's controls inside `root` by inline Tabler SVGs
 * (idempotent — already decorated buttons are skipped).
 */
export function decorateBuiltInControls(root: ParentNode): void {
  for (const [selector, names] of BUILTIN_ICONS) {
    for (const button of root.querySelectorAll<HTMLButtonElement>(selector)) {
      const slot = button.querySelector<HTMLElement>('.maplibregl-ctrl-icon');
      if (!slot || slot.classList.contains('sb-ctrl-icon')) continue;
      slot.classList.add('sb-ctrl-icon');
      render(slot, html`${names.map((n, i) => icon(n, { size: 20, strokeWidth: 2, class: `sb-ctrl-glyph sb-ctrl-glyph--${i}` }))}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Reset view
// ---------------------------------------------------------------------------------------------

export interface ResetViewOptions {
  /** Fit these bounds… */
  bounds?: LngLatBoundsLike;
  /** …or fly to this center/zoom (defaults: the map's view when the control was added). */
  center?: [number, number];
  zoom?: number;
  /** Padding when fitting bounds. Default 40. */
  padding?: number;
  label?: string;
}

/** A single button that brings the camera back to the initial view (north up, no pitch). */
export class ResetViewControl implements IControl {
  private container?: HTMLElement;
  private readonly opts: ResetViewOptions;
  private initial?: { center: [number, number]; zoom: number };

  constructor(opts: ResetViewOptions = {}) {
    this.opts = opts;
  }

  onAdd(map: MlMap): HTMLElement {
    const c = map.getCenter();
    this.initial = { center: this.opts.center ?? [c.lng, c.lat], zoom: this.opts.zoom ?? map.getZoom() };
    const label = this.opts.label ?? 'Reset view';
    this.container = toElement(html`
      <div class="maplibregl-ctrl maplibregl-ctrl-group sb-ctrl-reset">
        <button type="button" class="sb-ctrl-reset__button" aria-label="${label}" title="${label}">
          <span class="maplibregl-ctrl-icon sb-ctrl-icon" aria-hidden="true">${icon('focus-2', { size: 20 })}</span>
        </button>
      </div>`);
    this.container.querySelector('button')!.addEventListener('click', () => this.reset(map));
    return this.container;
  }

  /** Animate back to the initial view. */
  reset(map: MlMap): void {
    const duration = motionDuration(900);
    if (this.opts.bounds) {
      map.fitBounds(this.opts.bounds, { padding: this.opts.padding ?? 40, bearing: 0, pitch: 0, duration });
    } else if (this.initial) {
      map.flyTo({ center: this.initial.center, zoom: this.initial.zoom, bearing: 0, pitch: 0, duration, essential: true });
    }
  }

  onRemove(): void {
    this.container?.remove();
    this.container = undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// Basemap switcher
// ---------------------------------------------------------------------------------------------

export interface BasemapSwitcherOptions {
  /** Basemaps to offer, in order. Default: all four. */
  basemaps?: readonly BasemapId[];
  /** Called after the user picked a basemap (e.g. to remember the choice). */
  onChange?: (id: BasemapId) => void;
}

/**
 * Accessible basemap picker: an icon button opening a small panel of native radio buttons
 * (thumbnail + icon + label). Keyboard: Enter/Space opens, arrows change the basemap, Esc closes.
 */
export class BasemapSwitcherControl implements IControl {
  private readonly opts: BasemapSwitcherOptions;
  private readonly disposer = new Disposer();
  private container?: HTMLElement;
  private toggle?: HTMLButtonElement;
  private panel?: HTMLFieldSetElement;
  private lastPointer = 0;

  constructor(opts: BasemapSwitcherOptions = {}) {
    this.opts = opts;
  }

  onAdd(map: MlMap): HTMLElement {
    const id = uid('sb-basemap');
    const ids = (this.opts.basemaps ?? BASEMAP_IDS).filter((b) => b in BASEMAPS);
    const current = getBasemap(map);
    const el = toElement(html`
      <div class="maplibregl-ctrl sb-basemap">
        <button type="button" class="sb-basemap__toggle" aria-haspopup="true" aria-expanded="false"
          aria-controls="${id}-panel" title="Map style">
          ${icon('stack-2', { size: 20 })}
          <span class="sb-visually-hidden sb-basemap__toggle-text">Map style: ${BASEMAPS[current].label}</span>
        </button>
        <fieldset class="sb-basemap__panel" id="${id}-panel" hidden>
          <legend class="sb-basemap__legend">Map style</legend>
          <div class="sb-basemap__grid">
            ${ids.map(
              (b) => html`
                <label class="sb-basemap__option">
                  <input class="sb-basemap__input" type="radio" name="${id}" value="${b}" ${b === current ? 'checked' : ''} />
                  <span class="${BASEMAPS[b].swatchClass}" aria-hidden="true">
                    <span class="sb-basemap__check">${icon('check', { size: 12, strokeWidth: 3 })}</span>
                  </span>
                  <span class="sb-basemap__label">${icon(BASEMAPS[b].icon, { size: 14 })}<span>${BASEMAPS[b].label}</span></span>
                </label>`,
            )}
          </div>
        </fieldset>
      </div>`);
    this.container = el;
    this.toggle = el.querySelector<HTMLButtonElement>('.sb-basemap__toggle')!;
    this.panel = el.querySelector<HTMLFieldSetElement>('.sb-basemap__panel')!;

    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Document,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.disposer.add(() => target.removeEventListener(type, fn as EventListener, opts));
    };

    on(this.toggle, 'click', () => (this.isOpen() ? this.close(false) : this.open(true)));
    on(el, 'pointerdown', () => (this.lastPointer = performance.now()));
    // Pressing a tile must not move focus: otherwise focus jumps to a focusable map element, the
    // focusout handler below closes the panel between press and release, and the click lands on
    // the map instead of the tile. preventDefault on mousedown keeps focus; the label still
    // activates its radio on click.
    on(this.panel, 'mousedown', (e) => e.preventDefault());
    on(this.panel, 'change', (e) => {
      const input = e.target as HTMLInputElement;
      if (input.name !== id) return;
      const next = input.value as BasemapId;
      setBasemap(map, next);
      this.syncLabel(next);
      this.opts.onChange?.(next);
      // Pointer picks close the panel; keyboard (arrow) picks keep it open for comparison.
      if (performance.now() - this.lastPointer < 800) this.close(true);
    });
    on(el, 'keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen()) {
        e.stopPropagation();
        this.close(true);
      }
    });
    on(el, 'focusout', (e) => {
      const next = e.relatedTarget as Node | null;
      // Ignore focus changes caused by a pointer press inside the control (handled by click/change).
      if (performance.now() - this.lastPointer < 600) return;
      if (this.isOpen() && next && !el.contains(next)) this.close(false);
    });
    on(document, 'pointerdown', (e) => {
      if (this.isOpen() && !el.contains(e.target as Node)) this.close(false);
    });

    // Keep in sync when the basemap is changed programmatically.
    this.disposer.add(onBasemapChange(map, (b) => this.syncLabel(b, true)));
    return el;
  }

  private isOpen(): boolean {
    return Boolean(this.panel && !this.panel.hidden);
  }

  private open(focus: boolean): void {
    if (!this.panel || !this.toggle) return;
    this.panel.hidden = false;
    this.toggle.setAttribute('aria-expanded', 'true');
    this.container?.classList.add('is-open');
    if (focus) this.panel.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
  }

  private close(returnFocus: boolean): void {
    if (!this.panel || !this.toggle) return;
    this.panel.hidden = true;
    this.toggle.setAttribute('aria-expanded', 'false');
    this.container?.classList.remove('is-open');
    if (returnFocus) this.toggle.focus({ preventScroll: true });
  }

  private syncLabel(id: BasemapId, checkRadio = false): void {
    const text = this.container?.querySelector('.sb-basemap__toggle-text');
    if (text) text.textContent = `Map style: ${BASEMAPS[id].label}`;
    if (checkRadio) {
      const input = this.container?.querySelector<HTMLInputElement>(`input[value="${id}"]`);
      if (input) input.checked = true;
    }
  }

  onRemove(): void {
    this.disposer.run();
    this.container?.remove();
    this.container = undefined;
  }
}
