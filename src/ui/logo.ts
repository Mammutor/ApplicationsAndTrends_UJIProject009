/**
 * Brand mark: a map pin carrying an eight-point star (the classic Abbasid geometric motif),
 * teal on light backgrounds, ivory on dark ones. Also saved as public/favicon.svg.
 */
import { BRAND, ROUTES } from '../lib/brand';
import { escapeHtml, html, raw, type RawHtml } from '../lib/dom';

/** Eight-point star polygon (points in a 0–100 box). */
const STAR = [
  [50, 0], [61.5, 22.3], [85.4, 14.6], [77.7, 38.5], [100, 50], [77.7, 61.5], [85.4, 85.4], [61.5, 77.7],
  [50, 100], [38.5, 77.7], [14.6, 85.4], [22.3, 61.5], [0, 50], [22.3, 38.5], [14.6, 14.6], [38.5, 22.3],
] as const;

function starPoints(cx: number, cy: number, r: number): string {
  return STAR.map(([x, y]) => `${(cx + ((x - 50) / 50) * r).toFixed(2)},${(cy + ((y - 50) / 50) * r).toFixed(2)}`).join(' ');
}

export interface LogoMarkOptions {
  /** 'color' (teal pin, gold star) or 'mono' (currentColor). Default 'color'. */
  variant?: 'color' | 'mono' | 'inverse';
  title?: string;
  class?: string;
}

/** The pin+star mark as an SVG string (48×48 viewBox). */
export function logoMarkSvg(size = 32, opts: LogoMarkOptions = {}): string {
  const variant = opts.variant ?? 'color';
  const pin = variant === 'color' ? '#0E5A73' : variant === 'inverse' ? '#F4EFE7' : 'currentColor';
  const pinDark = variant === 'color' ? '#0A4357' : variant === 'inverse' ? '#E1D9CC' : 'currentColor';
  const star = variant === 'color' ? '#E8BC55' : variant === 'inverse' ? '#0D2230' : '#FFFFFF';
  const a11y = opts.title ? `role="img" aria-label="${escapeHtml(opts.title)}"` : 'aria-hidden="true" focusable="false"';
  const cls = ['sb-logo__mark', opts.class].filter(Boolean).join(' ');
  // Teardrop: head centre (24,19.5) r 15.5, tip at (24,46).
  const path = 'M24 46 L12.9 30.5 A15.5 15.5 0 1 1 35.1 30.5 Z';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="${escapeHtml(cls)}" width="${size}" height="${size}" viewBox="0 0 48 48" ${a11y}>` +
    (opts.title ? `<title>${escapeHtml(opts.title)}</title>` : '') +
    `<defs><linearGradient id="sbLogoG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pin}"/><stop offset="1" stop-color="${pinDark}"/></linearGradient></defs>` +
    `<path d="${path}" fill="${variant === 'color' ? 'url(#sbLogoG)' : pin}"/>` +
    `<polygon points="${starPoints(24, 19.5, 9.2)}" fill="${star}"/>` +
    `<circle cx="24" cy="19.5" r="2.4" fill="${pin}"/>` +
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
  return html`<a class="sb-logo" href="${opts.href ?? ROUTES.hub}" aria-label="${BRAND.name} — home">${inner}</a>`;
}
