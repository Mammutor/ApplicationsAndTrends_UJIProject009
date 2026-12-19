/**
 * Domain model shared by every page and data provider.
 *
 * Storage format (ArcGIS feature attributes AND the GeoJSON seed's feature properties)
 * uses snake_case field names — see docs/ARCHITECTURE.md §4 and src/data/mapping.ts.
 * In the app we always work with the camelCase `Poi` object below.
 */

export const CATEGORY_IDS = [
  'hotel',
  'hostel',
  'cafe',
  'restaurant',
  'museum',
  'heritage',
  'religious',
  'park',
  'shopping',
  'attraction',
  'other',
] as const;
export type CategoryId = (typeof CATEGORY_IDS)[number];

/** Review workflow. `pending` = waiting for the manager (also used when the stored value is NULL). */
export const POI_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type PoiStatus = (typeof POI_STATUSES)[number];

/** Where a record came from. */
export const POI_SOURCES = ['osm', 'form', 'manual'] as const;
export type PoiSource = (typeof POI_SOURCES)[number];

export const TRI_STATES = ['yes', 'no', 'unknown'] as const;
export type TriState = (typeof TRI_STATES)[number];

export const WHEELCHAIR_VALUES = ['yes', 'limited', 'no', 'unknown'] as const;
export type Wheelchair = (typeof WHEELCHAIR_VALUES)[number];

export const SUBMITTER_ROLES = ['owner', 'manager', 'employee', 'visitor', 'other'] as const;
export type SubmitterRole = (typeof SUBMITTER_ROLES)[number];

/** 1 = $ (budget) … 4 = $$$$ (luxury). */
export type PriceLevel = 1 | 2 | 3 | 4;

/** Private contact details of the person who proposed a place. Never shown publicly. */
export interface SubmitterInfo {
  name?: string;
  email?: string;
  phone?: string;
  role?: SubmitterRole;
  consent?: boolean;
}

/** A point of interest as used throughout the UI. */
export interface Poi {
  /** Stable, URL-safe app id: `osm-node-123`, `form-1a2b3c4d`, or `oid-42` (ArcGIS fallback). */
  id: string;
  /** ArcGIS OBJECTID (only when backed by ArcGIS). */
  objectId?: number;
  lon: number;
  lat: number;

  /** Display name (English/Latin when known, else the local name). */
  name: string;
  /** Arabic name, rendered with dir="rtl" lang="ar". */
  nameAr?: string;
  category: CategoryId;
  /** Human readable type, e.g. "Guest house", "Iraqi cuisine", "Shisha café". */
  subcategory?: string;
  description?: string;

  address?: string;
  district?: string;
  phone?: string;
  /** Public business e-mail (NOT the submitter's private e-mail). */
  email?: string;
  website?: string;
  /** OSM opening_hours syntax or free text. */
  openingHours?: string;
  priceLevel?: PriceLevel;
  /** Hotel star rating 1–5. */
  stars?: number;
  wifi?: TriState;
  wheelchair?: Wheelchair;

  imageUrl?: string;
  imageCredit?: string;
  wikipediaUrl?: string;

  source: PoiSource;
  /** e.g. "node/123456" */
  osmId?: string;
  status: PoiStatus;

  submittedAt?: number;
  reviewedAt?: number;
  reviewedBy?: string;
  /** Last edit time (editor tracking / local store). */
  updatedAt?: number;

  /** PRIVATE — present only in manager queries. */
  submitter?: SubmitterInfo;
  /** PRIVATE — manager's internal note / rejection reason. */
  reviewNote?: string;
}

/** A photo to show for a POI. */
export interface PoiPhoto {
  url: string;
  credit?: string;
  /** `image_url` field (OSM/Wikimedia/manual) or an uploaded ArcGIS attachment / local photo. */
  kind: 'image' | 'attachment';
}

/** What the public form sends. Always stored with status 'pending' and source 'form'. */
export interface PoiSubmission {
  name: string;
  nameAr?: string;
  category: CategoryId;
  subcategory?: string;
  description?: string;
  lon: number;
  lat: number;
  address?: string;
  district?: string;
  phone?: string;
  email?: string;
  website?: string;
  openingHours?: string;
  priceLevel?: PriceLevel;
  stars?: number;
  wifi?: TriState;
  wheelchair?: Wheelchair;
  submitter: {
    name: string;
    email: string;
    phone?: string;
    role: SubmitterRole;
  };
  /** The submitter accepted the terms (required by the form). */
  consent: true;
  /** Optional photo, already resized/compressed by the form (JPEG/WebP, ≤ ~1 MB). */
  photo?: Blob;
}

export interface SubmissionReceipt {
  /** The new POI's app id. */
  id: string;
  /** Short human-friendly reference shown to the submitter, e.g. "SB-7F3A-21C9". */
  reference: string;
  photoUploaded: boolean;
  /** Non-fatal problems, e.g. "Photo could not be uploaded". */
  warnings: string[];
}

/** Editable fields for the manager. */
export type PoiPatch = Partial<
  Omit<Poi, 'id' | 'objectId' | 'source' | 'osmId' | 'submittedAt' | 'updatedAt'>
>;

export const BAGHDAD_CENTER: [number, number] = [44.3661, 33.3152];
/** [west, south, east, north] — the area our POIs cover (Baghdad urban area). */
export const BAGHDAD_BBOX: [number, number, number, number] = [44.22, 33.2, 44.58, 33.47];
/** Looser bounds used to validate submissions and limit panning (≈ Baghdad Governorate). */
export const BAGHDAD_MAX_BOUNDS: [number, number, number, number] = [43.85, 32.85, 44.95, 33.85];

export function isInBaghdad(lon: number, lat: number): boolean {
  const [w, s, e, n] = BAGHDAD_MAX_BOUNDS;
  return Number.isFinite(lon) && Number.isFinite(lat) && lon >= w && lon <= e && lat >= s && lat <= n;
}
