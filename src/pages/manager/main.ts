/**
 * Manager console (restricted): review community submissions, publish / reject / edit / delete,
 * and always see what is public and what is not.
 */
import './manager-page.css';
import { getManagerAuth, ManagerAuthError } from '../../auth';
import type { ManagerSession } from '../../auth/types';
import { createManagerDataService, DataServiceError, resetDemoData, type ManagerDataService, type PoiPatchInput } from '../../data';
import { ROUTES, poiDeepLink } from '../../lib/brand';
import { CATEGORIES, getCategory, isCategoryId, STATUS_META } from '../../lib/categories';
import { getConfig, getConfigIssues } from '../../lib/config';
import { debounce, formatDateTime, formatRelativeTime, html, normalizeForSearch, qs, render, safeUrl, toElement, type RawHtml } from '../../lib/dom';
import { icon } from '../../lib/icons';
import type { CategoryId, Poi, PoiPatch, PoiSource, PoiStatus, PriceLevel, TriState, Wheelchair } from '../../lib/types';
import { addPoiLayer, createMap, renderPoiCard, type PoiLayer } from '../../map';
import { categoryIcon, confirmDialog, initPage, sourceBadge, statusBadge, toast, visibilityBadge } from '../../ui';

type Tab = 'pending' | 'approved' | 'rejected' | 'all';
const TABS: Array<{ id: Tab; label: string; status?: PoiStatus }> = [
  { id: 'pending', label: 'Pending', status: 'pending' },
  { id: 'approved', label: 'Public', status: 'approved' },
  { id: 'rejected', label: 'Rejected', status: 'rejected' },
  { id: 'all', label: 'All' },
];

const cfg = getConfig();
const auth = getManagerAuth();
const { main, header } = initPage({ active: 'manager', header: 'console', footer: false, headerOptions: { title: 'Manager console' } });

// ================================================================ Sign-in
function renderSignIn(error?: string): void {
  const methods = auth.methods();
  render(
    main,
    html`
      <div class="mg-signin">
        <div class="sb-card sb-card--raised mg-signin__card">
          <div class="sb-card__body">
            <span class="mg-signin__icon">${icon('shield-lock', { size: 28 })}</span>
            <h1 class="sb-h2">Manager sign-in</h1>
            <p class="sb-text-muted">Review community proposals and decide what is published in the public touristic app.</p>
            ${error ? html`<div class="sb-alert sb-alert--danger" role="alert"><span class="sb-alert__icon">${icon('alert-circle', { size: 20 })}</span><div class="sb-alert__body">${error}</div></div>` : ''}
            ${methods.includes('oauth')
              ? html`<button type="button" class="sb-btn sb-btn--primary sb-btn--lg sb-btn--block" data-action="oauth">${icon('login', { size: 20 })}Sign in with ArcGIS</button>
                  ${methods.includes('password') ? html`<p class="mg-signin__or"><span>or use an ArcGIS built-in account</span></p>` : ''}`
              : ''}
            ${methods.includes('password')
              ? html`<form class="sb-form mg-signin__form" data-form="password" novalidate>
                  <div class="sb-field"><label class="sb-field__label" for="mg-user">ArcGIS username</label><input class="sb-input" id="mg-user" name="username" autocomplete="username" required /></div>
                  <div class="sb-field"><label class="sb-field__label" for="mg-pass">Password</label><input class="sb-input" id="mg-pass" name="password" type="password" autocomplete="current-password" required /></div>
                  <button type="submit" class="sb-btn ${methods.includes('oauth') ? 'sb-btn--secondary' : 'sb-btn--primary'} sb-btn--block">${icon('login', { size: 18 })}Sign in</button>
                </form>`
              : ''}
            ${methods.includes('passcode')
              ? html`<form class="sb-form mg-signin__form" data-form="passcode" novalidate>
                  <div class="sb-field">
                    <label class="sb-field__label" for="mg-code">Passcode</label>
                    <input class="sb-input" id="mg-code" name="passcode" type="password" autocomplete="off" required />
                    ${cfg.isDefaultPasscode ? html`<p class="sb-field__hint">Demo mode uses the passcode <code>${cfg.managerDemoPasscode}</code>. Set <code>MANAGER_DEMO_PASSCODE</code> to change it. Real access control is enforced by ArcGIS Online when the app is connected to it.</p>` : ''}
                  </div>
                  <button type="submit" class="sb-btn sb-btn--primary sb-btn--block">${icon('lock-open', { size: 18 })}Enter the console</button>
                </form>`
              : ''}
            <p class="sb-text-sm sb-text-muted"><a href="${ROUTES.hub}">← Back to the website</a></p>
          </div>
        </div>
      </div>`,
  );
  main.querySelector('[data-action="oauth"]')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.setAttribute('aria-busy', 'true');
    try {
      await auth.signInWithOAuth();
    } catch (err) {
      btn.removeAttribute('aria-busy');
      renderSignIn(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  });
  main.querySelector<HTMLFormElement>('[data-form="password"]')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    const btn = f.querySelector('button')!;
    btn.setAttribute('aria-busy', 'true');
    try {
      const session = await auth.signInWithPassword((f.elements.namedItem('username') as HTMLInputElement).value, (f.elements.namedItem('password') as HTMLInputElement).value);
      void startConsole(session);
    } catch (err) {
      renderSignIn(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  });
  main.querySelector<HTMLFormElement>('[data-form="passcode"]')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget as HTMLFormElement;
    try {
      const session = await auth.signInWithPasscode((f.elements.namedItem('passcode') as HTMLInputElement).value);
      void startConsole(session);
    } catch (err) {
      renderSignIn(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  });
  (main.querySelector<HTMLInputElement>('#mg-code') ?? main.querySelector<HTMLInputElement>('#mg-user'))?.focus();
}

// ================================================================ Console
interface ConsoleState {
  pois: Poi[];
  tab: Tab;
  query: string;
  category: CategoryId | '';
  source: PoiSource | '';
  selectedId: string | null;
  editing: boolean;
  view: 'list' | 'map';
  loading: boolean;
}

async function startConsole(session: ManagerSession): Promise<void> {
  let mgr: ManagerDataService;
  try {
    mgr = createManagerDataService(session);
  } catch (e) {
    renderSignIn(e instanceof Error ? e.message : 'Could not start the console.');
    return;
  }
  const st: ConsoleState = { pois: [], tab: 'pending', query: '', category: '', source: '', selectedId: null, editing: false, view: 'list', loading: true };
  const issues = getConfigIssues(cfg);

  header?.setActions(html`
    <span class="mg-user sb-hide-mobile">${icon('user-check', { size: 16 })}<span>${session.fullName ?? session.username}</span></span>
    <button type="button" class="sb-btn sb-btn--sm sb-btn--ghost sb-btn--neutral" id="mg-signout">${icon('logout', { size: 16 })}<span class="sb-hide-mobile">Sign out</span></button>`);
  qs('#mg-signout').addEventListener('click', async () => {
    await auth.signOut();
    location.reload();
  });

  render(
    main,
    html`
      ${cfg.dataMode === 'demo'
        ? html`<div class="sb-banner sb-banner--demo">${icon('database', { size: 18 })}<span class="sb-banner__text"><strong>Demo mode.</strong> Changes are stored in this browser only. Open the <a href="${ROUTES.map}" target="_blank" rel="noopener">public map</a> in another tab to watch published places appear.</span><button type="button" class="sb-btn sb-btn--sm sb-btn--ghost" id="mg-reset-demo">${icon('refresh', { size: 14 })}Reset demo data</button></div>`
        : ''}
      ${issues.length ? html`<div class="sb-banner sb-banner--warning">${icon('alert-triangle', { size: 18 })}<span class="sb-banner__text">${issues.join(' ')} See <code>docs/ARCGIS_SETUP.md</code>.</span></div>` : ''}
      <div class="sb-console" id="mg-console" data-view="list" data-drawer-open="false">
        <div class="sb-console__toolbar">
          <div class="sb-stats" id="mg-stats"></div>
          <div class="mg-filters">
            <div class="sb-tabs" role="tablist" id="mg-tabs"></div>
            <div class="mg-filters__row">
              <div class="sb-input-wrap mg-filters__search">${icon('search', { size: 18 })}<input class="sb-input sb-input--sm" id="mg-search" type="search" placeholder="Search name, reference, district…" aria-label="Search" /></div>
              <select class="sb-select sb-input--sm" id="mg-cat" aria-label="Category"><option value="">All categories</option>${CATEGORIES.map((c) => html`<option value="${c.id}">${c.plural}</option>`)}</select>
              <select class="sb-select sb-input--sm" id="mg-src" aria-label="Source"><option value="">All sources</option><option value="form">Community submissions</option><option value="osm">OpenStreetMap</option><option value="manual">Curated</option></select>
              <button type="button" class="sb-btn sb-btn--sm sb-btn--secondary" id="mg-refresh" data-tooltip="Refresh">${icon('refresh', { size: 16 })}<span class="sb-hide-mobile">Refresh</span></button>
              <div class="sb-segmented sb-hide-desktop" role="group" aria-label="View"><label class="sb-segmented__item"><input type="radio" name="mg-view" value="list" checked /><span>${icon('list-details', { size: 16 })}List</span></label><label class="sb-segmented__item"><input type="radio" name="mg-view" value="map" /><span>${icon('map-2', { size: 16 })}Map</span></label></div>
            </div>
          </div>
        </div>
        <section class="sb-console__list" aria-label="Places"><p class="mg-list__count" id="mg-count"></p><ul class="sb-list sb-list--divided" id="mg-list" role="list"></ul></section>
        <section class="sb-console__map" aria-label="Map"><div class="sb-app__map" id="mg-map"></div><div class="mg-map-legend sb-glass">${(['pending', 'approved', 'rejected'] as PoiStatus[]).map((s) => html`<span class="mg-map-legend__item" data-status="${s}">${icon(STATUS_META[s].icon, { size: 14 })}${STATUS_META[s].label}</span>`)}</div></section>
        <aside class="sb-console__drawer sb-drawer sb-drawer--inline mg-drawer" id="mg-drawer" aria-label="Place details"></aside>
        <div class="sb-scrim" id="mg-scrim" hidden></div>
      </div>
      <p class="mg-shortcuts sb-kbd-hint sb-hide-mobile"><kbd>J</kbd><kbd>K</kbd> next / previous · <kbd>A</kbd> approve · <kbd>R</kbd> reject · <kbd>E</kbd> edit · <kbd>Esc</kbd> close</p>`,
  );

  const els = {
    console: qs<HTMLElement>('#mg-console'),
    stats: qs<HTMLElement>('#mg-stats'),
    tabs: qs<HTMLElement>('#mg-tabs'),
    search: qs<HTMLInputElement>('#mg-search'),
    cat: qs<HTMLSelectElement>('#mg-cat'),
    src: qs<HTMLSelectElement>('#mg-src'),
    refresh: qs<HTMLButtonElement>('#mg-refresh'),
    count: qs<HTMLElement>('#mg-count'),
    list: qs<HTMLElement>('#mg-list'),
    drawer: qs<HTMLElement>('#mg-drawer'),
    scrim: qs<HTMLElement>('#mg-scrim'),
  };
  main.ownerDocument.body.querySelector('#mg-reset-demo')?.addEventListener('click', async () => {
    const { confirmed } = await confirmDialog({ title: 'Reset demo data?', message: 'All submissions, edits and status changes stored in this browser will be removed.', tone: 'danger', confirmLabel: 'Reset' });
    if (confirmed) {
      resetDemoData();
      toast('Demo data reset', { tone: 'success' });
    }
  });

  // ---------------------------------------------------------------- Derived data
  const inTab = (p: Poi) => {
    const t = TABS.find((x) => x.id === st.tab)!;
    return !t.status || p.status === t.status;
  };
  const matches = (p: Poi) => {
    if (st.category && p.category !== st.category) return false;
    if (st.source && p.source !== st.source) return false;
    if (st.query) {
      const q = normalizeForSearch(st.query);
      const hay = normalizeForSearch([p.name, p.nameAr, p.subcategory, p.district, p.address, p.id, p.submitter?.name, p.submitter?.email].filter(Boolean).join(' '));
      if (!q.split(' ').every((t) => hay.includes(t))) return false;
    }
    return true;
  };
  const listed = () =>
    st.pois.filter((p) => inTab(p) && matches(p)).sort((a, b) => (b.submittedAt ?? b.updatedAt ?? 0) - (a.submittedAt ?? a.updatedAt ?? 0) || a.name.localeCompare(b.name));
  const selected = () => st.pois.find((p) => p.id === st.selectedId) ?? null;

  // ---------------------------------------------------------------- Map
  let layer: PoiLayer | null = null;
  const map = await createMap(qs<HTMLElement>('#mg-map'), {
    zoom: 11.4,
    controls: { navigation: { showCompass: false }, geolocate: false, basemapSwitcher: true, resetView: true, scale: false },
    markers: { statuses: 'all' },
  });
  layer = addPoiLayer(map, {
    mode: 'manager',
    cluster: true,
    emphasizeStatus: 'pending',
    labels: true,
    popup: false,
    onSelect: (poi) => {
      if ((poi?.id ?? null) !== st.selectedId) select(poi?.id ?? null, { fromMap: true });
    },
  });

  // ---------------------------------------------------------------- Rendering
  function renderStats(): void {
    const n = (s: PoiStatus) => st.pois.filter((p) => p.status === s).length;
    const week = Date.now() - 7 * 86_400_000;
    const newWeek = st.pois.filter((p) => p.source === 'form' && (p.submittedAt ?? 0) >= week).length;
    const stat = (tab: Tab, label: string, value: number, iconName: Parameters<typeof icon>[0], meta: RawHtml | string, status?: PoiStatus) =>
      html`<button type="button" class="sb-stat ${status ? '' : 'sb-stat--primary'}" ${status ? html`data-status="${status}"` : ''} data-tab="${tab}" aria-pressed="${st.tab === tab ? 'true' : 'false'}">
        <span class="sb-stat__head"><span class="sb-stat__icon">${icon(iconName, { size: 18 })}</span><span class="sb-stat__label">${label}</span></span>
        <span class="sb-stat__value">${value.toLocaleString('en')}</span>
        <span class="sb-stat__meta">${meta}</span>
      </button>`;
    render(
      els.stats,
      html`${stat('pending', 'Pending review', n('pending'), 'hourglass', html`<span class="sb-stat__delta ${newWeek ? 'is-up' : ''}">+${newWeek}</span> new this week`, 'pending')}
      ${stat('approved', 'Public', n('approved'), 'world', 'visible in the app', 'approved')}
      ${stat('rejected', 'Rejected', n('rejected'), 'circle-x', 'not public', 'rejected')}
      ${stat('all', 'Total places', st.pois.length, 'map-pins', `${st.pois.filter((p) => p.source === 'form').length} from the community`)}`,
    );
  }

  function renderTabs(): void {
    render(
      els.tabs,
      html`${TABS.map((t) => {
        const count = st.pois.filter((p) => (!t.status || p.status === t.status) && matches(p)).length;
        return html`<button type="button" class="sb-tab" role="tab" data-tab="${t.id}" ${t.status ? html`data-status="${t.status}"` : ''} aria-selected="${st.tab === t.id ? 'true' : 'false'}">${t.status ? icon(STATUS_META[t.status].icon, { size: 16 }) : icon('list-details', { size: 16 })}${t.label}<span class="sb-tab__count">${count}</span></button>`;
      })}`,
    );
  }

  function renderList(): void {
    const items = listed();
    els.count.textContent = st.loading ? 'Loading…' : `${items.length.toLocaleString('en')} place${items.length === 1 ? '' : 's'}`;
    if (!items.length && !st.loading) {
      render(
        els.list,
        html`<li class="sb-empty sb-empty--compact"><span class="sb-empty__art">${icon(st.tab === 'pending' ? 'circle-check' : 'map-search', { size: 30 })}</span><p class="sb-empty__title">${st.tab === 'pending' ? 'Nothing to review' : 'No places here'}</p><p class="sb-empty__text">${st.tab === 'pending' ? 'New community submissions will appear here.' : 'Try another tab or clear the filters.'}</p></li>`,
      );
      return;
    }
    const frag = document.createDocumentFragment();
    for (const p of items.slice(0, 400)) {
      const li = document.createElement('li');
      const btn = toElement<HTMLButtonElement>(html`<button type="button" class="sb-list-row ${p.status === 'rejected' ? 'is-muted' : ''}" data-id="${p.id}" aria-current="${p.id === st.selectedId ? 'true' : 'false'}">
        <span class="sb-list-row__lead">${categoryIcon(p.category, { size: 'lg', square: true })}</span>
        <span class="sb-list-row__main">
          <span class="sb-list-row__title">${p.name}${p.nameAr ? html` <span lang="ar" dir="rtl">${p.nameAr}</span>` : ''}</span>
          <span class="sb-list-row__meta"><span>${p.subcategory ?? getCategory(p.category).label}</span>${p.district ? html`<span class="sb-sep"></span><span>${p.district}</span>` : ''}${p.submittedAt ? html`<span class="sb-sep"></span><span>${formatRelativeTime(p.submittedAt)}</span>` : ''}</span>
        </span>
        <span class="sb-list-row__trail">${visibilityBadge(p.status, { size: 'sm' })}${sourceBadge(p.source, { size: 'sm' })}</span>
      </button>`);
      li.append(btn);
      frag.append(li);
    }
    els.list.replaceChildren(frag);
    if (items.length > 400) els.list.append(toElement(html`<li class="sb-loading">Showing the first 400. Refine the filters to see more.</li>`));
  }

  function syncMap(): void {
    layer?.setData(st.pois);
    const t = TABS.find((x) => x.id === st.tab)!;
    layer?.setFilter({ predicate: (p) => (!t.status || p.status === t.status) && matches(p) });
  }

  function renderAll(): void {
    renderStats();
    renderTabs();
    renderList();
    syncMap();
    renderDrawer();
  }

  // ---------------------------------------------------------------- Drawer
  function setDrawer(open: boolean): void {
    els.console.dataset.drawerOpen = String(open);
    els.drawer.classList.toggle('is-open', open);
    els.drawer.setAttribute('aria-hidden', String(!open));
    const floating = window.innerWidth < 1280;
    els.scrim.hidden = !(open && floating);
    els.scrim.classList.toggle('is-open', open && floating);
  }

  const dl = (label: string, value: unknown): RawHtml =>
    value === undefined || value === null || value === '' ? html`` : html`<dt>${label}</dt><dd>${String(value)}</dd>`;

  function renderDrawer(): void {
    const poi = selected();
    if (!poi) {
      els.drawer.replaceChildren();
      setDrawer(false);
      return;
    }
    if (st.editing) {
      renderEditForm(poi);
      setDrawer(true);
      return;
    }
    const web = safeUrl(poi.website);
    render(
      els.drawer,
      html`
        <div class="sb-drawer__header">
          <span class="sb-drawer__title">${poi.name}</span>
          ${visibilityBadge(poi.status)}
          <button type="button" class="sb-btn sb-btn--icon sb-btn--sm sb-btn--ghost sb-btn--neutral" data-action="close" aria-label="Close details">${icon('x', { size: 18 })}</button>
        </div>
        <div class="sb-drawer__body">
          <div class="mg-drawer__card" id="mg-card"></div>
          <div class="sb-drawer__section">
            <h3 class="sb-drawer__section-title">${icon('eye', { size: 14 })}Visibility</h3>
            <div class="sb-alert ${poi.status === 'approved' ? 'sb-alert--success' : poi.status === 'rejected' ? 'sb-alert--danger' : 'sb-alert--warning'}">
              <span class="sb-alert__icon">${icon(STATUS_META[poi.status].icon, { size: 20 })}</span>
              <div class="sb-alert__body"><span class="sb-alert__title">${STATUS_META[poi.status].visibility}</span>
                ${poi.reviewedAt ? html`<span>Reviewed ${formatDateTime(poi.reviewedAt)}${poi.reviewedBy ? ` by ${poi.reviewedBy}` : ''}</span>` : html`<span>Not reviewed yet.</span>`}
                ${poi.reviewNote ? html`<span><strong>Note:</strong> ${poi.reviewNote}</span>` : ''}
              </div>
            </div>
          </div>
          ${poi.submitter || poi.source === 'form'
            ? html`<div class="sb-drawer__section">
                <div class="sb-private">
                  <p class="sb-private__title">${icon('lock', { size: 14 })}Submitted by (private, never published)</p>
                  <dl class="sb-dl">
                    ${dl('Name', poi.submitter?.name)}
                    ${poi.submitter?.email ? html`<dt>E-mail</dt><dd><a href="mailto:${poi.submitter.email}">${poi.submitter.email}</a></dd>` : ''}
                    ${dl('Phone', poi.submitter?.phone)}
                    ${dl('Relationship', poi.submitter?.role)}
                    ${dl('Consent', poi.submitter?.consent === undefined ? undefined : poi.submitter.consent ? 'Given' : 'Not given')}
                    ${dl('Submitted', poi.submittedAt ? formatDateTime(poi.submittedAt) : undefined)}
                    ${dl('Reference', poi.id.startsWith('form-') ? `SB-${poi.id.slice(5, 9).toUpperCase()}-${poi.id.slice(9).toUpperCase()}` : undefined)}
                  </dl>
                </div>
              </div>`
            : ''}
          <div class="sb-drawer__section">
            <h3 class="sb-drawer__section-title">${icon('list-details', { size: 14 })}All fields</h3>
            <dl class="sb-dl">
              ${dl('ID', poi.id)}${dl('Category', getCategory(poi.category).label)}${dl('Type', poi.subcategory)}${dl('Arabic name', poi.nameAr)}
              ${dl('District', poi.district)}${dl('Address', poi.address)}${dl('Phone', poi.phone)}${dl('Business e-mail', poi.email)}
              ${web ? html`<dt>Website</dt><dd><a href="${web}" target="_blank" rel="noopener noreferrer">${poi.website}</a></dd>` : ''}
              ${dl('Opening hours', poi.openingHours)}${dl('Price level', poi.priceLevel ? '$'.repeat(poi.priceLevel) : undefined)}${dl('Stars', poi.stars)}
              ${dl('Wi-Fi', poi.wifi)}${dl('Wheelchair', poi.wheelchair)}${dl('Coordinates', `${poi.lat.toFixed(6)}, ${poi.lon.toFixed(6)}`)}
              ${dl('Source', poi.source)}${dl('OSM id', poi.osmId)}${dl('Photo URL', poi.imageUrl)}${dl('Photo credit', poi.imageCredit)}${dl('Wikipedia', poi.wikipediaUrl)}
              ${dl('Last edit', poi.updatedAt ? formatDateTime(poi.updatedAt) : undefined)}
            </dl>
            ${poi.status === 'approved' ? html`<p class="sb-text-sm"><a href="${poiDeepLink(poi.id)}" target="_blank" rel="noopener">${icon('external-link', { size: 14 })} Open in the public app</a></p>` : ''}
          </div>
        </div>
        <div class="sb-drawer__footer">
          ${poi.status !== 'approved' ? html`<button type="button" class="sb-btn sb-btn--success" data-action="approve">${icon('world', { size: 18 })}Approve &amp; publish</button>` : html`<button type="button" class="sb-btn sb-btn--secondary" data-action="unpublish">${icon('eye-off', { size: 18 })}Unpublish</button>`}
          ${poi.status !== 'rejected' ? html`<button type="button" class="sb-btn sb-btn--danger-outline" data-action="reject">${icon('circle-x', { size: 18 })}Reject</button>` : ''}
          <button type="button" class="sb-btn sb-btn--secondary" data-action="edit">${icon('pencil', { size: 18 })}Edit</button>
          <button type="button" class="sb-btn sb-btn--ghost sb-btn--neutral" data-action="delete" aria-label="Delete">${icon('trash', { size: 18 })}</button>
        </div>`,
    );
    const card = renderPoiCard(poi, { variant: 'sheet', showStatus: true, actions: false, loadPhotos: (p) => mgr.getPhotos(p), headingLevel: 2 });
    qs('#mg-card', els.drawer).replaceChildren(card);
    setDrawer(true);
  }

  function renderEditForm(poi: Poi): void {
    const fld = (id: string, label: string, control: RawHtml) => html`<div class="sb-field"><label class="sb-field__label" for="e-${id}">${label}</label>${control}</div>`;
    const inp = (id: string, value: unknown, attrs: RawHtml = html``) => html`<input class="sb-input sb-input--sm" id="e-${id}" name="${id}" value="${value ?? ''}" ${attrs} />`;
    const sel = (id: string, value: unknown, opts: Array<[string, string]>) =>
      html`<select class="sb-select sb-input--sm" id="e-${id}" name="${id}">${opts.map(([v, l]) => html`<option value="${v}" ${String(value ?? '') === v ? 'selected' : ''}>${l}</option>`)}</select>`;
    render(
      els.drawer,
      html`
        <div class="sb-drawer__header"><span class="sb-drawer__title">Edit · ${poi.name}</span><button type="button" class="sb-btn sb-btn--icon sb-btn--sm sb-btn--ghost sb-btn--neutral" data-action="cancel-edit" aria-label="Cancel editing">${icon('x', { size: 18 })}</button></div>
        <form class="sb-drawer__body mg-edit" id="mg-edit" novalidate>
          <div class="sb-drawer__section">
            ${fld('name', 'Name', inp('name', poi.name, html`required maxlength="150"`))}
            ${fld('nameAr', 'Arabic name', inp('nameAr', poi.nameAr, html`maxlength="150" dir="rtl" lang="ar"`))}
            ${fld('category', 'Category', sel('category', poi.category, CATEGORIES.map((c) => [c.id, c.label])))}
            ${fld('subcategory', 'Type', inp('subcategory', poi.subcategory, html`maxlength="80"`))}
            ${fld('description', 'Description', html`<textarea class="sb-textarea" id="e-description" name="description" rows="4" maxlength="2000">${poi.description ?? ''}</textarea>`)}
            <div class="sb-form-row sb-form-row--2">${fld('district', 'District', inp('district', poi.district, html`maxlength="100"`))}${fld('address', 'Address', inp('address', poi.address, html`maxlength="255"`))}</div>
            <div class="sb-form-row sb-form-row--2">${fld('phone', 'Phone', inp('phone', poi.phone, html`maxlength="50" dir="ltr"`))}${fld('email', 'Business e-mail', inp('email', poi.email, html`type="email" maxlength="120" dir="ltr"`))}</div>
            ${fld('website', 'Website', inp('website', poi.website, html`type="url" maxlength="255" dir="ltr"`))}
            ${fld('openingHours', 'Opening hours', inp('openingHours', poi.openingHours, html`maxlength="255"`))}
            <div class="sb-form-row sb-form-row--2">
              ${fld('priceLevel', 'Price level', sel('priceLevel', poi.priceLevel, [['', 'Not set'], ['1', '$'], ['2', '$$'], ['3', '$$$'], ['4', '$$$$']]))}
              ${fld('stars', 'Stars', sel('stars', poi.stars, [['', 'Not set'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']]))}
            </div>
            <div class="sb-form-row sb-form-row--2">
              ${fld('wifi', 'Wi-Fi', sel('wifi', poi.wifi, [['', 'Not set'], ['yes', 'Yes'], ['no', 'No'], ['unknown', 'Unknown']]))}
              ${fld('wheelchair', 'Wheelchair', sel('wheelchair', poi.wheelchair, [['', 'Not set'], ['yes', 'Yes'], ['limited', 'Limited'], ['no', 'No'], ['unknown', 'Unknown']]))}
            </div>
            ${fld('imageUrl', 'Photo URL', inp('imageUrl', poi.imageUrl, html`type="url" maxlength="500" dir="ltr"`))}
            ${fld('imageCredit', 'Photo credit', inp('imageCredit', poi.imageCredit, html`maxlength="255"`))}
            <div class="sb-form-row sb-form-row--2">${fld('lat', 'Latitude', inp('lat', poi.lat, html`type="number" step="0.000001" min="32.85" max="33.85" dir="ltr"`))}${fld('lon', 'Longitude', inp('lon', poi.lon, html`type="number" step="0.000001" min="43.85" max="44.95" dir="ltr"`))}</div>
          </div>
        </form>
        <div class="sb-drawer__footer">
          <button type="submit" form="mg-edit" class="sb-btn sb-btn--primary">${icon('device-floppy', { size: 18 })}Save changes</button>
          <button type="button" class="sb-btn sb-btn--ghost sb-btn--neutral" data-action="cancel-edit">Cancel</button>
        </div>`,
    );
    qs<HTMLFormElement>('#mg-edit', els.drawer).addEventListener('submit', (e) => {
      e.preventDefault();
      void saveEdit(poi, e.currentTarget as HTMLFormElement);
    });
  }

  async function saveEdit(poi: Poi, form: HTMLFormElement): Promise<void> {
    const v = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
    const num = (n: string) => (v(n) === '' ? null : Number(v(n)));
    const cat = v('category');
    const patch: PoiPatchInput = {
      name: v('name'),
      nameAr: v('nameAr'),
      category: isCategoryId(cat) ? cat : poi.category,
      subcategory: v('subcategory'),
      description: v('description'),
      district: v('district'),
      address: v('address'),
      phone: v('phone'),
      email: v('email'),
      website: v('website'),
      openingHours: v('openingHours'),
      priceLevel: num('priceLevel') as PriceLevel | null,
      stars: num('stars'),
      wifi: (v('wifi') || null) as TriState | null,
      wheelchair: (v('wheelchair') || null) as Wheelchair | null,
      imageUrl: v('imageUrl'),
      imageCredit: v('imageCredit'),
    };
    const lat = Number(v('lat'));
    const lon = Number(v('lon'));
    if (Number.isFinite(lat) && Number.isFinite(lon) && (Math.abs(lat - poi.lat) > 1e-7 || Math.abs(lon - poi.lon) > 1e-7)) {
      patch.lat = lat;
      patch.lon = lon;
    }
    const btn = form.ownerDocument.querySelector<HTMLButtonElement>('[form="mg-edit"]');
    btn?.setAttribute('aria-busy', 'true');
    try {
      const updated = await mgr.updatePoi(poi.id, patch as PoiPatch);
      replacePoi(updated);
      st.editing = false;
      renderAll();
      toast('Changes saved', { tone: 'success' });
    } catch (e) {
      btn?.removeAttribute('aria-busy');
      toast(e instanceof DataServiceError ? e.message : 'Could not save the changes.', { tone: 'error' });
    }
  }

  function replacePoi(updated: Poi): void {
    const i = st.pois.findIndex((p) => p.id === updated.id);
    if (i >= 0) st.pois[i] = updated;
    else st.pois.unshift(updated);
  }

  // ---------------------------------------------------------------- Actions
  async function setStatus(poi: Poi, status: PoiStatus, note?: string): Promise<void> {
    const labels: Record<PoiStatus, string> = { approved: 'published', rejected: 'rejected', pending: 'moved back to pending' };
    try {
      const updated = await mgr.setStatus(poi.id, status, note);
      replacePoi(updated);
      renderAll();
      toast(`“${updated.name}” ${labels[status]}${status === 'approved' ? ' and is now visible in the public app' : ''}.`, {
        tone: status === 'rejected' ? 'warning' : 'success',
        action: status === 'approved' ? { label: 'View', onClick: () => window.open(poiDeepLink(updated.id), '_blank', 'noopener') } : undefined,
      });
      if (status !== 'pending' && st.tab === 'pending') selectNext();
    } catch (e) {
      toast(e instanceof DataServiceError ? e.message : 'The change could not be saved.', { tone: 'error' });
    }
  }

  async function approve(poi: Poi): Promise<void> {
    await setStatus(poi, 'approved');
  }
  async function reject(poi: Poi): Promise<void> {
    const { confirmed, value } = await confirmDialog({
      title: `Reject “${poi.name}”?`,
      message: 'The place stays private and is marked as rejected. You can change your mind later.',
      tone: 'danger',
      confirmLabel: 'Reject',
      input: { label: 'Reason (internal note)', placeholder: 'e.g. duplicate of an existing place, not in Baghdad, not a tourist place…', multiline: true },
    });
    if (confirmed) await setStatus(poi, 'rejected', value);
  }
  async function unpublish(poi: Poi): Promise<void> {
    const { confirmed } = await confirmDialog({ title: `Unpublish “${poi.name}”?`, message: 'It disappears from the public app and goes back to the pending list.', confirmLabel: 'Unpublish' });
    if (confirmed) await setStatus(poi, 'pending');
  }
  async function remove(poi: Poi): Promise<void> {
    const { confirmed } = await confirmDialog({ title: `Delete “${poi.name}”?`, message: html`This permanently removes the place${poi.source === 'osm' ? ' from the app (the OpenStreetMap data itself is not changed)' : ''}. This cannot be undone.`, tone: 'danger', confirmLabel: 'Delete' });
    if (!confirmed) return;
    try {
      await mgr.deletePoi(poi.id);
      st.pois = st.pois.filter((p) => p.id !== poi.id);
      select(null);
      renderAll();
      toast('Place deleted', { tone: 'info' });
    } catch (e) {
      toast(e instanceof DataServiceError ? e.message : 'Could not delete the place.', { tone: 'error' });
    }
  }

  function select(id: string | null, opts: { fromMap?: boolean } = {}): void {
    st.selectedId = id;
    st.editing = false;
    for (const row of els.list.querySelectorAll<HTMLElement>('.sb-list-row')) row.setAttribute('aria-current', row.dataset.id === id ? 'true' : 'false');
    renderDrawer();
    if (!opts.fromMap) layer?.select(id, { fly: Boolean(id), zoom: Math.max(map.getZoom(), 15) });
    if (id) els.list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function selectNext(delta = 1): void {
    const items = listed();
    if (!items.length) {
      select(null);
      return;
    }
    const i = items.findIndex((p) => p.id === st.selectedId);
    const next = items[Math.max(0, Math.min(items.length - 1, i < 0 ? 0 : i + delta))]!;
    select(next.id);
  }

  // ---------------------------------------------------------------- Events
  els.stats.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (b) setTab(b.dataset.tab as Tab);
  });
  els.tabs.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]');
    if (b) setTab(b.dataset.tab as Tab);
  });
  function setTab(tab: Tab): void {
    st.tab = tab;
    renderAll();
  }
  els.search.addEventListener(
    'input',
    debounce(() => {
      st.query = els.search.value.trim();
      renderAll();
    }, 150),
  );
  els.cat.addEventListener('change', () => {
    st.category = isCategoryId(els.cat.value) ? els.cat.value : '';
    renderAll();
  });
  els.src.addEventListener('change', () => {
    st.source = (els.src.value as PoiSource) || '';
    renderAll();
  });
  els.refresh.addEventListener('click', () => void load(true));
  for (const r of main.querySelectorAll<HTMLInputElement>('input[name="mg-view"]')) {
    r.addEventListener('change', () => {
      st.view = r.value as 'list' | 'map';
      els.console.dataset.view = st.view;
      window.setTimeout(() => map.resize(), 50);
    });
  }
  els.list.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.sb-list-row');
    if (row?.dataset.id) select(row.dataset.id === st.selectedId ? null : row.dataset.id);
  });
  els.drawer.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    const poi = selected();
    if (!b || !poi) return;
    switch (b.dataset.action) {
      case 'close':
        select(null);
        break;
      case 'approve':
        void approve(poi);
        break;
      case 'reject':
        void reject(poi);
        break;
      case 'unpublish':
        void unpublish(poi);
        break;
      case 'delete':
        void remove(poi);
        break;
      case 'edit':
        st.editing = true;
        renderDrawer();
        break;
      case 'cancel-edit':
        st.editing = false;
        renderDrawer();
        break;
    }
  });
  els.scrim.addEventListener('click', () => select(null));
  window.addEventListener('resize', debounce(() => setDrawer(Boolean(selected())), 150));
  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const poi = selected();
    switch (e.key) {
      case 'j':
      case 'J':
        selectNext(1);
        break;
      case 'k':
      case 'K':
        selectNext(-1);
        break;
      case 'a':
      case 'A':
        if (poi && poi.status !== 'approved') void approve(poi);
        break;
      case 'r':
      case 'R':
        if (poi && poi.status !== 'rejected') void reject(poi);
        break;
      case 'e':
      case 'E':
        if (poi) {
          st.editing = true;
          renderDrawer();
        }
        break;
      case 'Escape':
        if (st.editing) {
          st.editing = false;
          renderDrawer();
        } else if (poi) select(null);
        break;
      default:
        return;
    }
    e.preventDefault();
  });

  // ---------------------------------------------------------------- Data
  async function load(manual = false): Promise<void> {
    st.loading = true;
    els.refresh.setAttribute('aria-busy', 'true');
    try {
      st.pois = await mgr.listAllPois();
      st.loading = false;
      renderAll();
      if (manual) toast('Up to date', { tone: 'info', timeout: 2000 });
    } catch (e) {
      st.loading = false;
      renderAll();
      const msg = e instanceof DataServiceError ? e.message : 'The places could not be loaded.';
      if (e instanceof DataServiceError && e.code === 'auth') {
        await auth.signOut();
        renderSignIn(msg);
        return;
      }
      toast(msg, { tone: 'error', timeout: 0, action: { label: 'Retry', onClick: () => void load() } });
    } finally {
      els.refresh.removeAttribute('aria-busy');
    }
  }
  await load();
  mgr.subscribe(() => void load());
  if (!selected()) layer.fitTo(st.pois, { animate: false });
}

// ================================================================ Boot
void (async () => {
  try {
    const session = await auth.restore();
    if (session) await startConsole(session);
    else renderSignIn();
  } catch (e) {
    renderSignIn(e instanceof ManagerAuthError ? e.message : 'Sign-in failed. Please try again.');
  }
})();
