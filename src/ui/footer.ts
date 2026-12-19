/** Site footer: about, explore links per category, participate, data credits. */
import { BRAND, ROUTES } from '../lib/brand';
import { CATEGORIES } from '../lib/categories';
import { html, render } from '../lib/dom';
import { icon } from '../lib/icons';
import { logoLockup } from './logo';

export function mountSiteFooter(target: HTMLElement): void {
  const year = new Date().getFullYear();
  const ext = (href: string, label: string) => html`<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  render(
    target,
    html`
      <footer class="sb-footer sb-on-dark">
        <div class="sb-container sb-container--wide">
          <div class="sb-footer__grid">
            <div class="sb-footer__about">
              ${logoLockup({ variant: 'inverse', size: 36 })}
              <p>${BRAND.description}</p>
              <p class="sb-text-sm">${icon('mail', { size: 14 })} <a href="mailto:${BRAND.contactEmail}">${BRAND.contactEmail}</a></p>
            </div>
            <div>
              <h2 class="sb-footer__title">Explore</h2>
              <ul class="sb-footer__list">
                ${CATEGORIES.filter((c) => c.id !== 'other').map(
                  (c) => html`<li><a href="${ROUTES.map}?cat=${c.id}">${icon(c.icon, { size: 15 })}${c.plural}</a></li>`,
                )}
              </ul>
            </div>
            <div>
              <h2 class="sb-footer__title">Participate</h2>
              <ul class="sb-footer__list">
                <li><a href="${ROUTES.submit}">${icon('map-pin-plus', { size: 15 })}Add your place</a></li>
                <li><a href="${ROUTES.hub}#how-it-works">${icon('route', { size: 15 })}How it works</a></li>
                <li><a href="${ROUTES.hub}#faq">${icon('help-circle', { size: 15 })}FAQ</a></li>
                <li><a href="${ROUTES.manager}">${icon('shield-lock', { size: 15 })}Manager console</a></li>
              </ul>
            </div>
            <div>
              <h2 class="sb-footer__title">Data &amp; credits</h2>
              <p class="sb-footer__credits">
                Places: ${ext('https://www.openstreetmap.org/copyright', '© OpenStreetMap contributors')}, ODbL 1.0.
                Basemaps: ${ext('https://openfreemap.org', 'OpenFreeMap')} · ${ext('https://www.openmaptiles.org/', '© OpenMapTiles')};
                satellite imagery © ${ext('https://www.esri.com/', 'Esri')}, Vantor (Maxar), Earthstar Geographics and the GIS User Community.
                Descriptions adapted from ${ext('https://en.wikipedia.org/', 'Wikipedia')} (CC BY-SA 4.0); photos from
                ${ext('https://commons.wikimedia.org/', 'Wikimedia Commons')} (credits on each photo).
                Icons: ${ext('https://tabler.io/icons', 'Tabler Icons')} (MIT). Maps rendered with ${ext('https://maplibre.org/', 'MapLibre GL JS')}.
                Data backend: ArcGIS Online.
              </p>
            </div>
          </div>
          <div class="sb-footer__bottom">
            <span>© ${year} ${BRAND.name} · ${BRAND.projectCredit}</span>
            <span lang="ar" dir="rtl">${BRAND.nameAr} — ${'دليلك إلى مدينة السلام'}</span>
          </div>
        </div>
      </footer>`,
  );
}
