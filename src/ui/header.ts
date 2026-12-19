/**
 * Site header with responsive navigation and an accessible mobile menu.
 *
 *   mountSiteHeader(target, { active: 'map', variant: 'app' });
 *
 * Variants: 'marketing' (hub, tall), 'app' (compact, for the full-screen map), 'console' (manager).
 */
import { BRAND, ROUTES, type RouteId } from '../lib/brand';
import { getConfig } from '../lib/config';
import { html, qs, render } from '../lib/dom';
import { icon, type IconName } from '../lib/icons';
import { logoLockup } from './logo';

export type HeaderVariant = 'marketing' | 'app' | 'console';

export interface SiteHeaderOptions {
  active: RouteId;
  variant?: HeaderVariant;
  /** Extra content (e.g. a page title) placed next to the logo. */
  title?: string;
  /** Slot for page actions on the right (rendered before the menu button). */
  actions?: ReturnType<typeof html>;
}

interface NavItem {
  id: RouteId;
  label: string;
  icon: IconName;
  subtle?: boolean;
}

const NAV: NavItem[] = [
  { id: 'map', label: 'Explore the map', icon: 'map-2' },
  { id: 'submit', label: 'Add your place', icon: 'map-pin-plus' },
  { id: 'hub', label: 'About', icon: 'info-circle' },
  { id: 'manager', label: 'Manager', icon: 'shield-lock', subtle: true },
];

export interface SiteHeaderHandle {
  element: HTMLElement;
  /** Replace the actions slot. */
  setActions(content: ReturnType<typeof html>): void;
  destroy(): void;
}

export function mountSiteHeader(target: HTMLElement, opts: SiteHeaderOptions): SiteHeaderHandle {
  const variant = opts.variant ?? 'marketing';
  const demo = getConfig().dataMode === 'demo';
  const menuId = 'sb-mobile-menu';

  render(
    target,
    html`
      <header class="sb-header sb-header--${variant}">
        <div class="sb-container sb-container--wide sb-header__inner">
          ${logoLockup({ arabic: variant === 'marketing' })}
          ${opts.title ? html`<span class="sb-header__title">${opts.title}</span>` : ''}
          ${demo ? html`<span class="sb-badge sb-badge--demo sb-hide-mobile" title="Running with bundled OpenStreetMap data; changes are stored in this browser only.">${icon('database', { size: 14 })}Demo data</span>` : ''}
          <span class="sb-header__spacer"></span>
          <nav aria-label="Main">
            <ul class="sb-nav">
              ${NAV.map(
                (n) => html`<li>
                  <a class="sb-nav__link ${n.subtle ? 'sb-nav__link--subtle' : ''}" href="${ROUTES[n.id]}" ${n.id === opts.active ? 'aria-current="page"' : ''}>
                    ${icon(n.icon, { size: 18 })}<span>${n.label}</span>
                  </a>
                </li>`,
              )}
            </ul>
          </nav>
          <div class="sb-header__actions" data-slot="actions">${opts.actions ?? ''}</div>
          ${variant === 'marketing' && opts.active !== 'submit'
            ? html`<a class="sb-btn sb-btn--primary sb-btn--sm sb-header__cta--desktop-only" href="${ROUTES.submit}">${icon('map-pin-plus', { size: 16 })}<span>Add your place</span></a>`
            : ''}
          <button type="button" class="sb-btn sb-btn--icon sb-btn--ghost sb-btn--neutral sb-header__menu-btn" aria-label="Open menu" aria-haspopup="true" aria-expanded="false" aria-controls="${menuId}">
            ${icon('menu-2', { size: 22 })}
          </button>
        </div>
      </header>
      <div class="sb-scrim" data-menu-scrim hidden></div>
      <div class="sb-mobile-menu" id="${menuId}" role="dialog" aria-modal="true" aria-label="Menu" hidden>
        <div class="sb-mobile-menu__head">
          ${logoLockup({ arabic: true })}
          <button type="button" class="sb-btn sb-btn--icon sb-btn--ghost sb-btn--neutral" data-menu-close aria-label="Close menu">${icon('x', { size: 22 })}</button>
        </div>
        <ul class="sb-mobile-menu__list">
          ${NAV.map(
            (n) => html`<li>
              <a class="sb-mobile-menu__link" href="${ROUTES[n.id]}" ${n.id === opts.active ? 'aria-current="page"' : ''}>${icon(n.icon, { size: 20 })}<span>${n.label}</span></a>
            </li>`,
          )}
        </ul>
        <p class="sb-mobile-menu__foot">${BRAND.tagline}${demo ? html` · <span class="sb-badge sb-badge--demo">${icon('database', { size: 12 })}Demo data</span>` : ''}</p>
      </div>`,
  );

  const header = qs<HTMLElement>('.sb-header', target);
  const btn = qs<HTMLButtonElement>('.sb-header__menu-btn', target);
  const menu = qs<HTMLElement>('.sb-mobile-menu', target);
  const scrim = qs<HTMLElement>('[data-menu-scrim]', target);
  const closeBtn = qs<HTMLButtonElement>('[data-menu-close]', target);
  let open = false;

  const focusables = () => Array.from(menu.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'));

  const setOpen = (next: boolean) => {
    if (next === open) return;
    open = next;
    btn.setAttribute('aria-expanded', String(next));
    if (next) {
      menu.hidden = false;
      scrim.hidden = false;
      requestAnimationFrame(() => {
        menu.classList.add('is-open');
        scrim.classList.add('is-open');
        focusables()[0]?.focus();
      });
      document.body.style.overflow = 'hidden';
    } else {
      menu.classList.remove('is-open');
      scrim.classList.remove('is-open');
      document.body.style.overflow = '';
      window.setTimeout(() => {
        if (!open) {
          menu.hidden = true;
          scrim.hidden = true;
        }
      }, 340);
      btn.focus();
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'Tab') {
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  const onResize = () => {
    if (open && window.innerWidth >= 960) setOpen(false);
  };

  btn.addEventListener('click', () => setOpen(!open));
  closeBtn.addEventListener('click', () => setOpen(false));
  scrim.addEventListener('click', () => setOpen(false));
  menu.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);

  return {
    element: header,
    setActions(content) {
      render(qs('[data-slot="actions"]', header), content);
    },
    destroy() {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      document.body.style.overflow = '';
      target.replaceChildren();
    },
  };
}
