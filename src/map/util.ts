/** Small internal helpers of the map core (no MapLibre import). */

/** Prefix of every source, layer and image id the app adds to a map style. */
export const APP_PREFIX = 'sb-';

/** True for ids owned by the app (sources / layers / images that must survive basemap switches). */
export function isAppId(id: string | undefined | null): boolean {
  return typeof id === 'string' && id.startsWith(APP_PREFIX);
}

/** `prefers-reduced-motion: reduce` (false when matchMedia is unavailable, e.g. in tests). */
export function prefersReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Animation duration that collapses to 0 when the user prefers reduced motion. */
export function motionDuration(ms: number): number {
  return prefersReducedMotion() ? 0 : ms;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = Number.parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');

/**
 * Mix two hex colors. `amount` = share of `other` (0 → `base`, 1 → `other`).
 * Invalid input returns `base` unchanged.
 */
export function mixHex(base: string, other: string, amount: number): string {
  const a = parseHex(base);
  const b = parseHex(other);
  if (!a || !b) return base;
  const t = clamp(amount, 0, 1);
  return `#${toHex(a[0] + (b[0] - a[0]) * t)}${toHex(a[1] + (b[1] - a[1]) * t)}${toHex(a[2] + (b[2] - a[2]) * t)}`;
}

/** `rgba()` string from a hex color. */
export function hexToRgba(hex: string, alpha: number): string {
  const c = parseHex(hex);
  if (!c) return hex;
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${clamp(alpha, 0, 1)})`;
}

/** Normalize a hex color to `#rrggbb` (lowercase); returns the fallback for anything else. */
export function normalizeHex(hex: string, fallback = '#636e7a'): string {
  const c = parseHex(hex);
  return c ? `#${toHex(c[0])}${toHex(c[1])}${toHex(c[2])}` : fallback;
}

/** Collects teardown callbacks; `run()` executes them once, in reverse order, swallowing errors. */
export class Disposer {
  private fns: Array<() => void> = [];
  add(fn: () => void): void {
    this.fns.push(fn);
  }
  run(): void {
    const fns = this.fns.reverse();
    this.fns = [];
    for (const fn of fns) {
      try {
        fn();
      } catch {
        /* ignore teardown errors (map may already be removed) */
      }
    }
  }
}

/** Unique, DOM-safe id with a prefix. */
let uidCounter = 0;
export function uid(prefix = 'sb'): string {
  uidCounter += 1;
  return `${prefix}-${uidCounter.toString(36)}`;
}
