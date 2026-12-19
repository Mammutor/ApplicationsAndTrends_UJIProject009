/**
 * Public touristic app: full-screen map of approved POIs with category filters, search,
 * results list, legend, beautiful popups (desktop) / bottom sheet (mobile) and deep links.
 *
 * URL state:  /map/?cat=hotel,cafe&q=masgouf#poi=osm-node-123
 */
import './map-page.css';
import { ROUTES, poiDeepLink } from '../../lib/brand';
import { CATEGORIES, getCategory } from '../../lib/categories';
import { getConfig } from '../../lib/config';
import { debounce, formatDistance, haversineMeters, html, normalizeForSearch, qs, render, toElement } from '../../lib/dom';
import { icon } from '../../lib/icons';
import type { CategoryId, Poi } from '../../lib/types';
import { isCategoryId } from '../../lib/categories';
import { getPublicDataService } from '../../data';
import { addPoiLayer, createMap, markerHtml, renderPoiCard, type PoiLayer } from '../../map';
import { categoryChip, initPage, toast } from '../../ui';

const data = getPublicDataService();
const isMobile = () => window.matchMedia('(max-width: 767px)').matches;

interface State {
  pois: Poi[];
  categories: Set<CategoryId>;
  query: string;
  selected: Poi | null;
  legendOpen: boolean;
  panelOpen: boolean;
}

const state: State = {
  pois: [],
  categories: new Set(),
  query: '',
  selected: null,
  legendOpen: !isMobile() && window.innerHeight >= 860,
  panelOpen: true,
};

// ---------------------------------------------------------------- URL state
function readUrl(): void {
  const params = new URLSearchParams(location.search);
  const cats = (params.get('cat') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(isCategoryId);
  state.categories = new Set(cats);
  state.query = (params.get('q') ?? '').trim();
}

function writeUrl(): void {
  const params = new URLSearchParams();
  if (state.categories.size) params.set('cat', [...state.categories].join(','));
  if (state.query) params.set('q', state.query);
  const search = params.toString();
  const hash = state.selected ? `#poi=${encodeURIComponent(state.selected.id)}` : '';
  const url = `${location.pathname}${search ? `?${search}` : ''}${hash}`;
  if (url !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(null, '', url);
}

function poiIdFromHash(): string | null {
  const m = /^#poi=(.+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]!) : null;
}

// ---------------------------------------------------------------- Filtering
function matchesQuery(poi: Poi, q: string): boolean {
  if (!q) return true;
  const hay = normalizeForSearch([poi.name, poi.nameAr, poi.subcategory, poi.district, poi.address, getCategory(poi.category).label].filter(Boolean).join(' '));
  return q.split(' ').every((term) => hay.includes(term));
}

function currentPredicate(): (poi: Poi) => boolean {
  const q = normalizeForSearch(state.query);
  const cats = state.categories;
  return (poi) => (cats.size === 0 || cats.has(poi.category)) && matchesQuery(poi, q);
}

// ---------------------------------------------------------------- Layout
const { main } = initPage({ active: 'map', header: 'app', footer: false });

render(
  main,
  html`
    <div class="sb-app" id="map-app">
      <div class="sb-app__map" id="map"></div>

      <aside class="sb-map-panel sb-map-panel--top-left sb-glass mp-panel" aria-label="Search and filters">
        <div class="mp-search">
          <div class="sb-input-wrap">
            ${icon('search', { size: 18 })}
            <input class="sb-input" id="mp-search" type="search" placeholder="Search places, e.g. masgouf, Karrada, فندق" autocomplete="off" aria-label="Search places" />
            <button type="button" class="sb-input-wrap__clear" id="mp-search-clear" aria-label="Clear search" hidden>${icon('x', { size: 16 })}</button>
          </div>
          <button type="button" class="sb-btn sb-btn--icon sb-btn--ghost sb-btn--neutral mp-panel__toggle" id="mp-panel-toggle" aria-expanded="true" aria-controls="mp-panel-body" aria-label="Collapse results">
            ${icon('chevron-up', { size: 20 })}
          </button>
        </div>
        <div class="mp-chips sb-chip-set sb-chip-set--scroll" id="mp-chips" role="group" aria-label="Filter by category"></div>
        <div class="mp-panel__body" id="mp-panel-body">
          <div class="mp-results__head">
            <span class="mp-results__count" id="mp-count" aria-live="polite">Loading places…</span>
            <button type="button" class="sb-btn sb-btn--sm sb-btn--ghost" id="mp-reset" hidden>${icon('x', { size: 14 })}Clear filters</button>
          </div>
          <ul class="mp-results sb-list" id="mp-results" role="list" aria-label="Places in view"></ul>
        </div>
      </aside>

      <aside class="sb-map-panel sb-map-panel--bottom-left sb-glass mp-legend" id="mp-legend" aria-label="Legend">
        <button type="button" class="mp-legend__toggle" id="mp-legend-toggle" aria-expanded="true" aria-controls="mp-legend-body">
          ${icon('list-details', { size: 16 })}<span>Legend</span>${icon('chevron-down', { size: 16, class: 'mp-legend__chevron' })}
        </button>
        <ul class="mp-legend__list" id="mp-legend-body" role="list"></ul>
      </aside>

      <a class="sb-btn sb-btn--primary mp-cta" href="${ROUTES.submit}">${icon('map-pin-plus', { size: 18 })}<span>Add your place</span></a>

      <div class="sb-sheet mp-sheet" id="mp-sheet" data-state="closed" role="dialog" aria-label="Place details" aria-hidden="true">
        <div class="sb-sheet__grip" id="mp-sheet-grip"></div>
        <div class="sb-sheet__body" id="mp-sheet-body"></div>
      </div>
    </div>`,
);

const els = {
  app: qs<HTMLElement>('#map-app'),
  search: qs<HTMLInputElement>('#mp-search'),
  searchClear: qs<HTMLButtonElement>('#mp-search-clear'),
  chips: qs<HTMLElement>('#mp-chips'),
  panel: qs<HTMLElement>('.mp-panel'),
  panelBody: qs<HTMLElement>('#mp-panel-body'),
  panelToggle: qs<HTMLButtonElement>('#mp-panel-toggle'),
  count: qs<HTMLElement>('#mp-count'),
  reset: qs<HTMLButtonElement>('#mp-reset'),
  results: qs<HTMLElement>('#mp-results'),
  legend: qs<HTMLElement>('#mp-legend'),
  legendToggle: qs<HTMLButtonElement>('#mp-legend-toggle'),
  legendBody: qs<HTMLElement>('#mp-legend-body'),
  sheet: qs<HTMLElement>('#mp-sheet'),
  sheetBody: qs<HTMLElement>('#mp-sheet-body'),
  sheetGrip: qs<HTMLElement>('#mp-sheet-grip'),
};

let layer: PoiLayer | null = null;

// ---------------------------------------------------------------- Chips & legend
function countsByCategory(pois: readonly Poi[]): Map<CategoryId, number> {
  const m = new Map<CategoryId, number>();
  for (const p of pois) m.set(p.category, (m.get(p.category) ?? 0) + 1);
  return m;
}

function renderChips(): void {
  const counts = countsByCategory(state.pois.filter((p) => matchesQuery(p, normalizeForSearch(state.query))));
  const cats = CATEGORIES.filter((c) => (counts.get(c.id) ?? 0) > 0 || state.categories.has(c.id));
  render(
    els.chips,
    html`${cats.map((c) => categoryChip(c.id, { as: 'button', active: state.categories.has(c.id), count: counts.get(c.id) ?? 0, plural: true }))}`,
  );
  els.chips.classList.toggle('is-filtering', state.categories.size > 0);
}

function renderLegend(): void {
  const counts = countsByCategory(state.pois);
  render(
    els.legendBody,
    html`${CATEGORIES.filter((c) => (counts.get(c.id) ?? 0) > 0).map(
      (c) => html`<li class="mp-legend__item">${markerHtml(c.id, { size: 30 })}<span>${c.plural}</span><span class="mp-legend__count">${counts.get(c.id)}</span></li>`,
    )}`,
  );
}

function setLegend(open: boolean): void {
  state.legendOpen = open;
  els.legend.classList.toggle('is-collapsed', !open);
  els.legendToggle.setAttribute('aria-expanded', String(open));
}

function setPanel(open: boolean): void {
  state.panelOpen = open;
  els.panel.classList.toggle('is-collapsed', !open);
  els.app.classList.toggle('has-panel-open', open && isMobile());
  els.panelToggle.setAttribute('aria-expanded', String(open));
  els.panelToggle.setAttribute('aria-label', open ? 'Collapse results' : 'Expand results');
  render(els.panelToggle, icon(open ? 'chevron-up' : 'chevron-down', { size: 20 }));
}

// ---------------------------------------------------------------- Results list
function renderResults(): void {
  if (!layer) return;
  const filtered = layer.getFiltered();
  const center = layer.map.getCenter();
  const visible = layer.getVisiblePois();
  const base = visible.length ? visible : filtered;
  const sorted = [...base]
    .map((p) => ({ p, d: haversineMeters({ lon: center.lng, lat: center.lat }, p) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 60);
  const total = filtered.length;
  const filtering = state.categories.size > 0 || state.query !== '';
  els.count.textContent = total === 0 ? 'No places match' : `${total.toLocaleString('en')} place${total === 1 ? '' : 's'}${filtering ? ' match' : ''}${visible.length && visible.length < total ? ` · ${visible.length.toLocaleString('en')} in view` : ''}`;
  els.reset.hidden = !filtering;

  if (!sorted.length) {
    render(
      els.results,
      html`<li class="sb-empty sb-empty--compact">
        <span class="sb-empty__art">${icon('map-search', { size: 30 })}</span>
        <p class="sb-empty__title">Nothing here yet</p>
        <p class="sb-empty__text">${filtering ? 'Try another search or clear the filters.' : 'Zoom out or pan the map to find places.'}</p>
        ${filtering ? html`<div class="sb-empty__actions"><button type="button" class="sb-btn sb-btn--sm sb-btn--secondary" data-reset>Clear filters</button></div>` : ''}
      </li>`,
    );
    return;
  }
  const frag = document.createDocumentFragment();
  for (const { p, d } of sorted) {
    const li = document.createElement('li');
    const btn = toElement<HTMLButtonElement>(html`<button type="button" class="mp-result ${state.selected?.id === p.id ? 'is-selected' : ''}" data-id="${p.id}" aria-current="${state.selected?.id === p.id ? 'true' : 'false'}"></button>`);
    const card = renderPoiCard(p, { variant: 'compact', headingLevel: 3 });
    btn.append(card, toElement(html`<span class="mp-result__dist">${formatDistance(d)}</span>`));
    li.append(btn);
    frag.append(li);
  }
  els.results.replaceChildren(frag);
}

const renderResultsDebounced = debounce(renderResults, 120);

// ---------------------------------------------------------------- Selection (sheet on mobile)
function setSheet(stateName: 'closed' | 'peek' | 'open'): void {
  els.sheet.dataset.state = stateName;
  els.sheet.setAttribute('aria-hidden', String(stateName === 'closed'));
  els.app.classList.toggle('has-sheet', stateName !== 'closed');
}

function showSelectedInSheet(poi: Poi): void {
  const card = renderPoiCard(poi, {
    variant: 'sheet',
    loadPhotos: (p) => data.getPhotos(p),
    onClose: () => layer?.select(null, { fly: false }),
  });
  els.sheetBody.replaceChildren(card);
  setSheet('peek');
}

function onSelect(poi: Poi | null): void {
  state.selected = poi;
  writeUrl();
  for (const b of els.results.querySelectorAll<HTMLElement>('.mp-result')) {
    const on = b.dataset.id === poi?.id;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-current', on ? 'true' : 'false');
  }
  if (isMobile()) {
    if (poi) {
      showSelectedInSheet(poi);
      setPanel(false);
    } else setSheet('closed');
  }
  if (poi) document.title = `${poi.name} — Salam Baghdad`;
  else document.title = 'Explore Baghdad — Salam Baghdad';
}

// Sheet drag (peek ↔ open ↔ closed)
let dragStartY = 0;
let dragging = false;
els.sheetGrip.addEventListener('pointerdown', (e) => {
  dragging = true;
  dragStartY = e.clientY;
  els.sheetGrip.setPointerCapture(e.pointerId);
});
els.sheetGrip.addEventListener('pointerup', (e) => {
  if (!dragging) return;
  dragging = false;
  const dy = e.clientY - dragStartY;
  const current = els.sheet.dataset.state;
  if (dy < -30) setSheet('open');
  else if (dy > 30) {
    if (current === 'open') setSheet('peek');
    else layer?.select(null, { fly: false });
  } else setSheet(current === 'open' ? 'peek' : 'open');
});

// ---------------------------------------------------------------- Apply filter
function applyFilter(): void {
  layer?.setFilter({ predicate: currentPredicate() });
  renderChips();
  renderResults();
  writeUrl();
}

// ---------------------------------------------------------------- Events
els.chips.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-cat]');
  if (!btn) return;
  const id = btn.dataset.cat as CategoryId;
  if (state.categories.has(id)) state.categories.delete(id);
  else state.categories.add(id);
  applyFilter();
});

els.search.addEventListener(
  'input',
  debounce(() => {
    state.query = els.search.value.trim();
    els.searchClear.hidden = !state.query;
    applyFilter();
  }, 180),
);
els.search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const first = els.results.querySelector<HTMLButtonElement>('.mp-result');
    first?.click();
  }
});
els.searchClear.addEventListener('click', () => {
  els.search.value = '';
  state.query = '';
  els.searchClear.hidden = true;
  applyFilter();
  els.search.focus();
});

const resetFilters = () => {
  state.categories.clear();
  state.query = '';
  els.search.value = '';
  els.searchClear.hidden = true;
  applyFilter();
};
els.reset.addEventListener('click', resetFilters);
els.results.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target.closest('[data-reset]')) {
    resetFilters();
    return;
  }
  const btn = target.closest<HTMLButtonElement>('.mp-result');
  if (btn?.dataset.id) layer?.select(btn.dataset.id, { fly: true, zoom: Math.max(layer.map.getZoom(), 16) });
});
els.panelToggle.addEventListener('click', () => setPanel(!state.panelOpen));
els.legendToggle.addEventListener('click', () => setLegend(!state.legendOpen));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.selected) layer?.select(null, { fly: false });
  if (e.key === '/' && document.activeElement !== els.search) {
    e.preventDefault();
    els.search.focus();
  }
});

// ---------------------------------------------------------------- Boot
async function loadPois(): Promise<void> {
  try {
    const pois = await data.listPublicPois();
    state.pois = pois;
    layer?.setData(pois);
    renderChips();
    renderLegend();
    renderResults();
    return;
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'The places could not be loaded.';
    els.count.textContent = 'Could not load places';
    toast(msg, { tone: 'error', action: { label: 'Retry', onClick: () => void loadPois() }, timeout: 0 });
  }
}

async function boot(): Promise<void> {
  readUrl();
  els.search.value = state.query;
  els.searchClear.hidden = !state.query;
  setLegend(state.legendOpen);
  if (isMobile()) setPanel(false);

  const cfg = getConfig();
  const map = await createMap(qs<HTMLElement>('#map'), {
    basemap: cfg.defaultBasemap,
    zoom: 11.6,
    controls: { navigation: { showCompass: true }, geolocate: { onError: (m) => toast(m, { tone: 'warning' }) }, basemapSwitcher: true, resetView: true, scale: true, fullscreen: false },
  });

  layer = addPoiLayer(map, {
    mode: 'public',
    cluster: true,
    labels: true,
    popup: isMobile() ? false : { loadPhotos: (p) => data.getPhotos(p), padding: { left: 380, top: 24, right: 24, bottom: 24 } },
    onSelect,
  });
  layer.setFilter({ predicate: currentPredicate() });
  map.on('moveend', renderResultsDebounced);

  await loadPois();

  const wanted = poiIdFromHash();
  if (wanted) {
    const poi = state.pois.find((p) => p.id === wanted);
    if (poi) layer.select(poi.id, { fly: true, zoom: 16 });
    else toast('That place is not available (it may still be under review).', { tone: 'warning' });
  }

  data.subscribe(() => void loadPois());
  window.addEventListener('hashchange', () => {
    const id = poiIdFromHash();
    if (id && id !== state.selected?.id) layer?.select(id, { fly: true });
  });

  // Share link hint for keyboard users: copy with "s" when a place is selected.
  document.addEventListener('keydown', (e) => {
    if (e.key === 's' && state.selected && !(e.target instanceof HTMLInputElement)) {
      void navigator.clipboard?.writeText(poiDeepLink(state.selected.id)).then(() => toast('Link copied', { tone: 'success' }));
    }
  });
}

void boot();
