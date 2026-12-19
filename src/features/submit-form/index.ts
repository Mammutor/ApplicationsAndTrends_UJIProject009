/**
 * Submission form — a Survey123-style wizard to propose a new place.
 *
 *   mountSubmitForm(container, { variant: 'page' | 'embedded', onSubmitted })
 *
 * Steps: What → Where (map picker) → Details → About you → Review & submit.
 * Drafts are autosaved to localStorage (never the photo); every step validates with friendly
 * inline messages; the result is stored as `pending` and reviewed by a manager before it is public.
 */
import './form.css';
import { getPublicDataService } from '../../data';
import { DataServiceError } from '../../data/service';
import { ROUTES } from '../../lib/brand';
import { CATEGORIES, getCategory, isCategoryId } from '../../lib/categories';
import { getConfig } from '../../lib/config';
import { debounce, haversineMeters, html, normalizeForSearch, qs, qsa, render, safeUrl, toElement, type RawHtml } from '../../lib/dom';
import { icon } from '../../lib/icons';
import type { CategoryId, Poi, PoiSubmission, PriceLevel, SubmitterRole, TriState, Wheelchair } from '../../lib/types';
import { isInBaghdad, SUBMITTER_ROLES } from '../../lib/types';
import { createLocationPicker, type LocationPicker } from '../../map';
import { categoryIcon, toast } from '../../ui';

export interface SubmitFormOptions {
  /** 'page' = full page layout; 'embedded' = compact layout for the hub section. */
  variant: 'page' | 'embedded';
  /** Called after a successful submission. */
  onSubmitted?: (receipt: { id: string; reference: string }) => void;
}

export interface SubmitFormHandle {
  /** Reset to the first step (clears the draft). */
  reset(): void;
  /** Remove listeners, maps, timers. */
  destroy(): void;
}

interface Draft {
  category?: CategoryId;
  name: string;
  nameAr: string;
  subcategory: string;
  description: string;
  lon?: number;
  lat?: number;
  district: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  openingHours: string;
  priceLevel?: PriceLevel;
  stars?: number;
  wifi?: TriState;
  wheelchair?: Wheelchair;
  submitterName: string;
  submitterEmail: string;
  submitterPhone: string;
  submitterRole?: SubmitterRole;
  consent: boolean;
}

const DRAFT_KEY = 'salam-baghdad:v1:draft';
const STEPS = [
  { id: 'what', label: 'What', icon: 'map-pins' },
  { id: 'where', label: 'Where', icon: 'map-pin' },
  { id: 'details', label: 'Details', icon: 'list-details' },
  { id: 'you', label: 'About you', icon: 'user' },
  { id: 'review', label: 'Review', icon: 'clipboard-check' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

const ROLE_LABELS: Record<SubmitterRole, string> = {
  owner: 'I own this place',
  manager: 'I manage it',
  employee: 'I work here',
  visitor: 'I visited it',
  other: 'Other',
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_PHOTO_BYTES = 12 * 1024 * 1024;

function emptyDraft(): Draft {
  return {
    name: '',
    nameAr: '',
    subcategory: '',
    description: '',
    district: '',
    address: '',
    phone: '',
    email: '',
    website: '',
    openingHours: '',
    submitterName: '',
    submitterEmail: '',
    submitterPhone: '',
    consent: false,
  };
}

function loadDraft(): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return emptyDraft();
    const o = JSON.parse(raw) as Partial<Draft>;
    const d = { ...emptyDraft(), ...o };
    if (!isCategoryId(d.category)) delete d.category;
    return d;
  } catch {
    return emptyDraft();
  }
}

function saveDraft(d: Draft): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* storage unavailable */
  }
}

function clearDraft(): void {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

type Errors = Partial<Record<string, string>>;

function validateStep(step: StepId, d: Draft): Errors {
  const e: Errors = {};
  if (step === 'what') {
    if (!d.category) e.category = 'Please choose the kind of place.';
    if (d.name.trim().length < 2) e.name = 'Please enter the name of the place (at least 2 characters).';
    if (d.name.length > 150) e.name = 'The name is too long (150 characters max).';
    if (d.description.length > 2000) e.description = 'The description is too long (2000 characters max).';
  }
  if (step === 'where') {
    if (d.lon === undefined || d.lat === undefined) e.location = 'Please place the pin on the map where the place is.';
    else if (!isInBaghdad(d.lon, d.lat)) e.location = 'The pin must be inside Baghdad.';
  }
  if (step === 'details') {
    if (d.email.trim() && !EMAIL_RE.test(d.email.trim())) e.email = 'That does not look like a valid e-mail address.';
    if (d.website.trim()) {
      const u = safeUrl(d.website.trim());
      if (!u || !/^https?:/i.test(u)) e.website = 'Please enter a web address like example.com or https://example.com.';
    }
  }
  if (step === 'you') {
    if (d.submitterName.trim().length < 2) e.submitterName = 'Please tell us your name.';
    if (!EMAIL_RE.test(d.submitterEmail.trim())) e.submitterEmail = 'We need a valid e-mail address to contact you about the review.';
    if (!d.submitterRole) e.submitterRole = 'Please tell us how you know this place.';
    if (!d.consent) e.consent = 'Please accept the terms so we can review and publish your proposal.';
  }
  return e;
}

function fieldError(id: string, errors: Errors): RawHtml {
  const msg = errors[id];
  return html`<p class="sb-field__error" id="f-${id}-error" ${msg ? '' : 'hidden'}>${icon('alert-circle', { size: 16 })}<span>${msg ?? ''}</span></p>`;
}

const field = (id: string, label: string, control: RawHtml, opts: { hint?: string; required?: boolean; optional?: boolean; errors?: Errors } = {}): RawHtml => html`
  <div class="sb-field ${opts.errors?.[id] ? 'is-invalid' : ''}" data-field="${id}">
    <label class="sb-field__label" for="f-${id}">${label}${opts.required ? html` <span class="sb-field__req" aria-hidden="true">*</span>` : ''}${opts.optional ? html` <span class="sb-field__optional">(optional)</span>` : ''}</label>
    ${control}
    ${opts.hint ? html`<p class="sb-field__hint" id="f-${id}-hint">${opts.hint}</p>` : ''}
    ${fieldError(id, opts.errors ?? {})}
  </div>`;

const input = (id: string, value: string, attrs: RawHtml = html``): RawHtml =>
  html`<input class="sb-input" id="f-${id}" name="${id}" value="${value}" aria-describedby="f-${id}-hint f-${id}-error" ${attrs} />`;

export function mountSubmitForm(container: HTMLElement, options: SubmitFormOptions): SubmitFormHandle {
  const data = getPublicDataService();
  const cfg = getConfig();
  let draft = loadDraft();
  let stepIndex = 0;
  let errors: Errors = {};
  let photo: File | null = null;
  let photoPreviewUrl: string | null = null;
  let picker: LocationPicker | null = null;
  let contextPois: Poi[] = [];
  let submitting = false;
  let destroyed = false;

  const save = debounce(() => saveDraft(draft), 400);

  const root = toElement(html`<section class="sf sf--${options.variant}" aria-label="Add your place"></section>`);
  container.replaceChildren(root);

  void data.listPublicPois().then((pois) => {
    contextPois = pois;
  }).catch(() => undefined);

  // ---------------------------------------------------------------- Steps markup
  function stepper(): RawHtml {
    return html`<ol class="sb-stepper sf__stepper" aria-label="Progress">
      ${STEPS.map(
        (s, i) => html`<li class="sb-stepper__step ${i < stepIndex ? 'is-done' : ''} ${i === stepIndex ? 'is-current' : ''}" ${i === stepIndex ? 'aria-current="step"' : ''}>
          <span class="sb-stepper__dot">${i < stepIndex ? icon('check', { size: 16, strokeWidth: 3 }) : i + 1}</span>
          <span class="sb-stepper__label">${s.label}</span>
        </li>`,
      )}
    </ol>`;
  }

  function stepWhat(): RawHtml {
    const cat = draft.category ? getCategory(draft.category) : null;
    return html`
      <div class="sb-form-section">
        <h2 class="sb-form-section__title">${icon('map-pins', { size: 22 })}What kind of place is it?</h2>
        <p class="sb-form-section__text">Choose the category that fits best — it decides the symbol on the map.</p>
        <div class="sb-field ${errors.category ? 'is-invalid' : ''}" data-field="category">
          <div class="sb-tiles" role="radiogroup" aria-label="Category">
            ${CATEGORIES.map(
              (c) => html`<label class="sb-tile" data-cat="${c.id}" style="--cat-color: ${c.color}">
                <input type="radio" name="category" value="${c.id}" ${draft.category === c.id ? 'checked' : ''} />
                ${categoryIcon(c.id, { size: 'lg', soft: true, square: true })}
                <span class="sb-tile__title">${c.label}</span>
                <span class="sb-tile__text">${c.description}</span>
                <span class="sb-tile__check">${icon('check', { size: 12, strokeWidth: 3 })}</span>
              </label>`,
            )}
          </div>
          ${fieldError('category', errors)}
        </div>
      </div>
      <div class="sb-form-section">
        <h2 class="sb-form-section__title">${icon('pencil', { size: 22 })}Name and description</h2>
        <div class="sb-form-row sb-form-row--2">
          ${field('name', 'Name of the place', input('name', draft.name, html`type="text" required maxlength="150" autocomplete="organization" placeholder="e.g. Shabandar Café"`), { required: true, hint: 'In English or Latin letters if possible.', errors })}
          ${field('nameAr', 'Name in Arabic', input('nameAr', draft.nameAr, html`type="text" maxlength="150" dir="rtl" lang="ar" placeholder="مثال: مقهى الشابندر"`), { optional: true, errors })}
        </div>
        ${field('subcategory', 'Type', input('subcategory', draft.subcategory, html`type="text" maxlength="80" placeholder="${cat ? `e.g. ${cat.id === 'restaurant' ? 'Iraqi cuisine, masgouf' : cat.id === 'cafe' ? 'Tea house, shisha café' : cat.id === 'hotel' ? 'Boutique hotel' : 'A short description of the type'}` : 'e.g. Tea house, Iraqi cuisine, Boutique hotel'}"`), { optional: true, hint: 'A few words that describe the type of place.', errors })}
        ${field(
          'description',
          'Description',
          html`<textarea class="sb-textarea" id="f-description" name="description" rows="4" maxlength="2000" aria-describedby="f-description-hint f-description-error" placeholder="What makes this place special? What should a visitor know?">${draft.description}</textarea><span class="sb-field__counter" data-counter-for="description">${draft.description.length} / 2000</span>`,
          { optional: true, errors },
        )}
      </div>`;
  }

  function stepWhere(): RawHtml {
    return html`
      <div class="sb-form-section">
        <h2 class="sb-form-section__title">${icon('map-pin', { size: 22 })}Where is it?</h2>
        <p class="sb-form-section__text">Click the map (or use your location) to place the pin exactly at the entrance. Drag it to adjust.</p>
        <div class="sb-field ${errors.location ? 'is-invalid' : ''}" data-field="location">
          <div class="sf__picker" id="sf-picker"></div>
          ${fieldError('location', errors)}
          <div class="sf__dup" id="sf-dup" hidden></div>
        </div>
        <div class="sb-form-row sb-form-row--2">
          ${field('district', 'District / neighbourhood', input('district', draft.district, html`type="text" maxlength="100" placeholder="e.g. Karrada, Kadhimiya, Mansour"`), { optional: true, errors })}
          ${field('address', 'Street address', input('address', draft.address, html`type="text" maxlength="255" autocomplete="street-address" placeholder="e.g. Al-Rasheed Street, near Mutanabbi Street"`), { optional: true, errors })}
        </div>
      </div>`;
  }

  function stepDetails(): RawHtml {
    const cat = draft.category ? getCategory(draft.category) : null;
    const seg = <T extends string | number>(name: string, value: T | undefined, items: Array<{ v: T; label: string; title?: string }>) =>
      html`<div class="sb-segmented sb-segmented--block" role="radiogroup" aria-label="${name}">
        ${items.map((it) => html`<label class="sb-segmented__item" title="${it.title ?? ''}"><input type="radio" name="${name}" value="${it.v}" ${value === it.v ? 'checked' : ''} /><span>${it.label}</span></label>`)}
      </div>`;
    return html`
      <div class="sb-form-section">
        <h2 class="sb-form-section__title">${icon('list-details', { size: 22 })}Contact and practical details</h2>
        <p class="sb-form-section__text">All of these are optional, but they make the place much more useful for visitors.</p>
        <div class="sb-form-row sb-form-row--2">
          ${field('phone', 'Phone', input('phone', draft.phone, html`type="tel" maxlength="50" autocomplete="tel" dir="ltr" placeholder="+964 7xx xxx xxxx"`), { optional: true, errors })}
          ${field('email', 'Business e-mail', input('email', draft.email, html`type="email" maxlength="120" dir="ltr" placeholder="info@example.com"`), { optional: true, hint: 'A public contact for the place — not your personal e-mail.', errors })}
        </div>
        <div class="sb-form-row sb-form-row--2">
          ${field('website', 'Website or social page', input('website', draft.website, html`type="url" inputmode="url" maxlength="255" dir="ltr" placeholder="https://…"`), { optional: true, errors })}
          ${field('openingHours', 'Opening hours', input('openingHours', draft.openingHours, html`type="text" maxlength="255" placeholder="e.g. Mo-Su 09:00-23:00"`), { optional: true, hint: 'Free text is fine, e.g. "Daily 9:00–23:00".', errors })}
        </div>
        <div class="sb-form-row sb-form-row--${cat?.hasStars ? '2' : '1'}">
          <div class="sb-field">
            <span class="sb-field__label" id="l-price">Price level <span class="sb-field__optional">(optional)</span></span>
            ${seg<PriceLevel>('priceLevel', draft.priceLevel, [
              { v: 1, label: '$', title: 'Budget' },
              { v: 2, label: '$$', title: 'Moderate' },
              { v: 3, label: '$$$', title: 'Upscale' },
              { v: 4, label: '$$$$', title: 'Luxury' },
            ])}
          </div>
          ${cat?.hasStars
            ? html`<div class="sb-field">
                <span class="sb-field__label">Star rating <span class="sb-field__optional">(optional)</span></span>
                ${seg<number>('stars', draft.stars, [1, 2, 3, 4, 5].map((n) => ({ v: n, label: `${n}★` })))}
              </div>`
            : ''}
        </div>
        <div class="sb-form-row sb-form-row--2">
          <div class="sb-field">
            <span class="sb-field__label">Wi-Fi <span class="sb-field__optional">(optional)</span></span>
            ${seg<TriState>('wifi', draft.wifi, [
              { v: 'yes', label: 'Yes' },
              { v: 'no', label: 'No' },
              { v: 'unknown', label: 'Not sure' },
            ])}
          </div>
          <div class="sb-field">
            <span class="sb-field__label">Wheelchair access <span class="sb-field__optional">(optional)</span></span>
            ${seg<Wheelchair>('wheelchair', draft.wheelchair, [
              { v: 'yes', label: 'Yes' },
              { v: 'limited', label: 'Limited' },
              { v: 'no', label: 'No' },
              { v: 'unknown', label: 'Not sure' },
            ])}
          </div>
        </div>
      </div>
      <div class="sb-form-section">
        <h2 class="sb-form-section__title">${icon('camera', { size: 22 })}Photo</h2>
        <div class="sb-field ${errors.photo ? 'is-invalid' : ''}" data-field="photo">
          ${photo && photoPreviewUrl
            ? html`<div class="sb-dropzone__preview">
                <img src="${photoPreviewUrl}" alt="Preview of the chosen photo" />
                <span class="sb-dropzone__preview-text"><strong>${photo.name}</strong><br />${(photo.size / 1024 / 1024).toFixed(1)} MB · will be resized before upload</span>
                <button type="button" class="sb-btn sb-btn--sm sb-btn--ghost sb-btn--neutral" data-action="remove-photo">${icon('trash', { size: 16 })}Remove</button>
              </div>`
            : html`<label class="sb-dropzone" id="sf-dropzone">
                <input type="file" id="f-photo" name="photo" accept="image/*" aria-describedby="f-photo-hint f-photo-error" />
                ${icon('photo', { size: 32 })}
                <span class="sb-dropzone__title">Add a photo</span>
                <span class="sb-dropzone__text">Drag &amp; drop or tap to choose · JPEG, PNG or WebP · up to 12 MB</span>
              </label>`}
          <p class="sb-field__hint" id="f-photo-hint">One good photo of the entrance or the interior. It is shown in the app once the place is approved. Please only upload photos you took yourself or are allowed to share.</p>
          ${fieldError('photo', errors)}
        </div>
      </div>`;
  }

  function stepYou(): RawHtml {
    return html`
      <div class="sb-form-section">
        <h2 class="sb-form-section__title">${icon('user', { size: 22 })}About you</h2>
        <p class="sb-form-section__text">${icon('lock', { size: 16 })} Your details stay private. Only the reviewing manager sees them, to contact you if something needs clarification.</p>
        <div class="sb-form-row sb-form-row--2">
          ${field('submitterName', 'Your name', input('submitterName', draft.submitterName, html`type="text" required maxlength="100" autocomplete="name"`), { required: true, errors })}
          ${field('submitterEmail', 'Your e-mail', input('submitterEmail', draft.submitterEmail, html`type="email" required maxlength="120" autocomplete="email" dir="ltr"`), { required: true, errors })}
        </div>
        ${field('submitterPhone', 'Your phone', input('submitterPhone', draft.submitterPhone, html`type="tel" maxlength="50" autocomplete="tel" dir="ltr"`), { optional: true, errors })}
        <div class="sb-field ${errors.submitterRole ? 'is-invalid' : ''}" data-field="submitterRole">
          <span class="sb-field__label" id="l-role">How do you know this place? <span class="sb-field__req" aria-hidden="true">*</span></span>
          <div class="sb-check-group sb-check-group--row" role="radiogroup" aria-labelledby="l-role">
            ${SUBMITTER_ROLES.map(
              (r) => html`<label class="sb-check"><input type="radio" name="submitterRole" value="${r}" ${draft.submitterRole === r ? 'checked' : ''} /><span class="sb-check__box"></span><span class="sb-check__text">${ROLE_LABELS[r]}</span></label>`,
            )}
          </div>
          ${fieldError('submitterRole', errors)}
        </div>
        <div class="sb-field ${errors.consent ? 'is-invalid' : ''}" data-field="consent">
          <label class="sb-check">
            <input type="checkbox" name="consent" ${draft.consent ? 'checked' : ''} />
            <span class="sb-check__box"></span>
            <span class="sb-check__text">I confirm the information is accurate and agree that it may be reviewed and published in the Salam Baghdad app.<small>Your contact details are never published.</small></span>
          </label>
          ${fieldError('consent', errors)}
        </div>
      </div>`;
  }

  function reviewRow(label: string, value: string | undefined, step: number): RawHtml {
    return html`<div class="sf__review-row"><dt>${label}</dt><dd>${value?.trim() ? value : html`<span class="sb-text-muted">—</span>`}</dd><dd class="sf__review-edit"><button type="button" class="sb-btn sb-btn--sm sb-btn--ghost" data-goto="${step}">${icon('pencil', { size: 14 })}Edit</button></dd></div>`;
  }

  function stepReview(): RawHtml {
    const cat = draft.category ? getCategory(draft.category) : null;
    const loc = draft.lon !== undefined && draft.lat !== undefined ? `${draft.lat.toFixed(5)}, ${draft.lon.toFixed(5)}` : undefined;
    return html`
      <div class="sb-form-section">
        <h2 class="sb-form-section__title">${icon('clipboard-check', { size: 22 })}Review and submit</h2>
        <p class="sb-form-section__text">Check everything once more. After you submit, a manager reviews the proposal before it appears on the public map.</p>
        <div class="sf__review-head" style="${cat ? `--cat-color: ${cat.color}` : ''}">
          ${cat ? categoryIcon(cat.id, { size: 'xl', square: true }) : ''}
          <div>
            <p class="sf__review-name">${draft.name || 'Unnamed place'}</p>
            ${draft.nameAr ? html`<p class="sf__review-name-ar" lang="ar" dir="rtl">${draft.nameAr}</p>` : ''}
            <p class="sb-text-muted sb-text-sm">${cat?.label ?? 'No category'}${draft.subcategory ? ` · ${draft.subcategory}` : ''}</p>
          </div>
        </div>
        <dl class="sf__review">
          ${reviewRow('Description', draft.description, 0)}
          ${reviewRow('Location', loc, 1)}
          ${reviewRow('District / address', [draft.district, draft.address].filter(Boolean).join(' · '), 1)}
          ${reviewRow('Phone', draft.phone, 2)}
          ${reviewRow('Business e-mail', draft.email, 2)}
          ${reviewRow('Website', draft.website, 2)}
          ${reviewRow('Opening hours', draft.openingHours, 2)}
          ${reviewRow('Price / stars', [draft.priceLevel ? '$'.repeat(draft.priceLevel) : '', draft.stars ? `${draft.stars} stars` : ''].filter(Boolean).join(' · '), 2)}
          ${reviewRow('Wi-Fi / wheelchair', [draft.wifi ? `Wi-Fi: ${draft.wifi}` : '', draft.wheelchair ? `Wheelchair: ${draft.wheelchair}` : ''].filter(Boolean).join(' · '), 2)}
          ${reviewRow('Photo', photo ? photo.name : undefined, 2)}
          ${reviewRow('You (private)', `${draft.submitterName} · ${draft.submitterEmail}${draft.submitterPhone ? ` · ${draft.submitterPhone}` : ''}${draft.submitterRole ? ` · ${ROLE_LABELS[draft.submitterRole]}` : ''}`, 3)}
        </dl>
        <div class="sb-alert sb-alert--neutral">
          <span class="sb-alert__icon">${icon('hourglass', { size: 20 })}</span>
          <div class="sb-alert__body"><span class="sb-alert__title">What happens next</span><span>Your proposal is stored privately with the status <strong>pending</strong>. A manager checks it and either publishes it on the map or declines it. You get a reference number to quote in any questions.</span></div>
        </div>
      </div>`;
  }

  function successScreen(receipt: { id: string; reference: string; warnings: string[] }): RawHtml {
    return html`
      <div class="sf__success">
        <span class="sf__success-art">${icon('circle-check', { size: 40 })}</span>
        <h2 class="sf__success-title">Thank you! Your place has been submitted.</h2>
        <p class="sb-lead">Reference <strong class="sf__ref">${receipt.reference}</strong></p>
        <ol class="sf__next" role="list">
          <li><span class="sf__next-dot is-done">${icon('check', { size: 14, strokeWidth: 3 })}</span><div><strong>Submitted</strong><br /><span class="sb-text-muted">Stored privately — not yet visible on the map.</span></div></li>
          <li><span class="sf__next-dot is-current">${icon('hourglass', { size: 14 })}</span><div><strong>Review</strong><br /><span class="sb-text-muted">A manager checks the details and may contact you.</span></div></li>
          <li><span class="sf__next-dot">${icon('world', { size: 14 })}</span><div><strong>Published</strong><br /><span class="sb-text-muted">Once approved, the place appears on the public map with its photo.</span></div></li>
        </ol>
        ${receipt.warnings.length ? html`<div class="sb-alert sb-alert--warning"><span class="sb-alert__icon">${icon('alert-triangle', { size: 20 })}</span><div class="sb-alert__body">${receipt.warnings.map((w) => html`<span>${w}</span>`)}</div></div>` : ''}
        <div class="sb-cluster">
          <button type="button" class="sb-btn sb-btn--primary" data-action="another">${icon('map-pin-plus', { size: 18 })}Add another place</button>
          <a class="sb-btn sb-btn--secondary" href="${ROUTES.map}">${icon('map-2', { size: 18 })}Explore the map</a>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------- Render
  function renderStep(): void {
    if (destroyed) return;
    if (picker) {
      picker.destroy();
      picker = null;
    }
    const step = STEPS[stepIndex]!;
    const body =
      step.id === 'what' ? stepWhat() : step.id === 'where' ? stepWhere() : step.id === 'details' ? stepDetails() : step.id === 'you' ? stepYou() : stepReview();
    const errorCount = Object.keys(errors).length;
    render(
      root,
      html`
        ${!data.canSubmit()
          ? html`<div class="sb-alert sb-alert--warning sf__notice"><span class="sb-alert__icon">${icon('alert-triangle', { size: 20 })}</span><div class="sb-alert__body"><span class="sb-alert__title">Submissions are temporarily unavailable</span><span>The submission layer is not configured. ${cfg.survey123Url ? html`You can still use the <a href="${safeUrl(cfg.survey123Url) ?? '#'}" target="_blank" rel="noopener noreferrer">official Survey123 form</a>.` : 'Please try again later.'}</span></div></div>`
          : cfg.survey123Url
            ? html`<p class="sf__alt">${icon('forms', { size: 16 })} Prefer ArcGIS Survey123? <a href="${safeUrl(cfg.survey123Url) ?? '#'}" target="_blank" rel="noopener noreferrer">Open the official Survey123 form</a> — it feeds the same review queue.</p>`
            : ''}
        ${stepper()}
        <form class="sb-form sf__form" novalidate aria-labelledby="sf-step-title">
          <p class="sb-sr-only" id="sf-step-title">Step ${stepIndex + 1} of ${STEPS.length}: ${step.label}</p>
          ${errorCount ? html`<div class="sb-alert sb-alert--danger" role="alert"><span class="sb-alert__icon">${icon('alert-circle', { size: 20 })}</span><div class="sb-alert__body"><span class="sb-alert__title">Please check ${errorCount === 1 ? 'the highlighted field' : `${errorCount} fields`}</span></div></div>` : ''}
          ${body}
          <div class="sb-form-actions">
            ${stepIndex > 0 ? html`<button type="button" class="sb-btn sb-btn--ghost sb-btn--neutral" data-action="back">${icon('arrow-left', { size: 18 })}Back</button>` : html`<span class="sb-text-sm sb-text-muted">${icon('device-floppy', { size: 14 })} Draft saved automatically</span>`}
            <div class="sb-form-actions__end">
              ${stepIndex === STEPS.length - 1
                ? html`<button type="submit" class="sb-btn sb-btn--primary sb-btn--lg" data-action="submit" ${!data.canSubmit() ? 'disabled' : ''}>${icon('send', { size: 18 })}Submit for review</button>`
                : html`<button type="submit" class="sb-btn sb-btn--primary" data-action="next">Continue${icon('arrow-right', { size: 18 })}</button>`}
            </div>
          </div>
        </form>`,
    );
    if (step.id === 'where') mountPicker();
    if (step.id === 'details') wireDropzone();
    if (errorCount) {
      const first = root.querySelector<HTMLElement>('.sb-field.is-invalid');
      first?.querySelector<HTMLElement>('input, textarea, select, button, [tabindex]')?.focus();
      first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else if (options.variant === 'page' || stepIndex > 0) {
      root.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }

  function mountPicker(): void {
    const host = root.querySelector<HTMLElement>('#sf-picker');
    if (!host) return;
    picker = createLocationPicker(host, {
      value: draft.lon !== undefined && draft.lat !== undefined ? { lon: draft.lon, lat: draft.lat } : null,
      category: draft.category,
      contextPois,
      height: options.variant === 'embedded' ? '300px' : '380px',
      onChange: (v) => {
        if (v) {
          draft.lon = v.lon;
          draft.lat = v.lat;
        } else {
          delete draft.lon;
          delete draft.lat;
        }
        delete errors.location;
        root.querySelector('[data-field="location"]')?.classList.remove('is-invalid');
        const err = root.querySelector<HTMLElement>('#f-location-error');
        if (err) err.hidden = true;
        save();
        checkDuplicates();
      },
      onInvalid: (_v, message) => toast(message, { tone: 'warning' }),
    });
    checkDuplicates();
  }

  function checkDuplicates(): void {
    const box = root.querySelector<HTMLElement>('#sf-dup');
    if (!box) return;
    if (draft.lon === undefined || draft.lat === undefined || !contextPois.length) {
      box.hidden = true;
      return;
    }
    const here = { lon: draft.lon, lat: draft.lat };
    const name = normalizeForSearch(draft.name);
    const near = contextPois
      .map((p) => ({ p, d: haversineMeters(here, p) }))
      .filter(({ p, d }) => d <= 250 && (d <= 40 || (name.length > 2 && normalizeForSearch(p.name).includes(name))))
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
    if (!near.length) {
      box.hidden = true;
      return;
    }
    render(
      box,
      html`<div class="sb-alert sb-alert--warning">
        <span class="sb-alert__icon">${icon('info-circle', { size: 20 })}</span>
        <div class="sb-alert__body">
          <span class="sb-alert__title">Is it already on the map?</span>
          <span>These places are very close to your pin:</span>
          <ul class="sf__dup-list">${near.map(({ p, d }) => html`<li><a href="${ROUTES.map}#poi=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">${p.name}</a> <span class="sb-text-muted">· ${getCategory(p.category).label} · ${Math.round(d)} m away</span></li>`)}</ul>
          <span>If yours is the same place, there is no need to submit it again. Otherwise just continue.</span>
        </div>
      </div>`,
    );
    box.hidden = false;
  }

  function wireDropzone(): void {
    const zone = root.querySelector<HTMLElement>('#sf-dropzone');
    const fileInput = root.querySelector<HTMLInputElement>('#f-photo');
    if (!zone || !fileInput) return;
    const setFile = (f: File | null) => {
      delete errors.photo;
      if (f) {
        if (!f.type.startsWith('image/')) {
          errors.photo = 'Please choose an image file (JPEG, PNG or WebP).';
          renderStep();
          return;
        }
        if (f.size > MAX_PHOTO_BYTES) {
          errors.photo = 'The photo is larger than 12 MB. Please choose a smaller one.';
          renderStep();
          return;
        }
      }
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      photo = f;
      photoPreviewUrl = f ? URL.createObjectURL(f) : null;
      renderStep();
    };
    fileInput.addEventListener('change', () => setFile(fileInput.files?.[0] ?? null));
    for (const ev of ['dragenter', 'dragover'] as const) {
      zone.addEventListener(ev, (e) => {
        e.preventDefault();
        zone.classList.add('is-dragover');
      });
    }
    zone.addEventListener('dragleave', () => zone.classList.remove('is-dragover'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('is-dragover');
      setFile(e.dataTransfer?.files?.[0] ?? null);
    });
  }

  // ---------------------------------------------------------------- Event delegation
  function readForm(): void {
    const f = root.querySelector('form');
    if (!f) return;
    const val = (name: string) => (f.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value ?? '').toString();
    const checked = (name: string) => f.querySelector<HTMLInputElement>(`[name="${name}"]:checked`)?.value;
    const step = STEPS[stepIndex]!.id;
    if (step === 'what') {
      const c = checked('category');
      if (isCategoryId(c)) draft.category = c;
      draft.name = val('name');
      draft.nameAr = val('nameAr');
      draft.subcategory = val('subcategory');
      draft.description = val('description');
    } else if (step === 'where') {
      draft.district = val('district');
      draft.address = val('address');
    } else if (step === 'details') {
      draft.phone = val('phone');
      draft.email = val('email');
      draft.website = val('website');
      draft.openingHours = val('openingHours');
      const p = Number(checked('priceLevel'));
      draft.priceLevel = p >= 1 && p <= 4 ? (p as PriceLevel) : undefined;
      const s = Number(checked('stars'));
      draft.stars = s >= 1 && s <= 5 ? s : undefined;
      const w = checked('wifi');
      draft.wifi = w === 'yes' || w === 'no' || w === 'unknown' ? w : undefined;
      const wc = checked('wheelchair');
      draft.wheelchair = wc === 'yes' || wc === 'limited' || wc === 'no' || wc === 'unknown' ? wc : undefined;
    } else if (step === 'you') {
      draft.submitterName = val('submitterName');
      draft.submitterEmail = val('submitterEmail');
      draft.submitterPhone = val('submitterPhone');
      const r = checked('submitterRole');
      draft.submitterRole = (SUBMITTER_ROLES as readonly string[]).includes(r ?? '') ? (r as SubmitterRole) : undefined;
      draft.consent = Boolean(f.querySelector<HTMLInputElement>('[name="consent"]')?.checked);
    }
  }

  root.addEventListener('input', (e) => {
    readForm();
    save();
    const t = e.target as HTMLElement;
    const name = (t as HTMLInputElement).name;
    if (name && errors[name]) {
      delete errors[name];
      t.closest('.sb-field')?.classList.remove('is-invalid');
      const err = root.querySelector<HTMLElement>(`#f-${name}-error`);
      if (err) err.hidden = true;
    }
    if (name === 'description') {
      const c = root.querySelector('[data-counter-for="description"]');
      if (c) c.textContent = `${(t as HTMLTextAreaElement).value.length} / 2000`;
    }
    if (name === 'category' && picker && draft.category) picker.setCategory(draft.category);
  });
  root.addEventListener('change', () => {
    readForm();
    save();
  });

  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const back = target.closest('[data-action="back"]');
    if (back) {
      readForm();
      errors = {};
      stepIndex = Math.max(0, stepIndex - 1);
      renderStep();
      return;
    }
    const goto = target.closest<HTMLElement>('[data-goto]');
    if (goto) {
      errors = {};
      stepIndex = Number(goto.dataset.goto);
      renderStep();
      return;
    }
    if (target.closest('[data-action="remove-photo"]')) {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      photo = null;
      photoPreviewUrl = null;
      renderStep();
      return;
    }
    if (target.closest('[data-action="another"]')) {
      handle.reset();
    }
  });

  root.addEventListener('submit', (e) => {
    e.preventDefault();
    readForm();
    const step = STEPS[stepIndex]!.id;
    errors = validateStep(step, draft);
    if (Object.keys(errors).length) {
      renderStep();
      return;
    }
    if (stepIndex < STEPS.length - 1) {
      stepIndex++;
      renderStep();
      return;
    }
    void submit();
  });

  async function submit(): Promise<void> {
    if (submitting) return;
    // Validate everything once more (a draft may have been edited out of order).
    for (let i = 0; i < STEPS.length - 1; i++) {
      const errs = validateStep(STEPS[i]!.id, draft);
      if (Object.keys(errs).length) {
        errors = errs;
        stepIndex = i;
        renderStep();
        toast('Some details are missing — please complete the highlighted step.', { tone: 'warning' });
        return;
      }
    }
    submitting = true;
    const btn = root.querySelector<HTMLButtonElement>('[data-action="submit"]');
    btn?.setAttribute('aria-busy', 'true');
    const submission: PoiSubmission = {
      name: draft.name.trim(),
      nameAr: draft.nameAr.trim() || undefined,
      category: draft.category!,
      subcategory: draft.subcategory.trim() || undefined,
      description: draft.description.trim() || undefined,
      lon: draft.lon!,
      lat: draft.lat!,
      district: draft.district.trim() || undefined,
      address: draft.address.trim() || undefined,
      phone: draft.phone.trim() || undefined,
      email: draft.email.trim() || undefined,
      website: draft.website.trim() || undefined,
      openingHours: draft.openingHours.trim() || undefined,
      priceLevel: draft.priceLevel,
      stars: draft.stars,
      wifi: draft.wifi,
      wheelchair: draft.wheelchair,
      submitter: { name: draft.submitterName.trim(), email: draft.submitterEmail.trim(), phone: draft.submitterPhone.trim() || undefined, role: draft.submitterRole ?? 'other' },
      consent: true,
      photo: photo ?? undefined,
    };
    try {
      const receipt = await data.submitPoi(submission);
      clearDraft();
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      photo = null;
      photoPreviewUrl = null;
      render(root, successScreen(receipt));
      root.scrollIntoView({ block: 'start', behavior: 'smooth' });
      options.onSubmitted?.({ id: receipt.id, reference: receipt.reference });
      toast('Submitted — thank you!', { tone: 'success' });
    } catch (err) {
      const msg = err instanceof DataServiceError ? err.message : 'Your place could not be submitted. Please try again.';
      toast(msg, { tone: 'error', timeout: 8000 });
      btn?.removeAttribute('aria-busy');
    } finally {
      submitting = false;
    }
  }

  const handle: SubmitFormHandle = {
    reset() {
      draft = emptyDraft();
      clearDraft();
      errors = {};
      stepIndex = 0;
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      photo = null;
      photoPreviewUrl = null;
      renderStep();
    },
    destroy() {
      destroyed = true;
      picker?.destroy();
      picker = null;
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      container.replaceChildren();
    },
  };

  renderStep();
  // Keep helper references used by qs/qsa consumers.
  void qs;
  void qsa;
  return handle;
}
