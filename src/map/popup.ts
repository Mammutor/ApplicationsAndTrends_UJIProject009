/**
 * POI card ("the beautiful popup") and the MapLibre popup that hosts it.
 *
 *   renderPoiCard(poi, { variant: 'popup' | 'sheet' | 'compact' }) → HTMLElement
 *   showPoiPopup(map, poi, opts) → maplibregl.Popup
 *
 * The same card body is used inside map popups (desktop), mobile bottom sheets and result/manager
 * lists, so a POI looks identical everywhere. All data is treated as untrusted: markup is built with
 * the escaping `html` template, URLs go through `safeUrl()` / `telHref()`.
 *
 * Importing this module imports poi-card.css (no MapLibre CSS needed for list usage).
 */
import './poi-card.css';
import { Popup, type Map as MlMap, type PaddingOptions } from 'maplibre-gl';
import { getCategory, STATUS_META } from '../lib/categories';
import { BRAND, poiDeepLink } from '../lib/brand';
import { hasArabic, html, normalizeForSearch, safeUrl, telHref, toElement, type RawHtml } from '../lib/dom';
import { icon } from '../lib/icons';
import type { Poi, PoiPhoto } from '../lib/types';
import {
  directionsUrl,
  isNewPoi,
  openState,
  openStreetMapUrl,
  prettifyOpeningHours,
  priceInfo,
  starCount,
  websiteLabel,
} from './format';
import { markerHtml, PIN_VISIBLE_HEIGHT } from './markers';
import { motionDuration, uid } from './util';

export type PoiCardVariant = 'popup' | 'sheet' | 'compact';
export type PoiCardAction = 'directions' | 'share' | 'website' | 'osm';

export interface PoiCardOptions {
  /** Layout. Default 'popup'. */
  variant?: PoiCardVariant;
  /** Photos to show (first one is the header). Takes precedence over `poi.imageUrl`. */
  photos?: readonly PoiPhoto[];
  /** Lazy photo loader (e.g. `service.getPhotos`), used when no photo is known up-front. */
  loadPhotos?: (poi: Poi) => Promise<PoiPhoto[]>;
  /** Show the review status badge + status pin (manager). Default false. */
  showStatus?: boolean;
  /** Renders a close button that calls this. */
  onClose?: () => void;
  /** Show the action buttons (directions / share / website). Default true except for 'compact'. */
  actions?: boolean;
  /** Heading level of the name. Default 3. */
  headingLevel?: 2 | 3 | 4;
  /** Analytics / UI hook called after an action was triggered. */
  onAction?: (action: PoiCardAction, poi: Poi) => void;
  /** "Now" for the New badge and open-now state (tests). */
  now?: number;
}

const WIFI_TEXT = { yes: 'Wi-Fi available', no: 'No Wi-Fi' } as const;
const WHEELCHAIR_TEXT = {
  yes: 'Wheelchair accessible',
  limited: 'Limited wheelchair access',
  no: 'Not wheelchair accessible',
} as const;
const SOURCE_TEXT = { osm: 'OpenStreetMap', form: 'Community', manual: 'Curated' } as const;

/** First usable photo for a POI from explicit photos or its image_url. */
function pickPhoto(poi: Poi, photos?: readonly PoiPhoto[]): { url: string; credit?: string } | null {
  for (const p of photos ?? []) {
    const url = safeUrl(p.url, { allowData: 'image' });
    if (url && !url.startsWith('mailto:') && !url.startsWith('tel:')) return { url, credit: p.credit };
  }
  const url = safeUrl(poi.imageUrl, { allowData: 'image' });
  if (url && /^(https?:|data:image\/)/i.test(url)) return { url, credit: poi.imageCredit };
  return null;
}

function heading(level: 2 | 3 | 4, id: string, cls: string, content: RawHtml | string, attrs: RawHtml = html``): RawHtml {
  switch (level) {
    case 2:
      return html`<h2 class="${cls}" id="${id}" ${attrs}>${content}</h2>`;
    case 4:
      return html`<h4 class="${cls}" id="${id}" ${attrs}>${content}</h4>`;
    default:
      return html`<h3 class="${cls}" id="${id}" ${attrs}>${content}</h3>`;
  }
}

function starsHtml(n: number): RawHtml {
  return html`<span class="sb-poi-card__stars" role="img" aria-label="${n}-star rating">${Array.from({ length: 5 }, (_, i) =>
    icon(i < n ? 'star-filled' : 'star', { size: 14, class: i < n ? 'is-on' : 'is-off' }),
  )}</span>`;
}

function priceHtml(level: number | undefined): RawHtml | '' {
  const p = priceInfo(level);
  if (!p) return '';
  return html`<span class="sb-poi-card__price" title="${p.text}"><span class="sb-visually-hidden">Price: ${p.text}</span><span aria-hidden="true">${p.symbols}<span class="is-off">${'$'.repeat(4 - p.level)}</span></span></span>`;
}

function statusBadge(poi: Poi): RawHtml {
  const meta = STATUS_META[poi.status] ?? STATUS_META.pending;
  return html`<span class="sb-poi-card__status sb-poi-card__status--${meta.id}" title="${meta.visibility}">
    ${icon(meta.isPublic ? 'world' : 'lock', { size: 13 })}<span>${meta.label}</span><span class="sb-poi-card__status-vis">· ${meta.isPublic ? 'Public' : 'Not public'}</span>
  </span>`;
}

function detailRows(poi: Poi, now: Date): RawHtml {
  const rows: RawHtml[] = [];
  const place = [poi.district, poi.address].filter((s) => typeof s === 'string' && s.trim());
  if (place.length) {
    rows.push(html`<li class="sb-poi-card__row">${icon('map-pin', { size: 16 })}<span>${place.join(' · ')}</span></li>`);
  }
  if (poi.openingHours?.trim()) {
    const st = openState(poi.openingHours, now);
    rows.push(html`<li class="sb-poi-card__row">${icon('clock', { size: 16 })}<span>
      ${st ? html`<span class="sb-poi-card__open ${st.open ? 'is-open' : 'is-closed'}">${st.label}</span> ` : ''}${prettifyOpeningHours(poi.openingHours)}
    </span></li>`);
  }
  const tel = telHref(poi.phone);
  if (poi.phone?.trim()) {
    const shown = poi.phone.split(/[;,]/)[0]!.trim();
    rows.push(
      html`<li class="sb-poi-card__row">${icon('phone', { size: 16 })}${tel ? html`<a href="${tel}" dir="ltr">${shown}</a>` : html`<span dir="ltr">${shown}</span>`}</li>`,
    );
  }
  const web = safeUrl(poi.website);
  const host = websiteLabel(poi.website);
  if (web && host) {
    rows.push(
      html`<li class="sb-poi-card__row">${icon('world-www', { size: 16 })}<a href="${web}" target="_blank" rel="noopener noreferrer">${host}</a></li>`,
    );
  }
  const mail = typeof poi.email === 'string' && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(poi.email.trim()) ? poi.email.trim() : null;
  const mailHref = mail ? safeUrl(`mailto:${mail}`) : null;
  if (mail && mailHref) {
    rows.push(html`<li class="sb-poi-card__row">${icon('mail', { size: 16 })}<a href="${mailHref}">${mail}</a></li>`);
  }
  if (poi.wifi === 'yes' || poi.wifi === 'no') {
    rows.push(html`<li class="sb-poi-card__row">${icon(poi.wifi === 'yes' ? 'wifi' : 'wifi-off', { size: 16 })}<span>${WIFI_TEXT[poi.wifi]}</span></li>`);
  }
  if (poi.wheelchair === 'yes' || poi.wheelchair === 'limited' || poi.wheelchair === 'no') {
    rows.push(html`<li class="sb-poi-card__row">${icon('wheelchair', { size: 16 })}<span>${WHEELCHAIR_TEXT[poi.wheelchair]}</span></li>`);
  }
  return rows.length ? html`<ul class="sb-poi-card__details">${rows}</ul>` : html``;
}

/** Copy text to the clipboard (async API with a legacy fallback). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back below */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'sb-visually-hidden';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

async function sharePoi(poi: Poi, button: HTMLButtonElement): Promise<void> {
  const url = poiDeepLink(poi.id);
  const data: ShareData = { title: `${poi.name} — ${BRAND.name}`, text: poi.name, url };
  if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
    try {
      await navigator.share(data);
      return;
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return; // user closed the share sheet
    }
  }
  const ok = await copyText(url);
  const label = button.querySelector<HTMLElement>('.sb-poi-card__action-label');
  if (!label) return;
  const prev = button.dataset.label ?? label.textContent ?? 'Share';
  button.dataset.label = prev;
  label.textContent = ok ? 'Copied!' : 'Copy failed';
  button.classList.toggle('is-done', ok);
  window.clearTimeout(Number(button.dataset.timer));
  button.dataset.timer = String(
    window.setTimeout(() => {
      label.textContent = prev;
      button.classList.remove('is-done');
    }, 2000),
  );
}

function photoMarkup(photo: { url: string; credit?: string }, name: string): RawHtml {
  return html`<img class="sb-poi-card__photo" src="${photo.url}" alt="Photo of ${name}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
    ${photo.credit?.trim()
      ? html`<span class="sb-poi-card__credit" title="${photo.credit.trim()}">${icon('camera', { size: 12 })}<span>${photo.credit.trim()}</span></span>`
      : ''}`;
}

/** Wire an <img> inside `media`: fade in on load, fall back to the category artwork on error. */
function wirePhoto(media: HTMLElement): void {
  const img = media.querySelector<HTMLImageElement>('.sb-poi-card__photo');
  if (!img) return;
  media.classList.add('has-photo');
  const done = () => media.classList.add('is-loaded');
  const fail = () => {
    img.remove();
    media.querySelector('.sb-poi-card__credit')?.remove();
    media.classList.remove('has-photo', 'is-loaded');
  };
  if (img.complete && img.naturalWidth > 0) done();
  else {
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', fail, { once: true });
  }
}

function renderCompact(poi: Poi, opts: PoiCardOptions, titleId: string): HTMLElement {
  const cat = getCategory(poi.category);
  const photo = pickPhoto(poi, opts.photos);
  const level = opts.headingLevel ?? 3;
  const stars = cat.hasStars ? starCount(poi.stars) : null;
  const meta = [poi.subcategory?.trim() || cat.label, poi.district?.trim()].filter(Boolean).join(' · ');
  const el = toElement(html`
    <article class="sb-poi-card sb-poi-card--compact" aria-labelledby="${titleId}">
      <span class="sb-poi-card__thumb ${photo ? 'has-photo' : ''}">
        ${photo
          ? html`<img class="sb-poi-card__thumb-img" src="${photo.url}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
          : ''}
        <span class="sb-poi-card__thumb-pin">${markerHtml(cat.id, { size: 40, status: opts.showStatus ? poi.status : undefined })}</span>
      </span>
      <div class="sb-poi-card__c-body">
        ${heading(level, titleId, 'sb-poi-card__title', poi.name, hasArabic(poi.name) ? html`lang="ar" dir="auto"` : html``)}
        <p class="sb-poi-card__c-meta">${meta}</p>
        ${stars || priceInfo(poi.priceLevel) || opts.showStatus
          ? html`<p class="sb-poi-card__c-extra">${stars ? starsHtml(stars) : ''}${priceHtml(poi.priceLevel)}${opts.showStatus ? statusBadge(poi) : ''}</p>`
          : ''}
      </div>
    </article>`);
  el.style.setProperty('--cat-color', cat.color);
  const img = el.querySelector<HTMLImageElement>('.sb-poi-card__thumb-img');
  img?.addEventListener('error', () => {
    img.remove();
    el.querySelector('.sb-poi-card__thumb')?.classList.remove('has-photo');
  }, { once: true });
  return el;
}

/**
 * Render the POI card. Variants:
 *  - 'popup'   ≈ 340 px wide map popup (photo or category artwork header, clamped description)
 *  - 'sheet'   full-width body for a mobile bottom sheet / side panel (taller header, longer clamp)
 *  - 'compact' one-line list item (thumbnail or pin, name, type · district, stars/price/status)
 */
export function renderPoiCard(poi: Poi, opts: PoiCardOptions = {}): HTMLElement {
  const variant = opts.variant ?? 'popup';
  const titleId = uid('sb-poi-title');
  if (variant === 'compact') return renderCompact(poi, opts, titleId);

  const now = opts.now ?? Date.now();
  const cat = getCategory(poi.category);
  const level = opts.headingLevel ?? 3;
  const photo = pickPhoto(poi, opts.photos);
  const showArabic = Boolean(poi.nameAr?.trim()) && normalizeForSearch(poi.nameAr) !== normalizeForSearch(poi.name);
  const stars = cat.hasStars ? starCount(poi.stars) : null;
  const price = priceHtml(poi.priceLevel);
  const isNew = isNewPoi(poi, now);
  const descId = uid('sb-poi-desc');
  const desc = poi.description?.trim() ?? '';
  const showActions = opts.actions ?? true;
  const web = safeUrl(poi.website);
  const host = websiteLabel(poi.website);

  const el = toElement(html`
    <article class="sb-poi-card sb-poi-card--${variant}" aria-labelledby="${titleId}" data-poi-id="${poi.id}">
      <div class="sb-poi-card__media">
        <div class="sb-poi-card__art" aria-hidden="true">
          <span class="sb-poi-card__art-glyph">${icon(cat.icon, { size: variant === 'sheet' ? 34 : 30, strokeWidth: 1.75 })}</span>
        </div>
        ${photo ? photoMarkup(photo, poi.name) : ''}
        ${isNew ? html`<span class="sb-poi-card__new">${icon('sparkles', { size: 13 })}New</span>` : ''}
        ${opts.onClose
          ? html`<button type="button" class="sb-poi-card__close" aria-label="Close details of ${poi.name}">${icon('x', { size: 18, strokeWidth: 2.25 })}</button>`
          : ''}
      </div>
      <div class="sb-poi-card__body">
        <p class="sb-poi-card__eyebrow">
          <span class="sb-poi-card__chip">${icon(cat.icon, { size: 14 })}<span>${cat.label}</span></span>
          ${poi.subcategory?.trim() ? html`<span class="sb-poi-card__sub">${poi.subcategory.trim()}</span>` : ''}
        </p>
        ${heading(level, titleId, 'sb-poi-card__title', poi.name, hasArabic(poi.name) ? html`lang="ar" dir="auto"` : html``)}
        ${showArabic ? html`<p class="sb-poi-card__title-ar" lang="ar" dir="rtl">${poi.nameAr!.trim()}</p>` : ''}
        ${stars || price ? html`<p class="sb-poi-card__meta">${stars ? starsHtml(stars) : ''}${price}</p>` : ''}
        ${desc
          ? html`<div class="sb-poi-card__desc-wrap">
              <p class="sb-poi-card__desc" id="${descId}" dir="auto">${desc}</p>
              <button type="button" class="sb-poi-card__more" aria-expanded="false" aria-controls="${descId}" ${desc.length < 90 ? 'hidden' : ''}>
                <span class="sb-poi-card__more-label">More</span>${icon('chevron-down', { size: 14 })}
              </button>
            </div>`
          : ''}
        ${detailRows(poi, new Date(now))}
        <p class="sb-poi-card__badges">
          <span class="sb-poi-card__source sb-poi-card__source--${poi.source}">
            ${icon(poi.source === 'osm' ? 'map-2' : poi.source === 'form' ? 'users' : 'certificate', { size: 13 })}<span>${SOURCE_TEXT[poi.source] ?? 'Community'}</span>
          </span>
          ${opts.showStatus ? statusBadge(poi) : ''}
        </p>
      </div>
      ${showActions
        ? html`<div class="sb-poi-card__actions">
            <a class="sb-poi-card__action sb-poi-card__action--primary" data-action="directions" href="${directionsUrl(poi)}" target="_blank" rel="noopener noreferrer">
              ${icon('route', { size: 17 })}<span class="sb-poi-card__action-label">Directions</span>
            </a>
            <button type="button" class="sb-poi-card__action" data-action="share">
              ${icon('share', { size: 17 })}<span class="sb-poi-card__action-label" aria-live="polite">Share</span>
            </button>
            ${web && host
              ? html`<a class="sb-poi-card__action" data-action="website" href="${web}" target="_blank" rel="noopener noreferrer">
                  ${icon('external-link', { size: 17 })}<span class="sb-poi-card__action-label">Website</span>
                </a>`
              : ''}
          </div>
          <p class="sb-poi-card__foot">
            <a class="sb-poi-card__osm" data-action="osm" href="${openStreetMapUrl(poi)}" target="_blank" rel="noopener noreferrer">
              ${icon('map', { size: 13 })}<span>Open in OpenStreetMap</span>${icon('arrow-up-right', { size: 12 })}
            </a>
          </p>`
        : ''}
    </article>`);

  // Dynamic value only: the category color drives chip, artwork and accents.
  el.style.setProperty('--cat-color', cat.color);

  const media = el.querySelector<HTMLElement>('.sb-poi-card__media')!;
  wirePhoto(media);
  if (!photo && opts.loadPhotos) {
    opts
      .loadPhotos(poi)
      .then((photos) => {
        const p = pickPhoto({ ...poi, imageUrl: undefined }, photos);
        if (!p || !el.isConnected && !media.isConnected && media.querySelector('img')) return;
        if (media.querySelector('.sb-poi-card__photo')) return;
        media.querySelector('.sb-poi-card__art')!.insertAdjacentElement('afterend', toElement(html`<span class="sb-poi-card__photo-wrap">${photoMarkup(p, poi.name)}</span>`));
        const wrap = media.querySelector('.sb-poi-card__photo-wrap')!;
        wrap.replaceWith(...Array.from(wrap.childNodes));
        wirePhoto(media);
      })
      .catch(() => undefined);
  }

  el.querySelector('.sb-poi-card__close')?.addEventListener('click', () => opts.onClose?.());

  const more = el.querySelector<HTMLButtonElement>('.sb-poi-card__more');
  const descEl = el.querySelector<HTMLElement>('.sb-poi-card__desc');
  if (more && descEl) {
    more.addEventListener('click', () => {
      const open = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(open));
      descEl.classList.toggle('is-expanded', open);
      more.querySelector('.sb-poi-card__more-label')!.textContent = open ? 'Less' : 'More';
    });
    if (!more.hidden) {
      // Hide "More" when the clamped text actually fits (one read, after layout).
      requestAnimationFrame(() => {
        if (descEl.isConnected && descEl.scrollHeight - descEl.clientHeight <= 2) more.hidden = true;
      });
    }
  }

  el.querySelector<HTMLButtonElement>('[data-action="share"]')?.addEventListener('click', (e) => {
    void sharePoi(poi, e.currentTarget as HTMLButtonElement).then(() => opts.onAction?.('share', poi));
  });
  for (const a of el.querySelectorAll<HTMLAnchorElement>('a[data-action]')) {
    a.addEventListener('click', () => opts.onAction?.(a.dataset.action as PoiCardAction, poi));
  }
  return el;
}

// ---------------------------------------------------------------------------------------------
// MapLibre popup
// ---------------------------------------------------------------------------------------------

export interface PoiPopupOptions extends Omit<PoiCardOptions, 'variant' | 'onClose'> {
  /** Distance (px) from the coordinate up to the popup tip. Default: height of a selected pin. */
  offset?: number;
  /** Close when the map is clicked (MapLibre option). Default true. PoiLayer manages this itself. */
  closeOnClick?: boolean;
  /** Default '360px'. */
  maxWidth?: string;
  /** Pan the map so the whole popup is visible (respecting `padding`). Default true. */
  autoPan?: boolean;
  /** Safe area for auto-pan, e.g. floating panels. Default: the map's camera padding. */
  padding?: number | Partial<PaddingOptions>;
  /** Move focus into the popup when it opens (MapLibre `focusAfterOpen`). Default true. */
  focus?: boolean;
  /** Called once when the popup closes for any reason. */
  onClose?: () => void;
  /** Extra classes on the popup container. */
  className?: string;
}

/** Selected pins are drawn at this scale (poi-layer.ts) — popups sit just above them. */
export const SELECTED_PIN_SCALE = 1.2;

interface Pad {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

function toPadding(p: number | Partial<PaddingOptions> | undefined, map: MlMap): Pad {
  if (typeof p === 'number') return { top: p, right: p, bottom: p, left: p };
  const cam = map.getPadding();
  return {
    top: p?.top ?? cam.top ?? 0,
    right: p?.right ?? cam.right ?? 0,
    bottom: p?.bottom ?? cam.bottom ?? 0,
    left: p?.left ?? cam.left ?? 0,
  };
}

/** Pan the map (if needed) so the popup element is fully inside the map minus padding. */
export function ensurePopupInView(map: MlMap, popup: Popup, padding?: number | Partial<PaddingOptions>): void {
  const run = () => {
    const el = popup.getElement();
    if (!el || !popup.isOpen()) return;
    const box = map.getContainer().getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const pad = toPadding(padding, map);
    const m = 12;
    let dx = 0;
    let dy = 0;
    if (r.top < box.top + pad.top + m) dy = r.top - (box.top + pad.top + m);
    if (r.left < box.left + pad.left + m) dx = r.left - (box.left + pad.left + m);
    else if (r.right > box.right - pad.right - m) dx = r.right - (box.right - pad.right - m);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) map.panBy([dx, dy], { duration: motionDuration(350) });
  };
  if (map.isMoving()) map.once('moveend', () => requestAnimationFrame(run));
  else requestAnimationFrame(run);
}

/**
 * Open the POI card in a MapLibre popup above the POI's pin.
 * Custom class `sb-popup`, open animation (disabled for reduced motion), styled close button,
 * Escape closes, focus returns to where it was, the map auto-pans so the card is fully visible.
 */
export function showPoiPopup(map: MlMap, poi: Poi, opts: PoiPopupOptions = {}): Popup {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const offsetY = opts.offset ?? Math.round(PIN_VISIBLE_HEIGHT * SELECTED_PIN_SCALE + 4);
  const side = Math.round(16 * SELECTED_PIN_SCALE + 6);
  const mid = Math.round(offsetY / 2);
  const popup = new Popup({
    closeButton: false,
    closeOnClick: opts.closeOnClick ?? true,
    maxWidth: opts.maxWidth ?? '360px',
    className: ['sb-popup', opts.className].filter(Boolean).join(' '),
    anchor: 'bottom',
    focusAfterOpen: opts.focus ?? true,
    offset: {
      center: [0, 0],
      top: [0, 6],
      'top-left': [0, 6],
      'top-right': [0, 6],
      bottom: [0, -offsetY],
      'bottom-left': [0, -offsetY],
      'bottom-right': [0, -offsetY],
      left: [side, -mid],
      right: [-side, -mid],
    },
  });
  const card = renderPoiCard(poi, { ...opts, variant: 'popup', onClose: () => popup.remove() });

  // Never taller than the map (header + scrollable body).
  const h = map.getContainer().clientHeight;
  if (h > 0) card.style.setProperty('--sb-popup-max-h', `${Math.max(220, h - offsetY - 32)}px`);

  card.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      popup.remove();
    }
  });
  popup.on('close', () => {
    if (previousFocus?.isConnected && card.contains(document.activeElement)) previousFocus.focus({ preventScroll: true });
    opts.onClose?.();
  });
  popup.setLngLat([poi.lon, poi.lat]).setDOMContent(card).addTo(map);
  if (opts.autoPan ?? true) ensurePopupInView(map, popup, opts.padding);
  return popup;
}
