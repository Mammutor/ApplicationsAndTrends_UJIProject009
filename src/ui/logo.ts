/**
 * Brand mark: a glazed eight-point tile star (the shamsa of Baghdad's tilework) with a map pin set
 * in its centre. Cobalt tile, turquoise inlay line, saffron pin. Also saved as public/favicon.svg
 * (keep the two in sync: `logoMarkSvg(48)` prints the same artwork).
 */
import { BRAND, ROUTES } from '../lib/brand';
import { escapeHtml, html, raw, type RawHtml } from '../lib/dom';

/** Outer tile and inlay outlines: the union of two squares, one turned 45°, centred at (24, 24). */
const TILE = '24.00,0.52 30.88,7.40 40.60,7.40 40.60,17.12 47.48,24.00 40.60,30.88 40.60,40.60 30.88,40.60 24.00,47.48 17.12,40.60 7.40,40.60 7.40,30.88 0.52,24.00 7.40,17.12 7.40,7.40 17.12,7.40';
const INLAY = '24.00,6.18 29.22,11.40 36.60,11.40 36.60,18.78 41.82,24.00 36.60,29.22 36.60,36.60 29.22,36.60 24.00,41.82 18.78,36.60 11.40,36.60 11.40,29.22 6.18,24.00 11.40,18.78 11.40,11.40 18.78,11.40';
/** Map pin: head centred at (24, 21.6), radius 7.6, tip at (24, 34.6). */
const PIN = 'M24 34.6 L18.63 26.97 A7.6 7.6 0 1 1 29.37 26.97 Z';

const PALETTES = {
  color: { tile: '#1C3D9E', inlay: '#19A7A5', pin: '#F5C451', hole: '#1C3D9E' },
  inverse: { tile: '#F2F6FF', inlay: '#19A7A5', pin: '#1C3D9E', hole: '#F5C451' },
  mono: { tile: 'currentColor', inlay: '#FFFFFF', pin: '#FFFFFF', hole: 'currentColor' },
} as const;

export interface LogoMarkOptions {
  /** 'color' (cobalt tile, saffron pin), 'inverse' (for dark backgrounds) or 'mono' (currentColor). Default 'color'. */
  variant?: 'color' | 'mono' | 'inverse';
  title?: string;
  class?: string;
}

/** The tile + pin mark as an SVG string (48×48 viewBox). */
export function logoMarkSvg(size = 32, opts: LogoMarkOptions = {}): string {
  const c = PALETTES[opts.variant ?? 'color'];
  const a11y = opts.title ? `role="img" aria-label="${escapeHtml(opts.title)}"` : 'aria-hidden="true" focusable="false"';
  const cls = ['sb-logo__mark', opts.class].filter(Boolean).join(' ');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="${escapeHtml(cls)}" width="${size}" height="${size}" viewBox="0 0 48 48" ${a11y}>` +
    (opts.title ? `<title>${escapeHtml(opts.title)}</title>` : '') +
    `<polygon points="${TILE}" fill="${c.tile}" stroke="${c.tile}" stroke-width="1" stroke-linejoin="round"/>` +
    `<polygon points="${INLAY}" fill="none" stroke="${c.inlay}" stroke-width="1.5" stroke-linejoin="round"/>` +
    `<path d="${PIN}" fill="${c.pin}"/>` +
    `<circle cx="24" cy="21.6" r="2.9" fill="${c.hole}"/>` +
    `</svg>`
  );
}

export function logoMark(size = 32, opts: LogoMarkOptions = {}): RawHtml {
  return raw(logoMarkSvg(size, opts));
}

export interface LogoLockupOptions extends LogoMarkOptions {
  /** Link target. Default: the hub. `null` renders a <span>. */
  href?: string | null;
  size?: number;
  /** Show the Arabic name under the Latin one. Default true. */
  arabic?: boolean;
}

/** Mark + wordmark (+ Arabic name) as a link to the hub. */
export function logoLockup(opts: LogoLockupOptions = {}): RawHtml {
  const inner = html`${logoMark(opts.size ?? 34, { variant: opts.variant, title: `${BRAND.name} logo` })}
    <span class="sb-logo__text"><span class="sb-logo__name">${BRAND.name}</span>${
      opts.arabic === false ? '' : html`<span class="sb-logo__name-ar" lang="ar" dir="rtl">${BRAND.nameAr}</span>`
    }</span>`;
  if (opts.href === null) return html`<span class="sb-logo">${inner}</span>`;
  return html`<a class="sb-logo" href="${opts.href ?? ROUTES.hub}" aria-label="${BRAND.name}, home">${inner}</a>`;
}
