/**
 * Tiny, dependency-free DOM helpers shared by every page.
 *
 * SECURITY: POI data comes from OpenStreetMap and from the public submission form,
 * so every string must be treated as untrusted. Build markup ONLY with the `html`
 * tagged template below: it HTML-escapes every interpolated value unless the value
 * is an explicit `RawHtml` (produced by `html`, `raw`, or `icon()`).
 * Never assign untrusted strings to `innerHTML` directly, and pass every URL that
 * comes from data through `safeUrl` before putting it in `href`/`src`.
 */

const RAW = Symbol.for('salam.rawHtml');

/** A string of markup that is trusted (already escaped or authored by us). */
export interface RawHtml {
  readonly [RAW]: true;
  readonly value: string;
  toString(): string;
}

export function isRawHtml(v: unknown): v is RawHtml {
  return typeof v === 'object' && v !== null && (v as { [RAW]?: unknown })[RAW] === true;
}

/** Mark a string as trusted markup. Only use with constant or already-escaped strings. */
export function raw(value: string): RawHtml {
  return { [RAW]: true, value, toString: () => value };
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/** Escape a value for use in HTML text or a quoted attribute. null/undefined -> ''. */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"'`]/g, (c) => ESCAPES[c] ?? c);
}

function renderValue(v: unknown): string {
  if (v === null || v === undefined || v === false) return '';
  if (isRawHtml(v)) return v.value;
  if (Array.isArray(v)) return v.map(renderValue).join('');
  return escapeHtml(v);
}

/**
 * Tagged template that escapes interpolations.
 *   html`<p class="x">${userText}</p>`            -> escaped
 *   html`<ul>${items.map(i => html`<li>${i}</li>`)}</ul>` -> arrays are joined
 *   html`${cond && html`<b>shown</b>`}`           -> false/null/undefined render nothing
 */
export function html(strings: TemplateStringsArray, ...values: unknown[]): RawHtml {
  let out = strings[0] ?? '';
  for (let i = 0; i < values.length; i++) {
    out += renderValue(values[i]) + (strings[i + 1] ?? '');
  }
  return raw(out);
}

/** Replace the children of `el` with the given trusted markup. */
export function render(el: Element, content: RawHtml): void {
  el.innerHTML = content.value;
}

/** Create a single element from trusted markup (the first element child). */
export function toElement<T extends HTMLElement = HTMLElement>(content: RawHtml): T {
  const tpl = document.createElement('template');
  tpl.innerHTML = content.value.trim();
  const el = tpl.content.firstElementChild;
  if (!el) throw new Error('toElement: markup produced no element');
  return el as T;
}

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/**
 * Returns a normalized URL if it uses a safe protocol, otherwise null.
 * Bare domains like "example.com/x" are upgraded to https://.
 * Blocks javascript:, data:, vbscript:, file:, etc.
 */
export function safeUrl(input: unknown, opts: { allowData?: 'image' } = {}): string | null {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s) return null;
  if (opts.allowData === 'image' && /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(s)) {
    return s;
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    // No scheme: treat as a web address, unless it looks like a relative path.
    if (s.startsWith('/') || s.startsWith('.')) return null;
    s = `https://${s}`;
  }
  try {
    const u = new URL(s);
    if (!SAFE_PROTOCOLS.has(u.protocol)) return null;
    if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.hostname) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Build a tel: link from a free-form phone string, or null if it has no digits. */
export function telHref(phone: unknown): string | null {
  if (typeof phone !== 'string') return null;
  const first = phone.split(/[;,/]/)[0] ?? '';
  const cleaned = first.replace(/[^\d+]/g, '');
  return /\d{5,}/.test(cleaned) ? `tel:${cleaned}` : null;
}

export function qs<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Element not found: ${selector}`);
  return el;
}

export function qsa<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...args: A) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** Random URL-safe id (hex), using crypto when available. */
export function randomId(bytes = 4): string {
  const arr = new Uint8Array(bytes);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(arr);
  else for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** True if the string contains Arabic-script characters. */
export function hasArabic(s: unknown): boolean {
  return typeof s === 'string' && /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/.test(s);
}

/** Normalize text for search: lowercase, strip Latin diacritics and Arabic tashkeel/tatweel, unify alef/ya/ta-marbuta. */
export function normalizeForSearch(s: unknown): string {
  if (typeof s !== 'string') return '';
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

const relFmt = typeof Intl !== 'undefined' ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;

/** "3 days ago", "in 2 hours", ... (English). */
export function formatRelativeTime(epochMs: number | undefined | null, now = Date.now()): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '';
  const diffSec = Math.round((epochMs - now) / 1000);
  const abs = Math.abs(diffSec);
  const table: Array<[number, Intl.RelativeTimeFormatUnit, number]> = [
    [60, 'second', 1],
    [3600, 'minute', 60],
    [86400, 'hour', 3600],
    [604800, 'day', 86400],
    [2629800, 'week', 604800],
    [31557600, 'month', 2629800],
    [Infinity, 'year', 31557600],
  ];
  for (const [limit, unit, div] of table) {
    if (abs < limit) {
      const v = Math.round(diffSec / div);
      return relFmt ? relFmt.format(v, unit) : `${v} ${unit}s`;
    }
  }
  return '';
}

/** "12 Nov 2026, 14:05" in the user's locale-ish English format. */
export function formatDateTime(epochMs: number | undefined | null): string {
  if (!epochMs || !Number.isFinite(epochMs)) return '';
  return new Date(epochMs).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Great-circle distance in meters. */
export function haversineMeters(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const R = 6371008.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '';
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`;
}
