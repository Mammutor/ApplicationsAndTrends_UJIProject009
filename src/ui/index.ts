/** Shared UI — see docs/DESIGN_SYSTEM.md. */
export { applyThemeVars, catVar, statusVar } from './theme';
export { logoLockup, logoMark, logoMarkSvg, type LogoLockupOptions, type LogoMarkOptions } from './logo';
export { mountSiteHeader, type HeaderVariant, type SiteHeaderHandle, type SiteHeaderOptions } from './header';
export { mountSiteFooter } from './footer';
export { toast, type ToastOptions, type ToastTone } from './toast';
export { confirmDialog, type ConfirmDialogOptions, type ConfirmDialogResult } from './dialog';
export { categoryChip, categoryIcon, newBadge, priceHtml, privateBadge, sourceBadge, starsHtml, statusBadge, visibilityBadge, type CategoryChipOptions } from './badges';
export { initPage, type InitPageOptions, type PageHandle } from './page';
export { installPressFeedback } from './press';
