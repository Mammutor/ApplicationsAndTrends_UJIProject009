/**
 * Runtime theme hooks: category and status colors come from src/lib/categories.ts (single source
 * of truth) and are mirrored into CSS custom properties so stylesheets can use `var(--cat-cafe)`.
 */
import { CATEGORIES, STATUS_META } from '../lib/categories';
import type { CategoryId, PoiStatus } from '../lib/types';

/** Write `--cat-<id>` and `--status-<id>` custom properties on `root` (default: <html>). */
export function applyThemeVars(root: HTMLElement = document.documentElement): void {
  for (const c of CATEGORIES) root.style.setProperty(`--cat-${c.id}`, c.color);
  for (const s of Object.values(STATUS_META)) root.style.setProperty(`--status-${s.id}`, s.color);
}

/** Inline style string that sets `--cat-color` for one element: `style="${catVar('cafe')}"`. */
export function catVar(id: CategoryId | string): string {
  const c = CATEGORIES.find((x) => x.id === id) ?? CATEGORIES[CATEGORIES.length - 1]!;
  return `--cat-color: ${c.color}`;
}

/** Inline style string that sets `--status-color`. */
export function statusVar(id: PoiStatus): string {
  return `--status-color: ${STATUS_META[id].color}`;
}
