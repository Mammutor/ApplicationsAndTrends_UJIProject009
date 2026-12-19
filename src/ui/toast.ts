/**
 * Toast notifications: `toast('Saved', { tone: 'success' })`.
 * One polite live region per page; toasts stack, auto-dismiss (unless timeout 0) and can carry an action.
 */
import { html, toElement } from '../lib/dom';
import { icon, type IconName } from '../lib/icons';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastOptions {
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
  /** Milliseconds; 0 = sticky. Default 5000 (8000 with an action, 7000 for errors). */
  timeout?: number;
}

const ICONS: Record<ToastTone, IconName> = { success: 'circle-check', error: 'alert-circle', info: 'info-circle', warning: 'alert-triangle' };

let region: HTMLElement | null = null;

function getRegion(): HTMLElement {
  if (region?.isConnected) return region;
  region = toElement(html`<div class="sb-toast-region" role="status" aria-live="polite" aria-relevant="additions"></div>`);
  document.body.append(region);
  return region;
}

/** Show a toast. Returns a function that dismisses it. */
export function toast(message: string, opts: ToastOptions = {}): () => void {
  const tone = opts.tone ?? 'info';
  const el = toElement(html`
    <div class="sb-toast sb-toast--${tone}">
      ${icon(ICONS[tone], { size: 20 })}
      <span class="sb-toast__text">${message}</span>
      ${opts.action ? html`<button type="button" class="sb-toast__action">${opts.action.label}</button>` : ''}
      <button type="button" class="sb-toast__close" aria-label="Dismiss">${icon('x', { size: 16 })}</button>
    </div>`);
  let done = false;
  const dismiss = () => {
    if (done) return;
    done = true;
    el.classList.add('is-leaving');
    window.setTimeout(() => el.remove(), 220);
  };
  el.querySelector('.sb-toast__close')?.addEventListener('click', dismiss);
  el.querySelector('.sb-toast__action')?.addEventListener('click', () => {
    opts.action?.onClick();
    dismiss();
  });
  const r = getRegion();
  r.append(el);
  while (r.children.length > 4) r.firstElementChild?.remove();
  const timeout = opts.timeout ?? (opts.action ? 8000 : tone === 'error' ? 7000 : 5000);
  if (timeout > 0) {
    let t = window.setTimeout(dismiss, timeout);
    el.addEventListener('mouseenter', () => window.clearTimeout(t));
    el.addEventListener('mouseleave', () => (t = window.setTimeout(dismiss, 2500)));
  }
  return dismiss;
}
