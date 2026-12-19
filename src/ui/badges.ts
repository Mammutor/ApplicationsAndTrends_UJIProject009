/** Consistent badges and chips for POI status, visibility, source and categories. */
import { getCategory, STATUS_META } from '../lib/categories';
import { html, type RawHtml } from '../lib/dom';
import { icon } from '../lib/icons';
import type { CategoryId, PoiSource, PoiStatus } from '../lib/types';
import { catVar } from './theme';

type Size = 'sm' | 'md' | 'lg';
const sizeClass = (s?: Size) => (s === 'sm' ? 'sb-badge--sm' : s === 'lg' ? 'sb-badge--lg' : '');
const iconSize = (s?: Size) => (s === 'sm' ? 12 : s === 'lg' ? 16 : 14);

/** "Pending review" / "Published" / "Rejected" with icon and color. */
export function statusBadge(status: PoiStatus, opts: { size?: Size } = {}): RawHtml {
  const m = STATUS_META[status] ?? STATUS_META.pending;
  return html`<span class="sb-badge sb-badge--${m.id} ${sizeClass(opts.size)}" title="${m.visibility}">${icon(m.icon, { size: iconSize(opts.size) })}${m.label}</span>`;
}

/** Explicit "Public" / "Not public" badge (manager lists). */
export function visibilityBadge(status: PoiStatus, opts: { size?: Size } = {}): RawHtml {
  const isPublic = STATUS_META[status]?.isPublic ?? false;
  return isPublic
    ? html`<span class="sb-badge sb-badge--public ${sizeClass(opts.size)}" title="Visible in the public touristic app">${icon('world', { size: iconSize(opts.size) })}Public</span>`
    : html`<span class="sb-badge sb-badge--private ${sizeClass(opts.size)}" title="Not visible to the public">${icon('lock', { size: iconSize(opts.size) })}Not public</span>`;
}

/** OpenStreetMap / Community / Curated. */
export function sourceBadge(source: PoiSource, opts: { size?: Size } = {}): RawHtml {
  const map = {
    osm: { cls: 'sb-badge--osm', label: 'OpenStreetMap', icon: 'map-2' as const },
    form: { cls: 'sb-badge--community', label: 'Community', icon: 'users' as const },
    manual: { cls: 'sb-badge--curated', label: 'Curated', icon: 'certificate' as const },
  }[source] ?? { cls: 'sb-badge--community', label: 'Community', icon: 'users' as const };
  return html`<span class="sb-badge ${map.cls} ${sizeClass(opts.size)}">${icon(map.icon, { size: iconSize(opts.size) })}${map.label}</span>`;
}

export function newBadge(opts: { size?: Size } = {}): RawHtml {
  return html`<span class="sb-badge sb-badge--new ${sizeClass(opts.size)}">${icon('sparkles', { size: iconSize(opts.size) })}New</span>`;
}

export function privateBadge(opts: { size?: Size; label?: string } = {}): RawHtml {
  return html`<span class="sb-badge sb-badge--private ${sizeClass(opts.size)}">${icon('lock', { size: iconSize(opts.size) })}${opts.label ?? 'Private'}</span>`;
}

export interface CategoryChipOptions {
  count?: number;
  active?: boolean;
  /** 'button' (toggle, aria-pressed) | 'span' | 'a' (needs href). Default 'span'. */
  as?: 'button' | 'span' | 'a';
  href?: string;
  size?: 'sm' | 'md';
  /** Use the plural label. Default false. */
  plural?: boolean;
  /** Extra attributes (trusted), e.g. html`data-cat="cafe"`. */
  attrs?: RawHtml;
}

/** Category chip with the colored icon disc used across the product. */
export function categoryChip(id: CategoryId | string, opts: CategoryChipOptions = {}): RawHtml {
  const c = getCategory(id);
  const cls = ['sb-chip', 'sb-chip--category', opts.size === 'sm' ? 'sb-chip--sm' : ''].filter(Boolean).join(' ');
  const inner = html`<span class="sb-chip__icon">${icon(c.icon, { size: opts.size === 'sm' ? 12 : 15 })}</span><span>${opts.plural ? c.plural : c.label}</span>${
    typeof opts.count === 'number' ? html`<span class="sb-chip__count">${opts.count.toLocaleString('en')}</span>` : ''
  }`;
  const style = catVar(c.id);
  if (opts.as === 'button') {
    return html`<button type="button" class="${cls}" data-cat="${c.id}" style="${style}" aria-pressed="${opts.active ? 'true' : 'false'}" ${opts.attrs ?? ''}>${inner}</button>`;
  }
  if (opts.as === 'a') {
    return html`<a class="${cls} ${opts.active ? 'is-active' : ''}" data-cat="${c.id}" style="${style}" href="${opts.href ?? '#'}" ${opts.attrs ?? ''}>${inner}</a>`;
  }
  return html`<span class="${cls} ${opts.active ? 'is-active' : ''}" data-cat="${c.id}" style="${style}" ${opts.attrs ?? ''}>${inner}</span>`;
}

/** Colored category icon disc (same language as the map pins). */
export function categoryIcon(id: CategoryId | string, opts: { size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'; soft?: boolean; square?: boolean } = {}): RawHtml {
  const c = getCategory(id);
  const cls = ['sb-cat-icon', opts.size && opts.size !== 'md' ? `sb-cat-icon--${opts.size}` : '', opts.soft ? 'sb-cat-icon--soft' : '', opts.square ? 'sb-cat-icon--square' : '']
    .filter(Boolean)
    .join(' ');
  const px = { xs: 12, sm: 15, md: 18, lg: 22, xl: 29 }[opts.size ?? 'md'];
  return html`<span class="${cls}" data-cat="${c.id}" style="${catVar(c.id)}" title="${c.label}">${icon(c.icon, { size: px })}</span>`;
}

/** 1–5 stars. */
export function starsHtml(n: number, opts: { size?: number } = {}): RawHtml {
  const s = Math.max(0, Math.min(5, Math.round(n)));
  return html`<span class="sb-stars" role="img" aria-label="${s} of 5 stars">${Array.from({ length: 5 }, (_, i) => icon(i < s ? 'star-filled' : 'star', { size: opts.size ?? 15, class: i < s ? '' : 'is-empty' }))}</span>`;
}

/** "$$" with the remaining symbols dimmed. */
export function priceHtml(level: number): RawHtml {
  const l = Math.max(1, Math.min(4, Math.round(level)));
  const names = ['Budget', 'Moderate', 'Upscale', 'Luxury'];
  return html`<span class="sb-price" title="${names[l - 1]}"><span class="sb-sr-only">Price level: ${names[l - 1]}</span><span aria-hidden="true">${'$'.repeat(l)}<span class="sb-price__rest">${'$'.repeat(4 - l)}</span></span></span>`;
}
