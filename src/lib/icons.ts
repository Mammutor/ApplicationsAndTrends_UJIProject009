/**
 * Icon system — one library (Tabler Icons, MIT) for the whole product so UI, legends
 * and map symbols look coherent. Icons are inlined SVG (no icon font, no network).
 *
 *   icon('coffee')                         -> RawHtml <svg> usable inside html``
 *   icon('star-filled', { size: 16 })      -> filled variant (names ending in "-filled")
 *   iconSvgString('bed', { color: '#fff' }) -> standalone SVG string (e.g. for rasterizing map markers)
 *
 * Need an icon that is not in the registry? Add its Tabler name to scripts/gen-icons.mjs
 * and run `npm run icons`.
 */
import { FILLED_ICONS, OUTLINE_ICONS } from './icons.generated';
import { escapeHtml, raw, type RawHtml } from './dom';

export type OutlineIconName = keyof typeof OUTLINE_ICONS;
export type FilledIconName = `${keyof typeof FILLED_ICONS & string}-filled`;
export type IconName = OutlineIconName | FilledIconName;

export interface IconOptions {
  /** Pixel size (width = height). Default 20. */
  size?: number;
  /** Extra CSS classes. The element always has class "icon". */
  class?: string;
  /** Stroke width for outline icons. Default 2 (Tabler default); 1.75 reads well at 24px+. */
  strokeWidth?: number;
  /** Accessible label. Without it the icon is aria-hidden (decorative). */
  title?: string;
  /** Explicit color. Default `currentColor` (inherits text color). */
  color?: string;
}

function lookup(name: IconName): { body: string; filled: boolean } {
  if (name.endsWith('-filled')) {
    const base = name.slice(0, -'-filled'.length) as keyof typeof FILLED_ICONS;
    const body = FILLED_ICONS[base];
    if (body) return { body, filled: true };
  }
  const body = OUTLINE_ICONS[name as OutlineIconName];
  if (!body) {
    if (import.meta.env?.DEV) console.warn(`[icons] unknown icon "${name}"`);
    return { body: OUTLINE_ICONS['help-circle'], filled: false };
  }
  return { body, filled: false };
}

export function hasIcon(name: string): name is IconName {
  if (name.endsWith('-filled')) return name.slice(0, -'-filled'.length) in FILLED_ICONS;
  return name in OUTLINE_ICONS;
}

/** Build a complete <svg> string. */
export function iconSvgString(name: IconName, opts: IconOptions = {}): string {
  const { body, filled } = lookup(name);
  const size = opts.size ?? 20;
  const color = opts.color ?? 'currentColor';
  const cls = ['icon', `icon-${name}`, opts.class].filter(Boolean).join(' ');
  const paint = filled
    ? `fill="${escapeHtml(color)}" stroke="none"`
    : `fill="none" stroke="${escapeHtml(color)}" stroke-width="${opts.strokeWidth ?? 2}" stroke-linecap="round" stroke-linejoin="round"`;
  const a11y = opts.title
    ? `role="img" aria-label="${escapeHtml(opts.title)}"`
    : 'aria-hidden="true" focusable="false"';
  const title = opts.title ? `<title>${escapeHtml(opts.title)}</title>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="${escapeHtml(cls)}" width="${size}" height="${size}" viewBox="0 0 24 24" ${paint} ${a11y}>${title}${body}</svg>`;
}

/** Icon as trusted markup for use inside the `html` template. */
export function icon(name: IconName, opts: IconOptions = {}): RawHtml {
  return raw(iconSvgString(name, opts));
}

/** Inner markup only (paths), e.g. to nest an icon inside a custom marker SVG. */
export function iconBody(name: IconName): { body: string; filled: boolean } {
  return lookup(name);
}

/** Create a detached SVGElement. */
export function iconElement(name: IconName, opts: IconOptions = {}): SVGSVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = iconSvgString(name, opts);
  return tpl.content.firstElementChild as SVGSVGElement;
}
