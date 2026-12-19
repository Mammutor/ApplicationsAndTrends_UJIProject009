/**
 * Press feedback for buttons: a ripple that spreads from the pointer (or from the centre for
 * keyboard presses) and a short "pressed" pulse, so every click visibly registers, including on
 * buttons that navigate away or start a slow request.
 *
 *   installPressFeedback();   // once per page (initPage does it)
 *
 * The ripple lives in its own clipping wrapper, so the button keeps overflow visible (tooltips).
 * With prefers-reduced-motion the CSS swaps the motion for a brief colour flash.
 */
const SELECTOR = '.sb-btn, .sb-chip, .sb-tab, button.sb-stat';
const PULSE_MS = 560;

let installed = false;

function ripple(target: HTMLElement, x: number | null, y: number | null): void {
  if (target.matches(':disabled, [aria-disabled="true"]')) return;
  const rect = target.getBoundingClientRect();
  const px = x === null ? rect.width / 2 : x - rect.left;
  const py = y === null ? rect.height / 2 : y - rect.top;
  // Radius that reaches the farthest corner from the press point.
  const r = Math.hypot(Math.max(px, rect.width - px), Math.max(py, rect.height - py));

  const clip = document.createElement('span');
  clip.className = 'sb-press';
  clip.setAttribute('aria-hidden', 'true');
  const wave = document.createElement('span');
  wave.className = 'sb-press__wave';
  wave.style.cssText = `left:${px - r}px;top:${py - r}px;width:${r * 2}px;height:${r * 2}px`;
  clip.append(wave);
  target.append(clip);
  wave.addEventListener('animationend', () => clip.remove(), { once: true });
  window.setTimeout(() => clip.remove(), 1200); // safety net if animations are disabled

  target.classList.remove('is-pressed');
  void target.offsetWidth; // restart the pulse on quick repeated clicks
  target.classList.add('is-pressed');
  window.setTimeout(() => target.classList.remove('is-pressed'), PULSE_MS);
}

export function installPressFeedback(root: Document = document): void {
  if (installed) return;
  installed = true;
  root.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      const el = (e.target as Element | null)?.closest<HTMLElement>(SELECTOR);
      if (el) ripple(el, e.clientX, e.clientY);
    },
    { passive: true },
  );
  // Keyboard activation (Enter / Space) fires click with detail 0.
  root.addEventListener('click', (e) => {
    if (e.detail !== 0) return;
    const el = (e.target as Element | null)?.closest<HTMLElement>(SELECTOR);
    if (el) ripple(el, null, null);
  });
}
