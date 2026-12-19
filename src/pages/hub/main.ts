/**
 * Home page: hero, why Baghdad, scrollytelling city tour, the platform, categories, how it
 * works, benefits, embedded submission form, FAQ.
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
        <p class="sb-lead hb-hero__lead">Where do you sleep, eat and wander in Baghdad? Hotels, hostels, tea houses, masgouf grills, Abbasid monuments and riverside parks share one map, curated by the people who know the city best.</p>
        <div class="sb-cluster sb-cluster--lg">
          <a class="sb-btn sb-btn--primary sb-btn--lg" href="${ROUTES.map}">${icon('map-2', { size: 20 })}Explore the map</a>
          <a class="sb-btn sb-btn--secondary sb-btn--lg" href="#join">${icon('map-pin-plus', { size: 20 })}Add your place</a>
        </div>
        <dl class="hb-hero__stats" id="hero-stats" aria-label="Live numbers">
          <div class="hb-stat"><dt>Places on the map</dt><dd data-stat="total">0</dd></div>
          <div class="hb-stat"><dt>Hotels &amp; stays</dt><dd data-stat="stay">0</dd></div>
          <div class="hb-stat"><dt>Cafés &amp; restaurants</dt><dd data-stat="eat">0</dd></div>
          <div class="hb-stat"><dt>Heritage &amp; culture</dt><dd data-stat="culture">0</dd></div>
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
              <p>Today the capital of Iraq is home to more than seven million people. Between the Mustansiriya madrasa, the gilded domes of Kadhimiya, the booksellers of Al-Mutanabbi Street and the fish grilled over open fires on Abu Nuwas Street, visitors find a city rediscovering its role as a destination. Its people are eager to show it off.</p>
            </div>
            <a class="sb-btn sb-btn--secondary" href="#story">${icon('book-2', { size: 18 })}Take the city tour</a>
          </div>
          <div class="sb-split__media hb-why__media" id="why-media"></div>
        </div>
      </div>
    </section>

    <!-- ================================================================ City tour -->
    <section class="hb-story" id="story" aria-labelledby="story-title">
      <div class="hb-story__intro sb-container">
        <p class="sb-eyebrow">City tour</p>
        <h2 class="sb-section__title" id="story-title">A tour from the <em>Round City</em> to today</h2>
        <p class="sb-lead">Scroll to travel between twelve landmarks, from the Abbasid capital to the Baghdad of today.</p>
      </div>
      <div class="hb-story__layout">
        <div class="hb-story__sticky"><div class="hb-story__map" id="story-map"></div><div class="hb-story__progress" id="story-progress"></div></div>
        <ol class="hb-story__chapters" id="story-chapters" role="list"><li class="sb-loading"><span class="sb-spinner"></span>Loading the tour…</li></ol>
      </div>
    </section>

    <!-- ================================================================ The platform -->
    <section class="sb-section sb-section--sand" id="platform" aria-labelledby="platform-title">
      <div class="sb-container">
        <div class="sb-section__header sb-section__header--center">
          <p class="sb-eyebrow">${BRAND.name}</p>
          <h2 class="sb-section__title" id="platform-title">Baghdad, <em>in one place</em></h2>
          <p class="sb-lead">Find where to stay, eat and explore, and help others discover the city.</p>
        </div>
        <div class="sb-grid sb-grid--3">
          ${feature('map-2', 'Explore the map', html`Every place worth visiting, with its own symbol, search, filters and details at a glance. Works on any phone. <a href="${ROUTES.map}">Open the map</a>.`)}
          ${feature('map-pin-plus', 'Add your place', html`Owners and locals can propose a place in a few minutes, with its exact location, details and a photo. <a href="${ROUTES.submit}">Add a place</a>.`, 'accent')}
          ${feature('shield-check', 'Reviewed by people', 'Our team checks every proposal before it goes live and keeps listings accurate, so travellers can rely on what they find.', 'terracotta')}
        </div>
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
          <li class="hb-step"><span class="hb-step__num">2</span><h3>Review</h3><p>Your proposal stays private while our team checks it. We may tidy up the details and contact you if something is unclear.</p></li>
          <li class="hb-step"><span class="hb-step__num">3</span><h3>Publish</h3><p>Once approved, your place appears on the map with its symbol, details and photo, ready to share with a link.</p></li>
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
          ${feature('compass', 'Trustworthy for visitors', 'Every place is reviewed before it goes live and selected for what matters to visitors. No spam, no closed venues.')}
          ${feature('building-store', 'Free visibility for businesses', 'Travellers planning their trip find your photo, hours, phone and website. The listing costs nothing.', 'accent')}
          ${feature('language', 'Arabic and English', 'Every name appears in both scripts, and the map renders Arabic labels natively. Locals and visitors read it equally well.', 'terracotta')}
          ${feature('world', 'No app to install', 'The map runs in any browser, on phones as well as laptops. Open the link and start exploring.')}
          ${feature('device-floppy', 'Keeps improving', 'Our team keeps details up to date, and anyone can propose new places at any time. The map grows with the city.', 'accent')}
          ${feature('share', 'Share any place', 'Every place has its own link and directions button, ready to send to a friend or a guest.', 'terracotta')}
        </div>
      </div>
    </section>

    <!-- ================================================================ Join -->
    <section class="sb-section sb-section--sand" id="join" aria-labelledby="join-title">
      <div class="sb-container">
        <div class="sb-section__header sb-section__header--center">
          <p class="sb-eyebrow">Join in</p>
          <h2 class="sb-section__title" id="join-title">Add <em>your</em> place</h2>
          <p class="sb-lead">Know a place every visitor should see? Propose it right here. Our team reviews it before it is published.</p>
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
          ${faq('Where does the data come from?', html`Our listings build on open map data from <a href="https://www.openstreetmap.org/" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>, selected for what matters to visitors, and on places proposed by our community. Full credits are in the footer of every page.`)}
          ${faq('Is my submission public immediately?', 'No. Our team reviews every new proposal first. Your place appears on the public map once it is approved.')}
          ${faq('Who sees my contact details?', 'Only our review team. Your name, e-mail and phone are never shown on the public map.')}
          ${faq('Something on the map is wrong. What can I do?', html`Submit the place again with the corrected details and mention the problem in the description. Our team will fix it. For places from OpenStreetMap you can also edit the source data at <a href="https://www.openstreetmap.org/" target="_blank" rel="noopener noreferrer">openstreetmap.org</a>.`)}
          ${faq('Is the app free?', 'Yes. The map and the website are free to use, and listing a place is free as well.')}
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
