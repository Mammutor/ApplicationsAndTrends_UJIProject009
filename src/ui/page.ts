/**
 * Page shell: `const { main } = initPage({ active: 'map', header: 'app', footer: false });`
 * Applies theme vars, adds a skip link, mounts header/footer around #app and sets the body layout class.
 */
import '../styles/index.css';
import type { RouteId } from '../lib/brand';
import { html, qs, toElement } from '../lib/dom';
import { mountSiteFooter } from './footer';
import { mountSiteHeader, type HeaderVariant, type SiteHeaderHandle, type SiteHeaderOptions } from './header';
import { installPressFeedback } from './press';
import { applyThemeVars } from './theme';

export interface InitPageOptions {
  active: RouteId;
  /** Header variant, or false for none. Default 'marketing'. */
  header?: HeaderVariant | false;
  headerOptions?: Partial<Omit<SiteHeaderOptions, 'active' | 'variant'>>;
  /** Default true. */
  footer?: boolean;
  /** Body layout: 'page' (scrolling), 'app' (full-screen map), 'console' (manager). Default from header variant. */
  layout?: 'page' | 'app' | 'console';
}

export interface PageHandle {
  main: HTMLElement;
  header: SiteHeaderHandle | null;
}

export function initPage(opts: InitPageOptions): PageHandle {
  applyThemeVars();
  installPressFeedback();
  const main = qs<HTMLElement>('#app');
  main.setAttribute('tabindex', '-1');
  main.setAttribute('role', 'main');
  const headerVariant = opts.header === undefined ? 'marketing' : opts.header;
  const layout = opts.layout ?? (headerVariant === 'app' ? 'app' : headerVariant === 'console' ? 'console' : 'page');
  document.body.classList.add('sb-page');
  if (layout !== 'page') document.body.classList.add(`sb-page--${layout}`);

  if (!document.querySelector('.sb-skip-link')) {
    document.body.prepend(toElement(html`<a class="sb-skip-link" href="#app">Skip to content</a>`));
  }

  let header: SiteHeaderHandle | null = null;
  if (headerVariant) {
    let slot = document.getElementById('site-header');
    if (!slot) {
      slot = document.createElement('div');
      slot.id = 'site-header';
      slot.style.display = 'contents';
      main.before(slot);
    }
    header = mountSiteHeader(slot, { active: opts.active, variant: headerVariant, ...opts.headerOptions });
  }
  if (opts.footer ?? true) {
    let slot = document.getElementById('site-footer');
    if (!slot) {
      slot = document.createElement('div');
      slot.id = 'site-footer';
      slot.style.display = 'contents';
      main.after(slot);
    }
    mountSiteFooter(slot);
  }
  return { main, header };
}
