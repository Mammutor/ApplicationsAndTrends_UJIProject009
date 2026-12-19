/**
 * Server-side-style validation shared by the demo and ArcGIS services.
 *
 * The submission form validates every step with friendlier inline messages; these checks are
 * the last line of defence so that no service ever stores an unusable or unsafe record,
 * whatever the caller sends. Failures throw `DataServiceError('validation')` with a message
 * that can be shown to the user as-is.
 */
import { safeUrl } from '../lib/dom';
import { isInBaghdad, POI_STATUSES } from '../lib/types';
import type { PoiSubmission } from '../lib/types';
import { DataServiceError } from './service';
import type { PoiPatchInput } from './mapping';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function fail(message: string): never {
  throw new DataServiceError(message, 'validation');
}

const isBlank = (v: unknown) => typeof v !== 'string' || v.trim() === '';

function checkWebUrl(value: unknown, label: string): void {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return;
  const url = safeUrl(value);
  if (!url || !/^https?:/i.test(url)) fail(`${label} must be a web address starting with http:// or https://.`);
}

function checkEmail(value: unknown, label: string): void {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) return;
  if (typeof value !== 'string' || !EMAIL_RE.test(value.trim())) fail(`${label} does not look like a valid e-mail address.`);
}

/** Validate a public submission. Throws `DataServiceError('validation')`. */
export function validateSubmission(input: PoiSubmission): void {
  if (!input || typeof input !== 'object') fail('The submission is empty.');
  if (isBlank(input.name)) fail('Please enter the name of the place.');
  if (!Number.isFinite(input.lon) || !Number.isFinite(input.lat)) fail('Please choose the location of the place on the map.');
  if (!isInBaghdad(input.lon, input.lat)) fail('The location must be inside Baghdad. Please move the pin onto the city.');
  if (input.consent !== true) fail('Please accept the terms so we can review your proposal.');
  if (!input.submitter || isBlank(input.submitter.name)) fail('Please tell us your name.');
  if (isBlank(input.submitter.email)) fail('Please enter your e-mail address so we can contact you about the review.');
  checkEmail(input.submitter.email, 'Your e-mail address');
  checkEmail(input.email, 'The business e-mail');
  checkWebUrl(input.website, 'The website');
  if (input.photo !== undefined && input.photo !== null && !(typeof Blob !== 'undefined' && input.photo instanceof Blob)) {
    fail('The photo could not be read. Please choose it again.');
  }
}

/** Validate a manager edit. Throws `DataServiceError('validation')`. */
export function validatePatch(patch: PoiPatchInput): void {
  if (!patch || typeof patch !== 'object') fail('Nothing to update.');
  if (patch.name !== undefined && isBlank(patch.name)) fail('The name cannot be empty.');
  if (patch.lon !== undefined || patch.lat !== undefined) {
    const lonOk = patch.lon === undefined || (typeof patch.lon === 'number' && Number.isFinite(patch.lon) && Math.abs(patch.lon) <= 180);
    const latOk = patch.lat === undefined || (typeof patch.lat === 'number' && Number.isFinite(patch.lat) && Math.abs(patch.lat) <= 90);
    if (!lonOk || !latOk) fail('The location is not valid.');
  }
  if (patch.status !== undefined && patch.status !== null && !(POI_STATUSES as readonly string[]).includes(patch.status)) {
    fail(`Unknown status "${String(patch.status)}".`);
  }
  checkWebUrl(patch.website, 'The website');
  checkWebUrl(patch.imageUrl, 'The photo URL');
  checkWebUrl(patch.wikipediaUrl, 'The Wikipedia link');
  checkEmail(patch.email, 'The business e-mail');
  if (patch.submitter) checkEmail(patch.submitter.email, 'The submitter e-mail');
}

/** Validate a status passed to `setStatus`. */
export function validateStatus(status: unknown): asserts status is (typeof POI_STATUSES)[number] {
  if (!(POI_STATUSES as readonly unknown[]).includes(status)) fail(`Unknown status "${String(status)}".`);
}
