/**
 * Data-service contracts. Two implementations live next to this file:
 *   - local.ts  : DEMO mode — OpenStreetMap seed (public/data/baghdad-pois.geojson) + browser storage
 *   - arcgis.ts : ARCGIS mode — ArcGIS Online hosted feature layer + views (see docs/ARCGIS_SETUP.md)
 * Pages obtain instances through src/data/index.ts and never import an implementation directly.
 */
import type { Poi, PoiPatch, PoiPhoto, PoiStatus, PoiSubmission, SubmissionReceipt } from '../lib/types';
import type { DataMode } from '../lib/config';
import type { ManagerSession } from '../auth/types';

/** Anonymous capabilities: used by the public map, the hub and the submission form. */
export interface PublicDataService {
  readonly mode: DataMode;
  /** Approved POIs only, without private fields. */
  listPublicPois(): Promise<Poi[]>;
  /** Create a proposal. Stored with status 'pending' and source 'form' — never public until approved. */
  submitPoi(input: PoiSubmission): Promise<SubmissionReceipt>;
  /** Photos for an approved POI (image_url first, then uploaded photos). */
  getPhotos(poi: Poi): Promise<PoiPhoto[]>;
  /** Notified when data may have changed (other tab in demo mode, polling in ArcGIS mode). Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
  /** False when the form cannot submit (e.g. ArcGIS mode without ARCGIS_SUBMIT_LAYER_URL). */
  canSubmit(): boolean;
}

/** Authenticated capabilities for the manager console. */
export interface ManagerDataService {
  readonly mode: DataMode;
  readonly session: ManagerSession;
  /** Every POI in every status, including private submitter fields. */
  listAllPois(): Promise<Poi[]>;
  /** Approve (publish), reject or move back to pending. Records reviewer + time (+ optional note). */
  setStatus(id: string, status: PoiStatus, note?: string): Promise<Poi>;
  /** Edit attributes (and optionally location via lon/lat). Returns the updated POI. */
  updatePoi(id: string, patch: PoiPatch): Promise<Poi>;
  /** Permanently delete a POI. */
  deletePoi(id: string): Promise<void>;
  /** All photos incl. photos attached to pending submissions. */
  getPhotos(poi: Poi): Promise<PoiPhoto[]>;
  subscribe(listener: () => void): () => void;
}

/** Error with a user-presentable message. */
export class DataServiceError extends Error {
  constructor(
    message: string,
    readonly code: 'network' | 'auth' | 'forbidden' | 'not-found' | 'validation' | 'config' | 'server' | 'quota',
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'DataServiceError';
  }
}
