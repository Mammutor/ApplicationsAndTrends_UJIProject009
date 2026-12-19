/**
 * Storage schema + conversions between storage records and the app's `Poi`.
 *
 * Storage records use the snake_case field names of the ArcGIS hosted feature layer
 * (docs/ARCHITECTURE.md §4). The SAME names are used by:
 *   - ArcGIS feature `attributes` (arcgis.ts),
 *   - the GeoJSON seed's feature `properties` (public/data/baghdad-pois.geojson),
 *   - the demo-mode overlay in localStorage (local.ts).
 * so ONE function, `poiFromAttributes`, turns all of them into a `Poi`, and
 * `attributesFromSubmission` / `attributesFromPatch` go the other way.
 *
 * Everything here is pure (no I/O) and defensive: data comes from OpenStreetMap, from an
 * anonymous public form and from hand-edited ArcGIS tables, so nothing is trusted.
 */
import type {
  CategoryId,
  Poi,
  PoiPatch,
  PoiSource,
  PoiStatus,
  PoiSubmission,
  PriceLevel,
  SubmitterInfo,
  SubmitterRole,
  TriState,
  Wheelchair,
} from '../lib/types';
import {
  CATEGORY_IDS,
  POI_SOURCES,
  POI_STATUSES,
  SUBMITTER_ROLES,
  TRI_STATES,
  WHEELCHAIR_VALUES,
} from '../lib/types';
import { randomId, safeUrl } from '../lib/dom';

// ───────────────────────────────────────────────────────────────────────────────
// Schema
// ───────────────────────────────────────────────────────────────────────────────

/** ArcGIS field types used by the Baghdad_POI layer. */
export type ArcGISFieldType =
  | 'esriFieldTypeOID'
  | 'esriFieldTypeGlobalID'
  | 'esriFieldTypeString'
  | 'esriFieldTypeSmallInteger'
  | 'esriFieldTypeDate';

export interface CodedValueDomain {
  type: 'codedValue';
  name: string;
  codedValues: ReadonlyArray<{ name: string; code: string | number }>;
}

export interface RangeDomain {
  type: 'range';
  name: string;
  range: readonly [number, number];
}

/** One field of the `Baghdad_POI` hosted feature layer. */
export interface FieldDef {
  /** Field name (identical in ArcGIS, the GeoJSON seed and the demo store). */
  name: string;
  type: ArcGISFieldType;
  /** Maximum length (String fields only). */
  length?: number;
  alias: string;
  nullable: boolean;
  /** Personal or internal data: never rendered on public pages, removed by `stripPrivate()`. */
  isPrivate: boolean;
  /** Visible in the public view `Baghdad_POI_public` (query only, status = 'approved'). */
  publicView: boolean;
  /** Visible AND editable in the submit view `Baghdad_POI_submit` (add only). */
  submitView: boolean;
  /** Maintained by ArcGIS (object id, global id, editor tracking) — never written by the app. */
  system?: boolean;
  /** The app requires a value (validated before writing). */
  required?: boolean;
  domain?: CodedValueDomain | RangeDomain;
  defaultValue?: string | number;
  /** What the field holds (documentation, schema generation). */
  description: string;
}

const coded = (name: string, codes: ReadonlyArray<string | number>, labels?: readonly string[]): CodedValueDomain => ({
  type: 'codedValue',
  name,
  codedValues: codes.map((code, i) => ({ code, name: labels?.[i] ?? String(code) })),
});

/** Field definitions of the `Baghdad_POI` layer — the table to create in ArcGIS Online (ARCHITECTURE §4). */
export const FIELDS: readonly FieldDef[] = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID', alias: 'OBJECTID', nullable: false, isPrivate: false, publicView: true, submitView: false, system: true, description: 'System object id.' },
  { name: 'GlobalID', type: 'esriFieldTypeGlobalID', alias: 'GlobalID', nullable: false, isPrivate: false, publicView: true, submitView: false, system: true, description: 'System global id (needed for attachments).' },
  { name: 'poi_id', type: 'esriFieldTypeString', length: 40, alias: 'POI ID', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Stable app id: osm-node-123, form-1a2b3c4d.' },
  { name: 'name', type: 'esriFieldTypeString', length: 150, alias: 'Name', nullable: false, isPrivate: false, publicView: true, submitView: true, required: true, description: 'Display name (English/Latin when known).' },
  { name: 'name_ar', type: 'esriFieldTypeString', length: 150, alias: 'Name (Arabic)', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Arabic name.' },
  { name: 'category', type: 'esriFieldTypeString', length: 20, alias: 'Category', nullable: false, isPrivate: false, publicView: true, submitView: true, required: true, domain: coded('poi_category', CATEGORY_IDS), defaultValue: 'other', description: 'One of the 11 category ids.' },
  { name: 'subcategory', type: 'esriFieldTypeString', length: 80, alias: 'Type', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Human readable type, e.g. "Guest house", "Iraqi cuisine".' },
  { name: 'description', type: 'esriFieldTypeString', length: 2000, alias: 'Description', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Short description for visitors.' },
  { name: 'address', type: 'esriFieldTypeString', length: 255, alias: 'Address', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Street address.' },
  { name: 'district', type: 'esriFieldTypeString', length: 100, alias: 'District', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Neighbourhood / district name.' },
  { name: 'phone', type: 'esriFieldTypeString', length: 50, alias: 'Phone', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Public business phone.' },
  { name: 'email', type: 'esriFieldTypeString', length: 120, alias: 'Business e-mail', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'Public business e-mail (not the submitter’s).' },
  { name: 'website', type: 'esriFieldTypeString', length: 255, alias: 'Website', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'http(s) URL.' },
  { name: 'opening_hours', type: 'esriFieldTypeString', length: 255, alias: 'Opening hours', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'OSM opening_hours syntax or free text.' },
  { name: 'price_level', type: 'esriFieldTypeSmallInteger', alias: 'Price level', nullable: true, isPrivate: false, publicView: true, submitView: true, domain: coded('poi_price_level', [1, 2, 3, 4], ['$', '$$', '$$$', '$$$$']), description: '1 = $ (budget) … 4 = $$$$ (luxury).' },
  { name: 'stars', type: 'esriFieldTypeSmallInteger', alias: 'Hotel stars', nullable: true, isPrivate: false, publicView: true, submitView: true, domain: { type: 'range', name: 'poi_stars', range: [1, 5] }, description: 'Hotel star rating 1–5.' },
  { name: 'wifi', type: 'esriFieldTypeString', length: 10, alias: 'Wi-Fi', nullable: true, isPrivate: false, publicView: true, submitView: true, domain: coded('poi_tristate', TRI_STATES), description: 'yes / no / unknown.' },
  { name: 'wheelchair', type: 'esriFieldTypeString', length: 10, alias: 'Wheelchair access', nullable: true, isPrivate: false, publicView: true, submitView: true, domain: coded('poi_wheelchair', WHEELCHAIR_VALUES), description: 'yes / limited / no / unknown.' },
  { name: 'image_url', type: 'esriFieldTypeString', length: 500, alias: 'Photo URL', nullable: true, isPrivate: false, publicView: true, submitView: false, description: 'Main photo (Wikimedia/OSM/manual).' },
  { name: 'image_credit', type: 'esriFieldTypeString', length: 255, alias: 'Photo credit', nullable: true, isPrivate: false, publicView: true, submitView: false, description: 'Attribution text for image_url.' },
  { name: 'wikipedia_url', type: 'esriFieldTypeString', length: 255, alias: 'Wikipedia', nullable: true, isPrivate: false, publicView: true, submitView: false, description: 'Wikipedia article URL.' },
  { name: 'source', type: 'esriFieldTypeString', length: 10, alias: 'Source', nullable: true, isPrivate: false, publicView: true, submitView: true, domain: coded('poi_source', POI_SOURCES), description: 'osm / form / manual.' },
  { name: 'osm_id', type: 'esriFieldTypeString', length: 30, alias: 'OSM ID', nullable: true, isPrivate: false, publicView: true, submitView: false, description: 'e.g. node/123456.' },
  { name: 'status', type: 'esriFieldTypeString', length: 10, alias: 'Review status', nullable: true, isPrivate: false, publicView: true, submitView: false, domain: coded('poi_status', POI_STATUSES), defaultValue: 'pending', description: 'pending / approved / rejected; NULL means pending. Only "approved" is public.' },
  { name: 'submitted_at', type: 'esriFieldTypeDate', alias: 'Submitted at', nullable: true, isPrivate: false, publicView: true, submitView: true, description: 'When the proposal was sent.' },
  { name: 'reviewed_at', type: 'esriFieldTypeDate', alias: 'Reviewed at', nullable: true, isPrivate: false, publicView: true, submitView: false, description: 'When the manager last changed the status.' },
  { name: 'reviewed_by', type: 'esriFieldTypeString', length: 100, alias: 'Reviewed by', nullable: true, isPrivate: true, publicView: false, submitView: false, description: 'Manager username (PRIVATE).' },
  { name: 'review_note', type: 'esriFieldTypeString', length: 1000, alias: 'Review note', nullable: true, isPrivate: true, publicView: false, submitView: false, description: 'Rejection reason / internal note (PRIVATE).' },
  { name: 'submitter_name', type: 'esriFieldTypeString', length: 100, alias: 'Submitted by', nullable: true, isPrivate: true, publicView: false, submitView: true, description: 'Name of the person who proposed the place (PRIVATE).' },
  { name: 'submitter_email', type: 'esriFieldTypeString', length: 120, alias: 'Submitter e-mail', nullable: true, isPrivate: true, publicView: false, submitView: true, description: 'Contact e-mail of the submitter (PRIVATE).' },
  { name: 'submitter_phone', type: 'esriFieldTypeString', length: 50, alias: 'Submitter phone', nullable: true, isPrivate: true, publicView: false, submitView: true, description: 'Contact phone of the submitter (PRIVATE).' },
  { name: 'submitter_role', type: 'esriFieldTypeString', length: 20, alias: 'Relationship to place', nullable: true, isPrivate: true, publicView: false, submitView: true, domain: coded('poi_submitter_role', SUBMITTER_ROLES), description: 'owner / manager / employee / visitor / other (PRIVATE).' },
  { name: 'consent', type: 'esriFieldTypeSmallInteger', alias: 'Consent given', nullable: true, isPrivate: true, publicView: false, submitView: true, domain: coded('poi_consent', [0, 1], ['No', 'Yes']), description: '1 = the submitter accepted the terms (PRIVATE).' },
  { name: 'CreationDate', type: 'esriFieldTypeDate', alias: 'CreationDate', nullable: true, isPrivate: false, publicView: true, submitView: false, system: true, description: 'Editor tracking: created at.' },
  { name: 'Creator', type: 'esriFieldTypeString', length: 128, alias: 'Creator', nullable: true, isPrivate: true, publicView: false, submitView: false, system: true, description: 'Editor tracking: created by.' },
  { name: 'EditDate', type: 'esriFieldTypeDate', alias: 'EditDate', nullable: true, isPrivate: false, publicView: true, submitView: false, system: true, description: 'Editor tracking: last edit (→ Poi.updatedAt).' },
  { name: 'Editor', type: 'esriFieldTypeString', length: 128, alias: 'Editor', nullable: true, isPrivate: true, publicView: false, submitView: false, system: true, description: 'Editor tracking: last edited by.' },
];

export const FIELD_BY_NAME: Readonly<Record<string, FieldDef>> = Object.fromEntries(FIELDS.map((f) => [f.name, f]));

/** Names of the PRIVATE storage fields (never public). */
export const PRIVATE_FIELD_NAMES: readonly string[] = FIELDS.filter((f) => f.isPrivate).map((f) => f.name);

/** `Poi` keys that hold private data (removed by `stripPrivate`). */
export const PRIVATE_POI_KEYS = ['submitter', 'reviewNote', 'reviewedBy'] as const;

/**
 * The layer's fields as ArcGIS REST JSON (`createService` / `addToDefinition` "fields"),
 * so a schema file or setup script can be generated from this single definition.
 */
export function toArcGISFieldDefinitions(): Array<Record<string, unknown>> {
  return FIELDS.filter((f) => !f.system || f.type === 'esriFieldTypeOID' || f.type === 'esriFieldTypeGlobalID').map((f) => {
    const out: Record<string, unknown> = {
      name: f.name,
      type: f.type,
      alias: f.alias,
      nullable: f.nullable,
      editable: !f.system,
    };
    if (f.length) out.length = f.length;
    if (f.domain) out.domain = f.domain;
    if (f.defaultValue !== undefined) out.defaultValue = f.defaultValue;
    return out;
  });
}

// ───────────────────────────────────────────────────────────────────────────────
// Ids & references
// ───────────────────────────────────────────────────────────────────────────────

/** New app id for a form submission: `form-<8 hex>`; regenerated while `taken(id)` is true. */
export function newFormId(taken: (id: string) => boolean = () => false): string {
  for (let i = 0; i < 20; i++) {
    const id = `form-${randomId(4)}`;
    if (!taken(id)) return id;
  }
  return `form-${randomId(8)}`;
}

/**
 * Short human-friendly reference for an app id, shown to the submitter and searchable in the
 * manager: `form-7f3a21c9` → `SB-7F3A-21C9`, `oid-42` → `SB-OID-42`.
 */
export function referenceForId(id: string): string {
  const form = /^form-([0-9a-f]{8})$/i.exec(id);
  if (form) {
    const hex = form[1]!.toUpperCase();
    return `SB-${hex.slice(0, 4)}-${hex.slice(4)}`;
  }
  const oid = /^oid-(\d+)$/.exec(id);
  if (oid) return `SB-OID-${oid[1]}`;
  return `SB-${id.replace(/[^a-z0-9]+/gi, '-').toUpperCase()}`;
}

// ───────────────────────────────────────────────────────────────────────────────
// Value coercion (shared by the mapping functions below)
// ───────────────────────────────────────────────────────────────────────────────

/** Plain attribute record (ArcGIS attributes / GeoJSON properties). */
export type Attributes = Record<string, string | number | null>;

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Case-insensitive attribute reader (hand-made layers sometimes use "Name" instead of "name"). */
function attributeReader(attrs: Readonly<Record<string, unknown>>): (key: string) => unknown {
  let lower: Map<string, unknown> | undefined;
  return (key) => {
    if (hasOwn(attrs, key)) return attrs[key];
    lower ??= new Map(Object.keys(attrs).map((k) => [k.toLowerCase(), attrs[k]]));
    return lower.get(key.toLowerCase());
  };
}

function toStr(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const s = v.trim();
    return s ? s : undefined;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
}

function toNum(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const m = /^[-+]?\d+(?:[.,]\d+)?/.exec(v.trim());
    if (!m) return undefined;
    const n = Number(m[0].replace(',', '.'));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function toInt(v: unknown, min: number, max: number): number | undefined {
  const n = toNum(v);
  if (n === undefined) return undefined;
  const r = Math.round(n);
  return r >= min && r <= max ? r : undefined;
}

function toPriceLevel(v: unknown): PriceLevel | undefined {
  if (typeof v === 'string' && /^\s*\${1,4}\s*$/.test(v)) return v.trim().length as PriceLevel;
  return toInt(v, 1, 4) as PriceLevel | undefined;
}

/**
 * Date → epoch ms. Accepts epoch ms, epoch seconds (< 1e11), numeric strings, ISO strings and
 * Date objects. Non-positive or unparsable values → undefined.
 */
export function toEpochMs(v: unknown): number | undefined {
  let t: number | undefined;
  if (v instanceof Date) t = v.getTime();
  else if (typeof v === 'number') t = Math.abs(v) < 1e11 ? v * 1000 : v;
  else if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return undefined;
    t = /^-?\d+(\.\d+)?$/.test(s) ? toEpochMs(Number(s)) : Date.parse(s);
  }
  return t !== undefined && Number.isFinite(t) && t > 0 ? Math.round(t) : undefined;
}

function fold(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function toEnum<T extends string>(v: unknown, allowed: readonly T[], synonyms: Readonly<Record<string, T>> = {}): T | undefined {
  const s = toStr(v);
  if (!s) return undefined;
  const k = fold(s);
  if ((allowed as readonly string[]).includes(k)) return k as T;
  return synonyms[k];
}

const WIFI_SYNONYMS: Record<string, TriState> = { true: 'yes', '1': 'yes', y: 'yes', wlan: 'yes', wifi: 'yes', free: 'yes', customers: 'yes', false: 'no', '0': 'no', n: 'no', none: 'no' };
const WHEELCHAIR_SYNONYMS: Record<string, Wheelchair> = { designated: 'yes', true: 'yes', '1': 'yes', false: 'no', '0': 'no' };

function toBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : undefined;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['1', 'true', 'yes', 'y'].includes(s)) return true;
    if (['0', 'false', 'no', 'n'].includes(s)) return false;
  }
  return undefined;
}

/** Accepted coordinate inputs: GeoJSON `[lon, lat]`, ArcGIS `{x, y}` (WGS84) or `{lon, lat}`. */
export type LonLatInput =
  | readonly [number, number]
  | readonly number[]
  | { readonly x: number; readonly y: number }
  | { readonly lon: number; readonly lat: number };

function readLonLat(input: LonLatInput | null | undefined): [number, number] | null {
  if (!input) return null;
  let lon: unknown;
  let lat: unknown;
  if (Array.isArray(input)) [lon, lat] = input as readonly unknown[];
  else if ('x' in input) ({ x: lon, y: lat } = input);
  else if ('lon' in input) ({ lon, lat } = input);
  const x = typeof lon === 'string' ? Number(lon) : lon;
  const y = typeof lat === 'string' ? Number(lat) : lat;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (Math.abs(x) > 180 || Math.abs(y) > 90) return null;
  return [x, y];
}

// ───────────────────────────────────────────────────────────────────────────────
// Storage record → Poi
// ───────────────────────────────────────────────────────────────────────────────

export interface FromAttributesOptions {
  /** Include PRIVATE fields (submitter_*, consent, review_note, reviewed_by). Manager only. */
  includePrivate?: boolean;
  /** Object-id field name from the layer metadata. Default "OBJECTID". */
  objectIdField?: string;
}

/**
 * Convert a storage record (ArcGIS attributes or GeoJSON seed properties) into a `Poi`.
 *
 * Robust by design: strings are trimmed ('' → undefined), unknown categories become 'other',
 * NULL/unknown status becomes 'pending' (never public by accident), numbers are coerced and
 * range-checked, dates become epoch ms, and private fields are only included with
 * `opts.includePrivate`. The id is `poi_id`, falling back to `oid-<OBJECTID>`.
 *
 * @param lonLat WGS84 coordinates (`[lon, lat]`, `{x, y}` or `{lon, lat}`).
 * @returns null when the record has no usable location or no identity.
 */
export function poiFromAttributes(
  attrs: Readonly<Record<string, unknown>> | null | undefined,
  lonLat: LonLatInput | null | undefined,
  opts: FromAttributesOptions = {},
): Poi | null {
  if (!attrs || typeof attrs !== 'object') return null;
  const coords = readLonLat(lonLat);
  if (!coords) return null;
  const get = attributeReader(attrs);

  const objectId = toInt(get(opts.objectIdField ?? 'OBJECTID'), 0, Number.MAX_SAFE_INTEGER);
  const poiId = toStr(get('poi_id'));
  const id = poiId ?? (objectId !== undefined ? `oid-${objectId}` : undefined);
  if (!id) return null;

  const osmId = toStr(get('osm_id'));
  const source: PoiSource =
    toEnum(get('source'), POI_SOURCES) ??
    (osmId || id.startsWith('osm-') ? 'osm' : id.startsWith('form-') ? 'form' : 'manual');
  const category: CategoryId = toEnum(get('category'), CATEGORY_IDS) ?? 'other';

  const poi: Poi = {
    id,
    lon: coords[0],
    lat: coords[1],
    name: toStr(get('name')) ?? toStr(get('name_ar')) ?? 'Unnamed place',
    category,
    source,
    status: toEnum(get('status'), POI_STATUSES) ?? 'pending',
  };
  const set = <K extends keyof Poi>(key: K, value: Poi[K] | undefined) => {
    if (value !== undefined) poi[key] = value;
  };
  set('objectId', objectId);
  set('nameAr', toStr(get('name_ar')));
  set('subcategory', toStr(get('subcategory')));
  set('description', toStr(get('description')));
  set('address', toStr(get('address')));
  set('district', toStr(get('district')));
  set('phone', toStr(get('phone')));
  set('email', toStr(get('email')));
  set('website', toStr(get('website')));
  set('openingHours', toStr(get('opening_hours')));
  set('priceLevel', toPriceLevel(get('price_level')));
  set('stars', toInt(get('stars'), 1, 5));
  set('wifi', toEnum(get('wifi'), TRI_STATES, WIFI_SYNONYMS));
  set('wheelchair', toEnum(get('wheelchair'), WHEELCHAIR_VALUES, WHEELCHAIR_SYNONYMS));
  set('imageUrl', toStr(get('image_url')));
  set('imageCredit', toStr(get('image_credit')));
  set('wikipediaUrl', toStr(get('wikipedia_url')));
  set('osmId', osmId);
  set('submittedAt', toEpochMs(get('submitted_at')));
  set('reviewedAt', toEpochMs(get('reviewed_at')));
  set('updatedAt', toEpochMs(get('EditDate')));

  if (opts.includePrivate) {
    set('reviewedBy', toStr(get('reviewed_by')));
    set('reviewNote', toStr(get('review_note')));
    const submitter: SubmitterInfo = {};
    const name = toStr(get('submitter_name'));
    const email = toStr(get('submitter_email'));
    const phone = toStr(get('submitter_phone'));
    const role = toEnum(get('submitter_role'), SUBMITTER_ROLES) ?? (toStr(get('submitter_role')) ? 'other' : undefined);
    const consent = toBool(get('consent'));
    if (name !== undefined) submitter.name = name;
    if (email !== undefined) submitter.email = email;
    if (phone !== undefined) submitter.phone = phone;
    if (role !== undefined) submitter.role = role;
    if (consent !== undefined) submitter.consent = consent;
    if (Object.keys(submitter).length) poi.submitter = submitter;
  }
  return poi;
}

/** Copy of `poi` without private fields (submitter, reviewNote, reviewedBy). Never mutates. */
export function stripPrivate(poi: Poi): Poi {
  const { submitter: _submitter, reviewNote: _reviewNote, reviewedBy: _reviewedBy, ...rest } = poi;
  return rest;
}

// ───────────────────────────────────────────────────────────────────────────────
// Poi / submission → storage record
// ───────────────────────────────────────────────────────────────────────────────

const MULTILINE_FIELDS = new Set(['description', 'review_note', 'opening_hours']);
// C0/C1 control characters except TAB and LF.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** Cut to `max` UTF-16 units without splitting a surrogate pair. */
function truncate(s: string, max: number | undefined): string {
  if (!max || s.length <= max) return s;
  let out = s.slice(0, max);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out.trimEnd();
}

/** Normalize text for a String field: strip control chars, single-line unless multi-line, trim, truncate. */
export function cleanText(value: unknown, field: string): string | undefined {
  if (value === null || value === undefined) return undefined;
  let s = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value : '';
  s = s.replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '');
  s = MULTILINE_FIELDS.has(field) ? s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  return s ? truncate(s, FIELD_BY_NAME[field]?.length) : undefined;
}

/** http(s) URL normalized by `safeUrl`, or undefined (unsafe protocols are dropped). */
function cleanWebUrl(value: unknown, field: string): string | undefined {
  const text = cleanText(value, field);
  if (!text) return undefined;
  const url = safeUrl(text);
  return url && /^https?:/i.test(url) && url.length <= (FIELD_BY_NAME[field]?.length ?? Infinity) ? url : undefined;
}

/** Drop `undefined` entries (null is kept: it clears a field). */
function compact(o: Record<string, string | number | null | undefined>): Attributes {
  const out: Attributes = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out;
}

export interface SubmissionIds {
  /** New app id (`form-<hex>`). */
  poiId: string;
  /** Epoch ms. */
  submittedAt: number;
}

/**
 * Storage attributes for a new public submission: source 'form', status 'pending', consent 1.
 * Strings are cleaned and truncated to the field lengths, invalid optional values are omitted.
 * (Callers that write to a view must still drop fields the view does not expose — see arcgis.ts.)
 */
export function attributesFromSubmission(sub: PoiSubmission, ids: SubmissionIds): Attributes {
  return compact({
    poi_id: ids.poiId,
    name: cleanText(sub.name, 'name'),
    name_ar: cleanText(sub.nameAr, 'name_ar'),
    category: toEnum(sub.category, CATEGORY_IDS) ?? 'other',
    subcategory: cleanText(sub.subcategory, 'subcategory'),
    description: cleanText(sub.description, 'description'),
    address: cleanText(sub.address, 'address'),
    district: cleanText(sub.district, 'district'),
    phone: cleanText(sub.phone, 'phone'),
    email: cleanText(sub.email, 'email'),
    website: cleanWebUrl(sub.website, 'website'),
    opening_hours: cleanText(sub.openingHours, 'opening_hours'),
    price_level: toPriceLevel(sub.priceLevel),
    stars: toInt(sub.stars, 1, 5),
    wifi: toEnum(sub.wifi, TRI_STATES),
    wheelchair: toEnum(sub.wheelchair, WHEELCHAIR_VALUES),
    source: 'form',
    status: 'pending',
    submitted_at: ids.submittedAt,
    submitter_name: cleanText(sub.submitter?.name, 'submitter_name'),
    submitter_email: cleanText(sub.submitter?.email, 'submitter_email'),
    submitter_phone: cleanText(sub.submitter?.phone, 'submitter_phone'),
    submitter_role: sub.submitter?.role ? (toEnum(sub.submitter.role, SUBMITTER_ROLES) ?? 'other') : undefined,
    consent: sub.consent === true ? 1 : 0,
  });
}

/** `PoiPatch` that may also carry `null` to clear a field (empty strings clear too). */
export type PoiPatchInput = { [K in keyof PoiPatch]?: PoiPatch[K] | null };

/**
 * Storage attributes for a manager edit. Only keys present in the patch are returned
 * (undefined = unchanged); `''` or `null` clears a field (→ null). Strings are cleaned and
 * truncated, booleans become 0/1, enums are validated (invalid → omitted, category → 'other').
 * `lon`/`lat` are NOT included — geometry is handled by the services.
 */
export function attributesFromPatch(patch: PoiPatchInput): Attributes {
  const out: Record<string, string | number | null | undefined> = {};
  const has = (k: keyof PoiPatchInput) => hasOwn(patch, k) && patch[k] !== undefined;
  const isEmpty = (v: unknown) => v === null || (typeof v === 'string' && v.trim() === '');
  const text = (k: keyof PoiPatchInput, field: string) => {
    if (has(k)) out[field] = isEmpty(patch[k]) ? null : (cleanText(patch[k], field) ?? null);
  };
  const url = (k: keyof PoiPatchInput, field: string) => {
    if (has(k)) out[field] = isEmpty(patch[k]) ? null : cleanWebUrl(patch[k], field);
  };

  text('name', 'name');
  text('nameAr', 'name_ar');
  if (has('category')) out.category = toEnum(patch.category, CATEGORY_IDS) ?? 'other';
  text('subcategory', 'subcategory');
  text('description', 'description');
  text('address', 'address');
  text('district', 'district');
  text('phone', 'phone');
  text('email', 'email');
  url('website', 'website');
  text('openingHours', 'opening_hours');
  if (has('priceLevel')) out.price_level = isEmpty(patch.priceLevel) ? null : toPriceLevel(patch.priceLevel);
  if (has('stars')) out.stars = isEmpty(patch.stars) ? null : toInt(patch.stars, 1, 5);
  if (has('wifi')) out.wifi = isEmpty(patch.wifi) ? null : toEnum(patch.wifi, TRI_STATES);
  if (has('wheelchair')) out.wheelchair = isEmpty(patch.wheelchair) ? null : toEnum(patch.wheelchair, WHEELCHAIR_VALUES);
  url('imageUrl', 'image_url');
  text('imageCredit', 'image_credit');
  url('wikipediaUrl', 'wikipedia_url');
  if (has('status')) out.status = patch.status === null ? 'pending' : toEnum(patch.status, POI_STATUSES);
  if (has('reviewedAt')) out.reviewed_at = isEmpty(patch.reviewedAt) ? null : toEpochMs(patch.reviewedAt);
  text('reviewedBy', 'reviewed_by');
  text('reviewNote', 'review_note');

  if (has('submitter')) {
    const s = patch.submitter;
    if (s === null) {
      Object.assign(out, { submitter_name: null, submitter_email: null, submitter_phone: null, submitter_role: null, consent: null });
    } else if (s) {
      const sub = s as { [K in keyof SubmitterInfo]?: SubmitterInfo[K] | null };
      const subText = (k: 'name' | 'email' | 'phone', field: string) => {
        if (hasOwn(sub, k) && sub[k] !== undefined) out[field] = isEmpty(sub[k]) ? null : (cleanText(sub[k], field) ?? null);
      };
      subText('name', 'submitter_name');
      subText('email', 'submitter_email');
      subText('phone', 'submitter_phone');
      if (sub.role !== undefined) out.submitter_role = isEmpty(sub.role) ? null : (toEnum(sub.role, SUBMITTER_ROLES) ?? ('other' as SubmitterRole));
      if (sub.consent !== undefined) out.consent = sub.consent === null ? null : sub.consent ? 1 : 0;
    }
  }
  return compact(out);
}

/** Status helper shared by the services: does this record count as public? */
export function isPublicStatus(status: PoiStatus | undefined): boolean {
  return status === 'approved';
}
