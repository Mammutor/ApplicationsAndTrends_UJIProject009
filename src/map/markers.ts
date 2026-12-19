/**
 * Category marker symbols — ONE drawing used everywhere: map pins (rasterized into the MapLibre
 * sprite at runtime), legends, lists, the form and the manager. Teardrop pin filled with the
 * category color, white Tabler glyph, white outline and a soft shadow.
 *
 * Status variants (manager):
 *   - pending  : amber outer ring + hourglass badge (stands out)
 *   - rejected : muted grey pin + red ✕ badge (faded)
 *   - approved : normal pin + small green ✓ badge (public)
 *
 * Image ids: `sb-pin-<category>` (public look) and `sb-pin-<category>-<status>`.
 * This module has NO runtime MapLibre dependency (type import only), so legends can import it cheaply.
 */
import type { Map as MlMap } from 'maplibre-gl';
import { getCategory, STATUS_META } from '../lib/categories';
import { escapeHtml, raw, type RawHtml } from '../lib/dom';
import { iconBody, type IconName } from '../lib/icons';
import type { CategoryId, PoiStatus } from '../lib/types';
import { CATEGORY_IDS, POI_STATUSES } from '../lib/types';
import { mixHex, normalizeHex, uid } from './util';

/** Geometry of the pin in logical pixels at icon-size 1 (image box 40 × 50). */
export const PIN = {
  width: 40,
  height: 50,
  /** Head (circle) center and radius. */
  cx: 20,
  cy: 20.5,
  r: 14.5,
  /** Y of the tip = the anchored ground point. */
  tipY: 44.5,
  /** White outline (stroke centered on the outline → 1.5 px outside). */
  outline: 3,
  /** Size of the category glyph box. */
  glyph: 17,
} as const;

/**
 * `icon-offset` to use together with `icon-anchor: 'bottom'` so the TIP sits on the coordinate
 * (MapLibre multiplies it by `icon-size`).
 */
export const PIN_ICON_OFFSET: [number, number] = [0, PIN.height - PIN.tipY];

/** Distance (px at icon-size 1) from the tip up to the head center — for halos and popups. */
export const PIN_HEAD_OFFSET = PIN.tipY - PIN.cy;

/** Visible height (px at icon-size 1) from the tip to the top of the white outline. */
export const PIN_VISIBLE_HEIGHT = PIN.tipY - (PIN.cy - PIN.r - PIN.outline / 2);

/** Neutral grey used for rejected (muted) pins. */
const MUTED = '#8b949c';

/** Pixel density at which pins are rasterized (≥ 2 so they stay crisp on retina and when enlarged). */
export function markerPixelRatio(): number {
  const dpr = typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(3, Math.max(2, Math.ceil(dpr)));
}

/** Image id for a category (+ optional status variant). Unknown categories map to "other". */
export function markerImageId(category: string, status?: PoiStatus | null): string {
  const cat = getCategory(category).id;
  return status ? `sb-pin-${cat}-${status}` : `sb-pin-${cat}`;
}

/** Inverse of {@link markerImageId}; null for ids that are not ours. */
export function parseMarkerImageId(id: string): { category: CategoryId; status?: PoiStatus } | null {
  const m = /^sb-pin-([a-z]+)(?:-(pending|approved|rejected))?$/.exec(id);
  if (!m || !(CATEGORY_IDS as readonly string[]).includes(m[1]!)) return null;
  return m[2] ? { category: m[1] as CategoryId, status: m[2] as PoiStatus } : { category: m[1] as CategoryId };
}

/** All image ids, optionally including status variants. */
export function allMarkerImageIds(statuses: readonly PoiStatus[] = []): string[] {
  const ids: string[] = [];
  for (const c of CATEGORY_IDS) {
    ids.push(markerImageId(c));
    for (const s of statuses) ids.push(markerImageId(c, s));
  }
  return ids;
}

let cachedPath = '';
/** SVG path of the teardrop (circle head + straight tangents to the tip). */
export function pinPath(): string {
  if (cachedPath) return cachedPath;
  const { cx, cy, r, tipY } = PIN;
  const a = Math.acos(r / (tipY - cy));
  const tx = r * Math.sin(a);
  const ty = r * Math.cos(a);
  const f = (n: number) => Number(n.toFixed(3));
  cachedPath = `M${cx} ${tipY}L${f(cx - tx)} ${f(cy + ty)}A${r} ${r} 0 1 1 ${f(cx + tx)} ${f(cy + ty)}Z`;
  return cachedPath;
}

function glyphGroup(name: IconName, cx: number, cy: number, size: number, strokeWidth: number, color: string): string {
  const { body, filled } = iconBody(name);
  const s = size / 24;
  const paint = filled
    ? `fill="${color}" stroke="none"`
    : `fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`;
  return `<g transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${s})" ${paint}>${body}</g>`;
}

const BADGE = { cx: PIN.cx + PIN.r * 0.74, cy: PIN.cy - PIN.r * 0.74, r: 6.6 } as const;
const BADGE_ICONS: Record<PoiStatus, IconName> = { pending: 'hourglass', rejected: 'x', approved: 'check' };

export interface MarkerSvgOptions {
  /** Status variant (manager). Omit for the public look. */
  status?: PoiStatus | null;
  /** Rendered height of the SVG box in px (width = 0.8 × height). Default 50 = map size at zoom ≥ 16. */
  size?: number;
  /** Accessible label; without it the SVG is decorative (`aria-hidden`). */
  title?: string;
  /** Extra class names on the `<svg>`. */
  class?: string;
}

function buildSvg(category: string, opts: MarkerSvgOptions, idPrefix: string, pxWidth: number, pxHeight: number): string {
  const cat = getCategory(category);
  const status = opts.status ?? null;
  const muted = status === 'rejected';
  const base = muted ? MUTED : normalizeHex(cat.color);
  const top = mixHex(base, '#ffffff', muted ? 0.12 : 0.1);
  const bottom = mixHex(base, '#000000', 0.12);
  const path = pinPath();
  const g = `${idPrefix}g`;
  const sh = `${idPrefix}s`;

  const ring =
    status === 'pending'
      ? `<path d="${path}" fill="${STATUS_META.pending.color}" stroke="${STATUS_META.pending.color}" stroke-width="${PIN.outline + 5.5}" stroke-linejoin="round"/>`
      : '';
  let badge = '';
  if (status) {
    const color = STATUS_META[status].color;
    const r = status === 'approved' ? BADGE.r - 0.8 : BADGE.r;
    badge =
      `<circle cx="${BADGE.cx}" cy="${BADGE.cy}" r="${r}" fill="${color}" stroke="#fff" stroke-width="1.6"/>` +
      glyphGroup(BADGE_ICONS[status], BADGE.cx, BADGE.cy, r * 1.32, 3.2, '#fff');
  }
  const a11y = opts.title
    ? `role="img" aria-label="${escapeHtml(opts.title)}"`
    : 'aria-hidden="true" focusable="false"';
  const title = opts.title ? `<title>${escapeHtml(opts.title)}</title>` : '';
  const cls = ['sb-marker', opts.class].filter(Boolean).join(' ');

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="${escapeHtml(cls)}" width="${pxWidth}" height="${pxHeight}" viewBox="0 0 ${PIN.width} ${PIN.height}" ${a11y}>` +
    title +
    `<defs>` +
    `<linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${top}"/><stop offset=".6" stop-color="${base}"/><stop offset="1" stop-color="${bottom}"/>` +
    `</linearGradient>` +
    `<filter id="${sh}" x="-40%" y="-30%" width="180%" height="170%" color-interpolation-filters="sRGB">` +
    `<feDropShadow dx="0" dy="1.4" stdDeviation="1.35" flood-color="#0a1a26" flood-opacity="${muted ? 0.26 : 0.38}"/>` +
    `</filter>` +
    `</defs>` +
    `<g filter="url(#${sh})">${ring}<path d="${path}" fill="url(#${g})" stroke="#fff" stroke-width="${PIN.outline}" stroke-linejoin="round"/></g>` +
    glyphGroup(cat.icon, PIN.cx, PIN.cy, PIN.glyph, 2.2, '#fff') +
    badge +
    `</svg>`
  );
}

/**
 * The marker as an SVG string. Safe to inline (`raw(markerSvg(...))`): every id inside is unique per
 * call, so many inline copies on one page never clash.
 */
export function markerSvg(category: CategoryId | string, opts: MarkerSvgOptions = {}): string {
  const h = opts.size ?? PIN.height;
  const w = Number(((h * PIN.width) / PIN.height).toFixed(2));
  return buildSvg(category, opts, `${uid('sbm')}-`, w, h);
}

const dataUrlCache = new Map<string, string>();

/** The marker as a `data:image/svg+xml` URL — ideal for `<img src>` (isolated, cacheable). */
export function markerDataUrl(category: CategoryId | string, opts: Omit<MarkerSvgOptions, 'title' | 'class'> = {}): string {
  const h = opts.size ?? PIN.height;
  const key = `${getCategory(category).id}|${opts.status ?? ''}|${h}`;
  let url = dataUrlCache.get(key);
  if (!url) {
    const w = Number(((h * PIN.width) / PIN.height).toFixed(2));
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildSvg(category, { status: opts.status }, 'p', w, h))}`;
    dataUrlCache.set(key, url);
  }
  return url;
}

/**
 * `<img>` markup of the marker for use inside the `html` template, e.g. legends:
 *   html`<li>${markerHtml('cafe', { size: 30 })} Cafés</li>`
 * `alt` defaults to '' (decorative) because the text label usually follows.
 */
export function markerHtml(
  category: CategoryId | string,
  opts: Omit<MarkerSvgOptions, 'title'> & { alt?: string } = {},
): RawHtml {
  const h = opts.size ?? PIN.height;
  const w = Math.round((h * PIN.width) / PIN.height);
  const cls = ['sb-marker-img', opts.class].filter(Boolean).join(' ');
  return raw(
    `<img class="${escapeHtml(cls)}" src="${markerDataUrl(category, { status: opts.status, size: h })}" width="${w}" height="${h}" alt="${escapeHtml(opts.alt ?? '')}" decoding="async">`,
  );
}

// ---------------------------------------------------------------------------------------------
// Rasterization for MapLibre
// ---------------------------------------------------------------------------------------------

const rasterPromises = new Map<string, Promise<ImageData>>();
const rasterDone = new Map<string, ImageData>();

async function rasterize(svg: string, w: number, h: number): Promise<ImageData> {
  const img = new Image(w, h);
  img.decoding = 'async';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** Pixels of a marker image id at a pixel ratio (cached across maps). Rejects for foreign ids. */
export function getMarkerImageData(id: string, pixelRatio = markerPixelRatio()): Promise<ImageData> {
  const key = `${id}@${pixelRatio}`;
  const hit = rasterPromises.get(key);
  if (hit) return hit;
  const parsed = parseMarkerImageId(id);
  if (!parsed) return Promise.reject(new Error(`Not a marker image id: ${id}`));
  const w = Math.round(PIN.width * pixelRatio);
  const h = Math.round(PIN.height * pixelRatio);
  const p = rasterize(buildSvg(parsed.category, { status: parsed.status }, 'r', w, h), w, h).then((data) => {
    rasterDone.set(key, data);
    return data;
  });
  rasterPromises.set(key, p);
  p.catch(() => rasterPromises.delete(key));
  return p;
}

function addIfMissing(map: MlMap, id: string, data: ImageData, pixelRatio: number): void {
  try {
    if (!map.style || map.hasImage(id)) return;
    map.addImage(id, data, { pixelRatio });
  } catch {
    /* map removed or style swapping — the resolver will retry on demand */
  }
}

interface MarkerState {
  ratio: number;
  ids: Set<string>;
  teardown: () => void;
}
const mapState = new WeakMap<MlMap, MarkerState>();

/**
 * Make every `sb-pin-*` image available on a map, now and after every style switch:
 *  - a missing-image resolver rasterizes ids on demand (also status variants not registered eagerly),
 *  - `style.load` re-adds the already rasterized ids synchronously (no flash after a full style rebuild),
 *  - `styleimagemissing` is handled as a last-resort fallback.
 * Idempotent; returns a teardown function (called automatically by `map.remove()` consumers via createMap).
 */
export function installMarkerImages(map: MlMap): () => void {
  const existing = mapState.get(map);
  if (existing) return existing.teardown;
  const ratio = markerPixelRatio();
  const ids = new Set<string>();

  map.setMissingStyleImageResolver(async (id) => {
    if (!parseMarkerImageId(id)) return;
    const data = await getMarkerImageData(id, ratio);
    ids.add(id);
    addIfMissing(map, id, data, ratio);
  });

  const onStyleLoad = () => {
    for (const id of ids) {
      const data = rasterDone.get(`${id}@${ratio}`);
      if (data) addIfMissing(map, id, data, ratio);
    }
  };
  const onMissing = (e: { id: string }) => {
    if (!parseMarkerImageId(e.id)) return;
    const data = rasterDone.get(`${e.id}@${ratio}`);
    if (data) addIfMissing(map, e.id, data, ratio);
    else void getMarkerImageData(e.id, ratio).then((d) => addIfMissing(map, e.id, d, ratio), () => undefined);
  };
  const s1 = map.on('style.load', onStyleLoad);
  const s2 = map.on('styleimagemissing', onMissing);

  const state: MarkerState = {
    ratio,
    ids,
    teardown: () => {
      s1.unsubscribe();
      s2.unsubscribe();
      try {
        map.setMissingStyleImageResolver(null);
      } catch {
        /* ignore */
      }
      mapState.delete(map);
    },
  };
  mapState.set(map, state);
  return state.teardown;
}

export interface RegisterMarkerOptions {
  /**
   * Status variants to rasterize eagerly in addition to the public pins: e.g. `['pending', 'approved',
   * 'rejected']` for the manager, or `'all'`. Others are still resolved on demand.
   */
  statuses?: readonly PoiStatus[] | 'all';
}

/**
 * Rasterize and add the marker images to the map (idempotent). Resolves when they are registered.
 * Also installs the on-demand resolver (see {@link installMarkerImages}).
 */
export async function registerMarkerImages(map: MlMap, opts: RegisterMarkerOptions = {}): Promise<void> {
  installMarkerImages(map);
  const state = mapState.get(map)!;
  const statuses = opts.statuses === 'all' ? POI_STATUSES : (opts.statuses ?? []);
  const ids = allMarkerImageIds(statuses);
  const results = await Promise.allSettled(ids.map((id) => getMarkerImageData(id, state.ratio)));
  results.forEach((r, i) => {
    const id = ids[i]!;
    if (r.status === 'fulfilled') {
      state.ids.add(id);
      addIfMissing(map, id, r.value, state.ratio);
    } else if (import.meta.env?.DEV) {
      console.warn(`[map] could not rasterize marker ${id}`, r.reason);
    }
  });
}
