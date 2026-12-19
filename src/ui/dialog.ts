/**
 * Confirmation dialog built on <dialog> (native focus trap + Esc).
 *
 *   const { confirmed, value } = await confirmDialog({
 *     title: 'Reject this place?', message: '…', tone: 'danger', confirmLabel: 'Reject',
 *     input: { label: 'Reason (sent to nobody, stored privately)', multiline: true },
 *   });
 */
import { html, toElement, type RawHtml } from '../lib/dom';
import { icon, type IconName } from '../lib/icons';

export interface ConfirmDialogOptions {
  title: string;
  message: string | RawHtml;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'success';
  icon?: IconName;
  input?: { label: string; placeholder?: string; required?: boolean; multiline?: boolean; value?: string; maxLength?: number };
}

export interface ConfirmDialogResult {
  confirmed: boolean;
  value?: string;
}

export function confirmDialog(opts: ConfirmDialogOptions): Promise<ConfirmDialogResult> {
  return new Promise((resolve) => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const tone = opts.tone ?? 'primary';
    const btnClass = tone === 'danger' ? 'sb-btn--danger' : tone === 'success' ? 'sb-btn--success' : 'sb-btn--primary';
    const iconName: IconName = opts.icon ?? (tone === 'danger' ? 'alert-triangle' : tone === 'success' ? 'circle-check' : 'help-circle');
    const inputId = `sb-dialog-input-${Math.random().toString(36).slice(2, 8)}`;
    const dialog = toElement<HTMLDialogElement>(html`
      <dialog class="sb-dialog sb-dialog--${tone}" aria-labelledby="${inputId}-title">
        <form method="dialog" class="sb-dialog__form">
          <div class="sb-dialog__header">
            <span class="sb-dialog__icon">${icon(iconName, { size: 24 })}</span>
            <h2 class="sb-dialog__title" id="${inputId}-title">${opts.title}</h2>
          </div>
          <div class="sb-dialog__body">
            <p>${opts.message}</p>
            ${opts.input
              ? html`<div class="sb-field">
                  <label class="sb-field__label" for="${inputId}">${opts.input.label}${opts.input.required ? html` <span class="sb-field__req" aria-hidden="true">*</span>` : ''}</label>
                  ${opts.input.multiline
                    ? html`<textarea class="sb-textarea" id="${inputId}" rows="3" placeholder="${opts.input.placeholder ?? ''}" maxlength="${opts.input.maxLength ?? 1000}" ${opts.input.required ? 'required' : ''}>${opts.input.value ?? ''}</textarea>`
                    : html`<input class="sb-input" id="${inputId}" type="text" placeholder="${opts.input.placeholder ?? ''}" maxlength="${opts.input.maxLength ?? 255}" value="${opts.input.value ?? ''}" ${opts.input.required ? 'required' : ''} />`}
                </div>`
              : ''}
          </div>
          <div class="sb-dialog__footer">
            <button type="button" class="sb-btn sb-btn--secondary" value="cancel">${opts.cancelLabel ?? 'Cancel'}</button>
            <button type="submit" class="sb-btn ${btnClass}" value="confirm">${opts.confirmLabel ?? 'Confirm'}</button>
          </div>
        </form>
      </dialog>`);
    const form = dialog.querySelector('form')!;
    const field = dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${inputId}`);
    let settled = false;
    const finish = (confirmed: boolean) => {
      if (settled) return;
      settled = true;
      const value = field ? field.value.trim() : undefined;
      dialog.close();
      dialog.remove();
      previous?.focus({ preventScroll: true });
      resolve(confirmed ? { confirmed: true, ...(value !== undefined ? { value } : {}) } : { confirmed: false });
    };
    dialog.querySelector('[value="cancel"]')!.addEventListener('click', () => finish(false));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (field && opts.input?.required && !field.value.trim()) {
        field.focus();
        field.setAttribute('aria-invalid', 'true');
        return;
      }
      finish(true);
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(false);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) finish(false); // backdrop click
    });
    document.body.append(dialog);
    dialog.showModal();
    (field ?? dialog.querySelector<HTMLElement>('[value="confirm"]'))?.focus();
  });
}
