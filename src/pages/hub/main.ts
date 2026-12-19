/**
 * Hub / story map — the promotional website: hero, why Baghdad, scrollytelling story map,
 * our solution, categories, how it works, benefits, embedded submission form, FAQ.
 */
import './hub-page.css';
import { getPublicDataService } from '../../data';
import { mountSubmitForm } from '../../features/submit-form';
import { BRAND, ROUTES } from '../../lib/brand';
import { CATEGORIES, getCategory } from '../../lib/categories';
import { html, qs, qsa, render, safeUrl, type RawHtml } from '../../lib/dom';
import { icon, type IconName } from '../../lib/icons';
import type { CategoryId, Poi } from '../../lib/types';
import { BAGHDAD_CENTER } from '../../lib/types';
import { addPoiLayer, createMap, markerHtml, motionDuration, prefersReducedMotion } from '../../map';
import { categoryIcon, initPage } from '../../ui';

interface Chapter {
  id: string;
  name: string;
  name_ar?: string;
  category: CategoryId;
  lon: number;
  lat: number;
  poi_id?: string;
  summary: string;
  facts?: { built?: number };
  image_url?: string;
  image_credit?: string;
  wikipedia_url?: string;
  zoom?: number;
  bearing?: number;
  pitch?: number;
}

const data = getPublicDataService();
const { main } = initPage({ active: 'hub', header: 'marketing', footer: true });

const feature = (iconName: IconName, title: string, text: string | RawHtml, tone: '' | 'accent' | 'terracotta' = '') => html`
  <div class="sb-feature">
    <span class="sb-feature__icon ${tone ? `sb-feature__icon--${tone}` : ''}">${icon(iconName, { size: 24 })}</span>
    <h3 class="sb-feature__title">${title}</h3>
    <p class="sb-feature__text">${text}</p>
  </div>`;

const faq = (q: string, a: string | RawHtml) => html`
  <details class="sb-accordion"><summary class="sb-accordion__summary">${q}${icon('chevron-down', { class: 'sb-accordion__chevron' })}</summary><div class="sb-accordion__content"><p>${a}</p></div></details>`;

render(
  main,
  html`
    <!-- ================================================================ Hero -->
    <section class="hb-hero" aria-labelledby="hero-title">
      <div class="hb-hero__map" id="hero-map" aria-hidden="true"></div>
      <div class="hb-hero__veil"></div>
      <div class="sb-container hb-hero__inner">
        <p class="sb-eyebrow">${BRAND.nameAr} · Community-curated guide</p>
        <h1 class="sb-display-1" id="hero-title">Discover the <em>City of Peace</em></h1>
        <p class="sb-lead hb-hero__lead">Hotels, hostels, tea houses, masgouf restaurants, Abbasid monuments and riverside parks — Baghdad's places worth visiting, on one beautiful map. Built with OpenStreetMap, curated by the people who know the city.</p>
        <div class="sb-cluster sb-cluster--lg">
          <a class="sb-btn sb-btn--primary sb-btn--lg" href="${ROUTES.map}">${icon('map-2', { size: 20 })}Explore the map</a>
          <a class="sb-btn sb-btn--secondary sb-btn--lg" href="#join">${icon('map-pin-plus', { size: 20 })}Add your place</a>
        </div>
        <dl class="hb-hero__stats" id="hero-stats" aria-label="Live numbers">
          <div><dt>Places on the map</dt><dd data-stat="total">—</dd></div>
          <div><dt>Hotels &amp; stays</dt><dd data-stat="stay">—</dd></div>
          <div><dt>Cafés &amp; restaurants</dt><dd data-stat="eat">—</dd></div>
          <div><dt>Heritage &amp; culture</dt><dd data-stat="culture">—</dd></div>
        </dl>
      </div>
    </section>

    <!-- ================================================================ Why Baghdad -->
    <section class="sb-section sb-section--pattern" id="why" aria-labelledby="why-title">
      <div class="sb-container">
        <div class="sb-split">
          <div class="sb-split__text">
            <p class="sb-eyebrow">Why Baghdad</p>
            <h2 class="sb-section__title" id="why-title">Thirteen centuries on the <em>Tigris</em></h2>
            <div class="sb-prose">
              <p>Baghdad was founded in 762 CE by the Abbasid caliph al-Mansur as <strong>Madinat al-Salam</strong>, the City of Peace. Its famous Round City grew within a few decades into one of the largest cities in the world and the heart of the Islamic Golden Age: scholars at the House of Wisdom translated Greek, Persian and Indian science, and the <em>One Thousand and One Nights</em> immortalised its bazaars and palaces.</p>
              <p>Today the capital of Iraq is home to more than seven million people. Between the Mustansiriya madrasa, the gilded domes of Kadhimiya, the booksellers of Al-Mutanabbi Street and the fish grilled over open fires on Abu Nuwas Street, visitors find a city that is rediscovering its role as a destination — and a community eager to show it to them.</p>
            </div>
            <a class="sb-btn sb-btn--secondary" href="#story">${icon('book-2', { size: 18 })}Take the story tour</a>
          </div>
          <div class="sb-split__media hb-why__media" id="why-media"></div>
        </div>
      </div>
    </section>

    <!-- ================================================================ Story map -->
    <section class="hb-story" id="story" aria-labelledby="story-title">
      <div class="hb-story__intro sb-container">
        <p class="sb-eyebrow">Story map</p>
        <h2 class="sb-section__title" id="story-title">A tour from the <em>Round City</em> to today</h2>
        <p class="sb-lead">Scroll to fly between twelve landmarks. Every stop is a real place from OpenStreetMap, with texts adapted from Wikipedia.</p>
      </div>
      <div class="hb-story__layout">
        <div class="hb-story__sticky"><div class="hb-story__map" id="story-map"></div><div class="hb-story__progress" id="story-progress"></div></div>
        <ol class="hb-story__chapters" id="story-chapters" role="list"><li class="sb-loading"><span class="sb-spinner"></span>Loading the tour…</li></ol>
      </div>
    </section>

    <!-- ================================================================ Our solution -->
    <section class="sb-section sb-section--sand" id="solution" aria-labelledby="solution-title">
      <div class="sb-container">
        <div class="sb-section__header sb-section__header--center">
          <p class="sb-eyebrow">Our solution</p>
          <h2 class="sb-section__title" id="solution-title">One platform, <em>four</em> parts</h2>
          <p class="sb-lead">Open data goes in, curated places come out — with a human in the loop.</p>
        </div>
        <div class="sb-grid sb-grid--4">
          ${feature('map-2', 'Touristic app', html`A public, mobile-friendly map of every approved place with distinct symbols per category, search, filters and rich popups. <a href="${ROUTES.map}">Open it</a>.`)}
          ${feature('forms', 'Submission form', html`A Survey123-style wizard where owners and visitors propose new places with an exact location, details and a photo. <a href="${ROUTES.submit}">Try it</a>.`, 'accent')}
          ${feature('shield-check', 'Manager console', 'A restricted console shows every proposal privately, with the submitter’s contact details, and lets the manager publish, reject or fix it — always showing what is public and what is not.', 'terracotta')}
          ${feature('world', 'This hub', 'The public face of the project: the story of the city, how the solution works, and the invitation to be part of it.')}
        </div>
        <figure class="hb-flow" aria-labelledby="flow-caption">
          <ol class="hb-flow__steps" role="list">
            <li class="hb-flow__step"><span class="hb-flow__icon">${icon('map', { size: 22 })}</span><strong>OpenStreetMap</strong><span>2,500+ places fetched with an Overpass query</span></li>
            <li class="hb-flow__step"><span class="hb-flow__icon">${icon('forms', { size: 22 })}</span><strong>Community form</strong><span>new proposals, stored as <em>pending</em></span></li>
            <li class="hb-flow__step hb-flow__step--hub"><span class="hb-flow__icon">${icon('database', { size: 22 })}</span><strong>ArcGIS Online</strong><span>one hosted feature layer <code>Baghdad_POI</code></span></li>
            <li class="hb-flow__step"><span class="hb-flow__icon">${icon('shield-lock', { size: 22 })}</span><strong>Manager</strong><span>private full layer → approve or reject</span></li>
            <li class="hb-flow__step"><span class="hb-flow__icon">${icon('world', { size: 22 })}</span><strong>Public view</strong><span>only <em>approved</em> rows reach the app</span></li>
          </ol>
          <figcaption id="flow-caption" class="sb-text-sm sb-text-muted sb-text-center">Three endpoints on one table: a private full layer for managers, an add-only view for the form and a read-only view filtered to approved places for everyone.</figcaption>
        </figure>
      </div>
    </section>

    <!-- ================================================================ Categories -->
    <section class="sb-section" id="categories" aria-labelledby="cat-title">
      <div class="sb-container">
        <div class="sb-section__header">
          <p class="sb-eyebrow">What you will find</p>
          <h2 class="sb-section__title" id="cat-title">Every kind of place, its own <em>symbol</em></h2>
          <p class="sb-lead">Pick a category to open the map filtered to it.</p>
        </div>
        <div class="sb-grid hb-cats" id="hub-cats"></div>
      </div>
    </section>

    <!-- ================================================================ How it works -->
    <section class="sb-section sb-section--ink sb-section--pattern" id="how-it-works" aria-labelledby="how-title">
      <div class="sb-container">
        <div class="sb-section__header sb-section__header--center">
          <p class="sb-eyebrow">For hotels, cafés, restaurants &amp; guides</p>
          <h2 class="sb-section__title" id="how-title">Three steps to be on the <em>map</em></h2>
        </div>
        <ol class="hb-steps" role="list">
          <li class="hb-step"><span class="hb-step__num">1</span><h3>Submit</h3><p>Fill in the form: category, name, exact location on the map, opening hours, contact details and a photo. Three minutes, no account needed.</p></li>
          <li class="hb-step"><span class="hb-step__num">2</span><h3>Review</h3><p>Your proposal is stored privately. A manager checks it, may tidy up the details and contacts you if something is unclear.</p></li>
          <li class="hb-step"><span class="hb-step__num">3</span><h3>Publish</h3><p>Once approved, your place appears instantly in the public app with its symbol, details and photo — shareable with a link.</p></li>
        </ol>
      </div>
    </section>

    <!-- ================================================================ Benefits -->
    <section class="sb-section" id="benefits" aria-labelledby="benefits-title">
      <div class="sb-container">
        <div class="sb-section__header">
          <p class="sb-eyebrow">Why join</p>
          <h2 class="sb-section__title" id="benefits-title">Good for <em>travellers</em>, good for the <em>city</em></h2>
        </div>
        <div class="sb-grid sb-grid--3">
          ${feature('compass', 'Trustworthy for visitors', 'Every community place is reviewed before it goes live, and OpenStreetMap data is filtered for tourism relevance — no spam, no closed venues.')}
          ${feature('building-store', 'Free visibility for businesses', 'A listing with your photo, hours, phone and website, found by travellers planning their trip — at no cost.', 'accent')}
          ${feature('language', 'Arabic and English', 'Names are shown in both scripts, and the map renders Arabic labels natively — useful for locals and visitors alike.', 'terracotta')}
          ${feature('database', 'Open data, open standards', 'Places come from OpenStreetMap and live in ArcGIS Online, so they can be reused in other maps, apps and analyses.')}
          ${feature('device-floppy', 'Keeps improving', 'Managers can correct details, and the community can propose new places any time — the map grows with the city.', 'accent')}
          ${feature('share', 'Share any place', 'Every place has its own link and directions button, ready to send to a friend or a guest.', 'terracotta')}
        </div>
      </div>
    </section>

    <!-- ================================================================ Join -->
    <section class="sb-section sb-section--sand" id="join" aria-labelledby="join-title">
      <div class="sb-container">
        <div class="sb-section__header sb-section__header--center">
          <p class="sb-eyebrow">Be part of our solution</p>
          <h2 class="sb-section__title" id="join-title">Add <em>your</em> place</h2>
          <p class="sb-lead">Know a place every visitor should see? Propose it right here. A manager reviews it before it is published.</p>
        </div>
        <div class="sb-card sb-card--raised hb-join"><div class="sb-card__body" id="hub-form"></div></div>
      </div>
    </section>

    <!-- ================================================================ FAQ -->
    <section class="sb-section" id="faq" aria-labelledby="faq-title">
      <div class="sb-container sb-container--narrow">
        <div class="sb-section__header">
          <p class="sb-eyebrow">FAQ</p>
          <h2 class="sb-section__title" id="faq-title">Questions &amp; <em>answers</em></h2>
        </div>
        <div class="sb-accordion-group">
          ${faq('Where does the data come from?', html`Most places come from <a href="https://www.openstreetmap.org/" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, fetched with a public Overpass query and filtered to tourism-relevant categories. Community proposals are added through the form. Everything is stored in an ArcGIS Online hosted feature layer.`)}
          ${faq('Is my submission public immediately?', 'No. New proposals are stored with the status “pending” and are only visible to the manager. They appear on the public map once approved.')}
          ${faq('Who sees my contact details?', 'Only the reviewing manager. Your name, e-mail and phone are stored in private fields that are hidden from the public view of the data.')}
          ${faq('Can I use the official Survey123 app instead?', 'Yes. The data model is built for it: a Survey123 form on the same layer writes into the same review queue. If the manager has configured one, the form page links to it.')}
          ${faq('Something on the map is wrong. What can I do?', html`Submit the place again with the corrected details and mention the problem in the description — the manager can merge or fix it. For OpenStreetMap places you can also edit the source data at <a href="https://www.openstreetmap.org/" target="_blank" rel="noopener noreferrer">openstreetmap.org</a>.`)}
          ${faq('Is the app free?', 'Yes. The map, the form and the hub are free to use. Listing a place is free as well.')}
        </div>
      </div>
    </section>`,
);

// ---------------------------------------------------------------- Live stats + categories
function renderCategories(counts: Map<CategoryId, number>): void {
  render(
    qs('#hub-cats'),
    html`${CATEGORIES.filter((c) => c.id !== 'other').map(
      (c) => html`<a class="sb-card sb-card--interactive hb-cat" href="${ROUTES.map}?cat=${c.id}" style="--cat-color: ${c.color}">
        <span class="hb-cat__pin">${markerHtml(c.id, { size: 56 })}</span>
        <span class="hb-cat__body">
          <span class="sb-card__title">${c.plural}</span>
          <span class="sb-card__text">${c.description}</span>
          <span class="hb-cat__count">${(counts.get(c.id) ?? 0).toLocaleString('en')} on the map ${icon('arrow-right', { size: 14 })}</span>
        </span>
      </a>`,
    )}`,
  );
}

function setStats(pois: Poi[]): void {
  const by = (g: string) => pois.filter((p) => getCategory(p.category).group === g).length;
  const vals: Record<string, number> = { total: pois.length, stay: by('stay'), eat: by('eat'), culture: by('culture') };
  for (const el of qsa<HTMLElement>('[data-stat]')) {
    const v = vals[el.dataset.stat ?? ''] ?? 0;
    animateNumber(el, v);
  }
}

function animateNumber(el: HTMLElement, to: number): void {
  if (prefersReducedMotion()) {
    el.textContent = to.toLocaleString('en');
    return;
  }
  const start = performance.now();
  const dur = 900;
  const step = (t: number) => {
    const k = Math.min(1, (t - start) / dur);
    const eased = 1 - (1 - k) ** 3;
    el.textContent = Math.round(to * eased).toLocaleString('en');
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

void data
  .listPublicPois()
  .then((pois) => {
    setStats(pois);
    const counts = new Map<CategoryId, number>();
    for (const p of pois) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    renderCategories(counts);
  })
  .catch(() => renderCategories(new Map()));

// ---------------------------------------------------------------- Hero map (ambient)
void (async () => {
  const el = qs<HTMLElement>('#hero-map');
  try {
    const map = await createMap(el, { interactive: false, controls: false, attribution: 'compact', zoom: 12.2, pitch: 35, bearing: -12, center: [44.39, 33.33], markers: false, maxBounds: null });
    if (!prefersReducedMotion()) {
      let bearing = -12;
      const drift = () => {
        bearing += 0.00035 * 1000;
        map.easeTo({ bearing, duration: 60_000, easing: (t) => t, essential: false });
      };
      drift();
      window.setInterval(drift, 60_000);
    }
  } catch {
    el.classList.add('is-fallback');
  }
})();

// ---------------------------------------------------------------- Story map
void (async () => {
  const list = qs<HTMLElement>('#story-chapters');
  let chapters: Chapter[] = [];
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/landmarks.json`);
    chapters = ((await res.json()) as { chapters: Chapter[] }).chapters;
  } catch {
    render(list, html`<li class="sb-alert sb-alert--warning">The tour could not be loaded.</li>`);
    return;
  }
  render(
    list,
    html`${chapters.map(
      (c, i) => html`<li class="hb-chapter" data-index="${i}" id="chapter-${c.id}">
        <article class="sb-card sb-card--raised hb-chapter__card" style="--cat-color: ${getCategory(c.category).color}">
          ${c.image_url && safeUrl(c.image_url)
            ? html`<div class="sb-card__media"><img src="${safeUrl(c.image_url)}" alt="${c.name}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />${c.image_credit ? html`<span class="sb-card__credit" title="${c.image_credit}">${c.image_credit}</span>` : ''}</div>`
            : html`<div class="sb-card__media hb-chapter__art">${icon(getCategory(c.category).icon, { size: 48 })}</div>`}
          <div class="sb-card__body">
            <p class="hb-chapter__kicker"><span class="hb-chapter__num">${i + 1}</span>${categoryIcon(c.category, { size: 'xs' })}<span>${getCategory(c.category).label}</span></p>
            <h3 class="hb-chapter__title">${c.name}</h3>
            ${c.name_ar ? html`<p class="hb-chapter__title-ar" lang="ar" dir="rtl">${c.name_ar}</p>` : ''}
            <p class="sb-card__text">${c.summary}</p>
            <p class="sb-cluster hb-chapter__links">
              ${c.poi_id ? html`<a class="sb-btn sb-btn--sm sb-btn--secondary" href="${ROUTES.map}#poi=${encodeURIComponent(c.poi_id)}">${icon('map-pin', { size: 14 })}Open on the map</a>` : ''}
              ${c.wikipedia_url && safeUrl(c.wikipedia_url) ? html`<a class="sb-btn sb-btn--sm sb-btn--ghost" href="${safeUrl(c.wikipedia_url)}" target="_blank" rel="noopener noreferrer">Wikipedia ${icon('arrow-up-right', { size: 14 })}</a>` : ''}
            </p>
          </div>
        </article>
      </li>`,
    )}`,
  );
  render(qs('#story-progress'), html`${chapters.map((c, i) => html`<button type="button" class="hb-story__dot" data-index="${i}" aria-label="Go to ${c.name}"></button>`)}`);

  const map = await createMap(qs<HTMLElement>('#story-map'), {
    interactive: true,
    cooperativeGestures: true,
    controls: { navigation: { showCompass: true }, geolocate: false, basemapSwitcher: true, resetView: false, scale: false },
    zoom: 12,
    center: BAGHDAD_CENTER,
    maxBounds: null,
  });
  const layer = addPoiLayer(map, { mode: 'public', cluster: false, labels: false, popup: false });
  const asPois: Poi[] = chapters.map((c) => ({ id: `chapter-${c.id}`, name: c.name, category: c.category, lon: c.lon, lat: c.lat, source: 'manual', status: 'approved' }));
  layer.setData(asPois);

  let active = -1;
  const go = (i: number, fly = true) => {
    if (i === active || !chapters[i]) return;
    active = i;
    const c = chapters[i]!;
    layer.select(`chapter-${c.id}`, { fly: false, openPopup: false });
    const cam = { center: [c.lon, c.lat] as [number, number], zoom: c.zoom ?? 16, bearing: c.bearing ?? 0, pitch: c.pitch ?? 40 };
    if (fly) map.flyTo({ ...cam, duration: motionDuration(1800), essential: true });
    else map.jumpTo(cam);
    for (const li of qsa<HTMLElement>('.hb-chapter')) li.classList.toggle('is-active', Number(li.dataset.index) === i);
    for (const d of qsa<HTMLElement>('.hb-story__dot')) d.setAttribute('aria-current', Number(d.dataset.index) === i ? 'true' : 'false');
  };
  const io = new IntersectionObserver(
    (entries) => {
      const best = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (best) go(Number((best.target as HTMLElement).dataset.index));
    },
    { rootMargin: '-35% 0px -45% 0px', threshold: [0, 0.25, 0.5, 0.75, 1] },
  );
  for (const li of qsa<HTMLElement>('.hb-chapter')) io.observe(li);
  qs('#story-progress').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.hb-story__dot');
    if (b) document.getElementById(`chapter-${chapters[Number(b.dataset.index)]!.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  go(0, false);
})();

// ---------------------------------------------------------------- Embedded form
mountSubmitForm(qs('#hub-form'), { variant: 'embedded' });

// ---------------------------------------------------------------- "Why" media: a static detail map
void (async () => {
  const el = qs<HTMLElement>('#why-media');
  try {
    const map = await createMap(el, { interactive: false, controls: false, zoom: 14.6, center: [44.389, 33.339], bearing: 20, pitch: 45, basemap: 'satellite', markers: false, maxBounds: null, attribution: 'compact' });
    const layer = addPoiLayer(map, { mode: 'public', cluster: false, labels: true, popup: false });
    const pois = await data.listPublicPois();
    layer.setData(pois.filter((p) => ['heritage', 'museum', 'religious'].includes(p.category) && Math.abs(p.lon - 44.389) < 0.012 && Math.abs(p.lat - 33.339) < 0.009));
  } catch {
    el.classList.add('is-fallback');
  }
})();
