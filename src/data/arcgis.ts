/**
 * ARCGIS mode data services (ArcGIS Online hosted feature layer + views, ARCHITECTURE §4).
 *
 *   public view  ARCGIS_PUBLIC_LAYER_URL  anonymous query (status = 'approved', no private fields)
 *   submit view  ARCGIS_SUBMIT_LAYER_URL  anonymous add only (status / review fields hidden)
 *   full layer   ARCGIS_POI_LAYER_URL     manager: query / update / delete with the user's token
 *
 * Everything goes through @esri/arcgis-rest-request / -feature-service (global fetch), and every
 * failure is translated into a `DataServiceError` with a message that can be shown as-is.
 */
import {
  type IAuthenticationManager,
  type IFeature,
  type IField,
  type IPoint,
  type ISpatialReference,
} from '@esri/arcgis-rest-request';
import {
  addAttachment,
  addFeatures,
  deleteFeatures,
  getAttachments,
  getLayer,
  queryAllFeatures,
  queryFeatures,
  updateFeatures,
  type IEditFeatureResult,
} from '@esri/arcgis-rest-feature-service';
import type { ManagerSession } from '../auth/types';
import type { ArcGISConfig } from '../lib/config';
import type { Poi, PoiPatch, PoiPhoto, PoiStatus, PoiSubmission, SubmissionReceipt } from '../lib/types';
import {
  attributesFromPatch,
  attributesFromSubmission,
  cleanText,
  newFormId,
  poiFromAttributes,
  referenceForId,
  stripPrivate,
  toEpochMs,
  type Attributes,
  type PoiPatchInput,
} from './mapping';
import { photoToUploadFile } from './photo';
import { DataServiceError, type ManagerDataService, type PublicDataService } from './service';
import { validatePatch, validateStatus, validateSubmission } from './validation';

// ───────────────────────────────────────────────────────────────────────────────
// Geometry
// ───────────────────────────────────────────────────────────────────────────────

const EARTH_RADIUS = 6378137;
const MAX_MERCATOR_LAT = 85.0511287798;
const WEB_MERCATOR_WKIDS = new Set([102100, 3857, 102113, 900913]);

/** WGS84 lon/lat → Web Mercator (EPSG:3857 / ESRI:102100) metres. */
export function lonLatToWebMercator(lon: number, lat: number): [number, number] {
  const phi = (Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat)) * Math.PI) / 180;
  return [((lon * Math.PI) / 180) * EARTH_RADIUS, Math.log(Math.tan(Math.PI / 4 + phi / 2)) * EARTH_RADIUS];
}

/** Web Mercator metres → WGS84 lon/lat. */
export function webMercatorToLonLat(x: number, y: number): [number, number] {
  return [((x / EARTH_RADIUS) * 180) / Math.PI, ((2 * Math.atan(Math.exp(y / EARTH_RADIUS)) - Math.PI / 2) * 180) / Math.PI];
}

/**
 * A point in the layer's spatial reference: Web Mercator layers get projected coordinates,
 * WGS84 layers lon/lat; any other SR gets lon/lat tagged as 4326 so the server projects it.
 */
export function toLayerGeometry(lon: number, lat: number, sr?: ISpatialReference): IPoint {
  const wkid = sr?.latestWkid ?? sr?.wkid;
  if (wkid !== undefined && WEB_MERCATOR_WKIDS.has(wkid)) {
    const [x, y] = lonLatToWebMercator(lon, lat);
    return { x, y, spatialReference: { wkid: sr?.wkid ?? 102100, latestWkid: sr?.latestWkid ?? 3857 } };
  }
  return { x: lon, y: lat, spatialReference: { wkid: 4326 } };
}

// ───────────────────────────────────────────────────────────────────────────────
// Layer metadata
// ───────────────────────────────────────────────────────────────────────────────

/** What the services need to know about a layer (from `<url>?f=json`). */
export interface LayerMeta {
  url: string;
  name?: string;
  fields: IField[];
  /** lower-case field name → field */
  fieldByLower: Map<string, IField>;
  objectIdField: string;
  globalIdField?: string;
  hasAttachments: boolean;
  maxRecordCount: number;
  spatialReference?: ISpatialReference;
  /** lower-case capabilities, e.g. query, create, update, delete, editing */
  capabilities: Set<string>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function srOf(v: unknown): ISpatialReference | undefined {
  if (!isObj(v)) return undefined;
  const sr: ISpatialReference = {};
  if (typeof v.wkid === 'number') sr.wkid = v.wkid;
  if (typeof v.latestWkid === 'number') sr.latestWkid = v.latestWkid;
  if (typeof v.wkt === 'string') sr.wkt = v.wkt;
  return Object.keys(sr).length ? sr : undefined;
}

/** Parse layer JSON (exported for tests). */
export function parseLayerMeta(url: string, json: unknown): LayerMeta {
  if (!isObj(json) || !Array.isArray(json.fields)) {
    throw new DataServiceError(
      'The configured ArcGIS URL is not a feature layer. It should end with /FeatureServer/0.',
      'config',
    );
  }
  const fields = (json.fields as unknown[]).filter(
    (f): f is IField => isObj(f) && typeof f.name === 'string' && typeof f.type === 'string',
  );
  const extent = isObj(json.extent) ? json.extent : undefined;
  const maxRecordCount = typeof json.maxRecordCount === 'number' && json.maxRecordCount > 0 ? Math.floor(json.maxRecordCount) : 1000;
  return {
    url,
    name: str(json.name),
    fields,
    fieldByLower: new Map(fields.map((f) => [f.name.toLowerCase(), f])),
    objectIdField: str(json.objectIdField) ?? fields.find((f) => f.type === 'esriFieldTypeOID')?.name ?? 'OBJECTID',
    globalIdField: str(json.globalIdField) ?? fields.find((f) => f.type === 'esriFieldTypeGlobalID')?.name,
    hasAttachments: json.hasAttachments === true,
    maxRecordCount,
    spatialReference: srOf(extent?.spatialReference) ?? srOf(json.sourceSpatialReference) ?? srOf(json.spatialReference),
    capabilities: new Set(
      String(json.capabilities ?? '')
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean),
    ),
  };
}

/**
 * Keep only attributes whose field exists AND is editable in this layer/view (so a view that
 * hides `status` never receives it), using the layer's exact field names, coerced to the
 * field's type and truncated to its length.
 */
export function filterAttributes(attrs: Attributes, meta: LayerMeta): Attributes {
  const out: Attributes = {};
  for (const [key, value] of Object.entries(attrs)) {
    const field = meta.fieldByLower.get(key.toLowerCase());
    if (!field || field.editable === false) continue;
    if (field.type === 'esriFieldTypeOID' || field.type === 'esriFieldTypeGlobalID') continue;
    if (field.name.toLowerCase() === meta.objectIdField.toLowerCase()) continue;
    if (value === null) {
      out[field.name] = null;
      continue;
    }
    switch (field.type) {
      case 'esriFieldTypeString':
      case 'esriFieldTypeGUID': {
        let s = String(value);
        if (field.length && s.length > field.length) s = s.slice(0, field.length);
        out[field.name] = s;
        break;
      }
      case 'esriFieldTypeSmallInteger':
      case 'esriFieldTypeInteger': {
        const n = typeof value === 'number' ? value : Number.parseInt(value, 10);
        if (Number.isFinite(n)) out[field.name] = Math.round(n);
        break;
      }
      case 'esriFieldTypeDouble':
      case 'esriFieldTypeSingle': {
        const n = typeof value === 'number' ? value : Number(value);
        if (Number.isFinite(n)) out[field.name] = n;
        break;
      }
      case 'esriFieldTypeDate': {
        const t = toEpochMs(value);
        if (t !== undefined) out[field.name] = t;
        break;
      }
      default:
        break; // blob/geometry/raster/xml: never written by the app
    }
  }
  return out;
}

// ───────────────────────────────────────────────────────────────────────────────
// Errors
// ───────────────────────────────────────────────────────────────────────────────

type LayerKind = 'public' | 'submit' | 'poi';

const LAYER_LABEL: Record<LayerKind, string> = {
  public: 'public places layer',
  submit: 'submission layer',
  poi: 'POI layer',
};

interface ErrorInfo {
  name: string;
  status?: number;
  code?: number;
  message: string;
  details: string[];
}

function errorInfo(e: unknown): ErrorInfo {
  const err = (isObj(e) || e instanceof Error ? e : {}) as {
    name?: unknown;
    message?: unknown;
    originalMessage?: unknown;
    code?: unknown;
    response?: unknown;
  };
  const response = err.response;
  const body = isObj(response) && isObj(response.error) ? response.error : undefined;
  const codeStr = typeof err.code === 'string' ? err.code : undefined;
  let status: number | undefined;
  const http = codeStr ? /^HTTP (\d{3})/.exec(codeStr) : null;
  if (http) status = Number(http[1]);
  else if (response instanceof Response) status = response.status;
  let code: number | undefined;
  if (body && typeof body.code === 'number') code = body.code;
  else if (typeof err.code === 'number') code = err.code;
  else if (codeStr && /^\d{3}$/.test(codeStr)) code = Number(codeStr);
  const details = body && Array.isArray(body.details) ? body.details.filter((d): d is string => typeof d === 'string') : [];
  const message =
    (body && typeof body.message === 'string' ? body.message : undefined) ??
    (typeof err.originalMessage === 'string' ? err.originalMessage : undefined) ??
    (typeof err.message === 'string' ? err.message : '');
  return { name: typeof err.name === 'string' ? err.name : '', status, code, message, details };
}

function isNetworkFailure(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  if (e.name === 'AbortError') return true;
  return e.name === 'TypeError' && /fetch|network|load failed|cors|connection/i.test(e.message);
}

const short = (s: string) => (s.length > 200 ? `${s.slice(0, 197)}…` : s);

/** Translate any failure of an ArcGIS call into a user-presentable `DataServiceError`. */
export function toDataServiceError(e: unknown, layer: LayerKind, anonymous: boolean): DataServiceError {
  if (e instanceof DataServiceError) return e;
  const what = LAYER_LABEL[layer];
  if (isNetworkFailure(e)) {
    return new DataServiceError("Can't reach ArcGIS Online. Please check your internet connection and try again.", 'network', e);
  }
  const info = errorInfo(e);
  const code = info.code ?? info.status;
  const text = [info.message, ...info.details].join(' ');

  if (info.name === 'ArcGISAuthError' || info.name === 'ArcGISTokenRequestError' || code === 498 || code === 499) {
    return new DataServiceError(
      anonymous
        ? `The ${what} is not shared publicly, so it cannot be used without signing in. (ArcGIS Online: share the view with Everyone.)`
        : 'Your ArcGIS session has expired or is no longer valid. Please sign in again.',
      'auth',
      e,
    );
  }
  if (code === 403 || info.status === 403) {
    return new DataServiceError(
      anonymous
        ? `Access to the ${what} was denied. (ArcGIS Online: check the view's sharing and its allowed operations.)`
        : 'Your ArcGIS account has no access to the POI layer. Sign in with an account of the organization that owns it.',
      'forbidden',
      e,
    );
  }
  if (code === 429 || /credit|quota|rate limit|too many requests/i.test(text)) {
    return new DataServiceError(
      'ArcGIS Online is busy or the organization has run out of credits. Please try again later.',
      'quota',
      e,
    );
  }
  if (code === 404 || info.status === 404 || /invalid url|service not found|item does not exist|layer not found/i.test(text)) {
    return new DataServiceError(`The ${what} could not be found. Please check its URL in the configuration.`, 'config', e);
  }
  if (code === 400 || code === 409 || code === 413 || code === 422) {
    const detail = info.details.find((d) => d && d !== info.message) ?? info.message;
    return new DataServiceError(
      `ArcGIS rejected the data${detail ? ` (${short(detail)})` : ''}. Please check the entries and try again.`,
      'validation',
      e,
    );
  }
  if (code !== undefined && code >= 500) {
    return new DataServiceError(`ArcGIS Online had a problem (HTTP ${code}). Please try again in a moment.`, 'server', e);
  }
  return new DataServiceError('Something went wrong while talking to ArcGIS Online. Please try again.', 'server', e);
}

type EditAction = 'add' | 'update' | 'delete';

/** Verify one per-feature edit result (ArcGIS answers HTTP 200 even when an edit fails). */
function checkEditResult(result: IEditFeatureResult | undefined, action: EditAction, anonymous: boolean): IEditFeatureResult {
  if (!result) throw new DataServiceError('ArcGIS did not confirm the change. Please try again.', 'server');
  if (result.success !== false && !result.error) return result;
  const description = result.error?.description ?? '';
  if (/permission|not authori[sz]ed|not allowed|not permitted|denied/i.test(description)) {
    throw new DataServiceError(
      anonymous
        ? 'The submission layer does not accept new entries. (ArcGIS Online: allow "Add" on the submit view.)'
        : 'Your ArcGIS account is not allowed to edit the POI layer.',
      'forbidden',
      result.error,
    );
  }
  if (action !== 'add' && /not exist|not found|no feature|missing/i.test(description)) {
    throw new DataServiceError('This place no longer exists in ArcGIS. Another manager may have deleted it.', 'not-found', result.error);
  }
  throw new DataServiceError(
    `ArcGIS rejected the ${action === 'add' ? 'submission' : 'change'}${description ? ` (${short(description)})` : ''}.`,
    'validation',
    result.error,
  );
}

// ───────────────────────────────────────────────────────────────────────────────
// One layer endpoint (+ optional authentication)
// ───────────────────────────────────────────────────────────────────────────────

const NOT_FOUND = 'This place no longer exists in ArcGIS. Another manager may have deleted it.';

class LayerClient {
  private metaPromise: Promise<LayerMeta> | undefined;

  constructor(
    readonly url: string,
    readonly kind: LayerKind,
    private readonly auth?: () => IAuthenticationManager,
  ) {}

  get anonymous(): boolean {
    return !this.auth;
  }

  /** Request options: the user's authentication for the private layer, nothing for public views. */
  opts(): { authentication?: IAuthenticationManager } {
    return this.auth ? { authentication: this.auth() } : {};
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw toDataServiceError(e, this.kind, this.anonymous);
    }
  }

  /** Layer metadata (`GET <url>?f=json`), fetched once; a failure is retried next time. */
  meta(): Promise<LayerMeta> {
    if (!this.metaPromise) {
      const p = this.run(async () => parseLayerMeta(this.url, await getLayer({ url: this.url, httpMethod: 'GET', ...this.opts() })));
      this.metaPromise = p;
      p.catch(() => {
        if (this.metaPromise === p) this.metaPromise = undefined;
      });
    }
    return this.metaPromise;
  }

  /** All features in WGS84 (paged with `resultOffset` while `exceededTransferLimit`). */
  async queryAll(meta: LayerMeta): Promise<IFeature[]> {
    const res = await this.run(() =>
      queryAllFeatures({
        url: this.url,
        where: '1=1',
        outFields: '*',
        outSR: '4326',
        returnGeometry: true,
        orderByFields: `${meta.objectIdField} ASC`,
        params: { resultRecordCount: Math.min(meta.maxRecordCount, 2000) },
        ...this.opts(),
      }),
    );
    return Array.isArray(res?.features) ? res.features : [];
  }

  async queryByObjectId(oid: number): Promise<IFeature | undefined> {
    const res = await this.run(() =>
      queryFeatures({ url: this.url, objectIds: [oid], outFields: '*', outSR: '4326', returnGeometry: true, ...this.opts() }),
    );
    return 'features' in res && Array.isArray(res.features) ? res.features[0] : undefined;
  }

  async attachmentInfos(oid: number): Promise<Array<{ id: number; contentType?: string; name?: string }>> {
    const res = await this.run(() => getAttachments({ url: this.url, featureId: oid, ...this.opts() }));
    return (Array.isArray(res?.attachmentInfos) ? res.attachmentInfos : []).filter(
      (a) => isObj(a) && typeof a.id === 'number' && (!a.contentType || a.contentType.startsWith('image/')),
    );
  }
}

interface ToPoisOptions {
  includePrivate: boolean;
  /** Status to assume when the layer has no `status` field (public view that hides it). */
  assumeStatus?: PoiStatus;
}

/** Features → POIs. Skips records without a usable location; keeps ids unique (`oid-<n>` for duplicates). */
function featuresToPois(features: IFeature[], meta: LayerMeta, opts: ToPoisOptions): Poi[] {
  const pois: Poi[] = [];
  const seen = new Set<string>();
  const seenOids = new Set<number>();
  let skipped = 0;
  for (const f of features) {
    const attrs = isObj(f?.attributes) ? f.attributes : {};
    const g = isObj(f?.geometry) ? (f.geometry as { x?: unknown; y?: unknown }) : undefined;
    const lonLat = g && typeof g.x === 'number' && typeof g.y === 'number' ? ([g.x, g.y] as const) : null;
    const record = opts.assumeStatus && attrs.status === undefined ? { ...attrs, status: opts.assumeStatus } : attrs;
    const poi = poiFromAttributes(record, lonLat, { includePrivate: opts.includePrivate, objectIdField: meta.objectIdField });
    if (!poi) {
      skipped++;
      continue;
    }
    if (poi.objectId !== undefined) {
      if (seenOids.has(poi.objectId)) continue; // overlapping pages
      seenOids.add(poi.objectId);
    }
    if (seen.has(poi.id)) {
      if (poi.objectId === undefined) continue;
      poi.id = `oid-${poi.objectId}`;
      if (seen.has(poi.id)) continue;
    }
    seen.add(poi.id);
    pois.push(poi);
  }
  if (skipped) console.warn(`[salam-baghdad] ${skipped} ArcGIS record(s) without a valid location were skipped.`);
  return pois;
}

function imagePhotos(poi: Poi): PoiPhoto[] {
  if (!poi.imageUrl) return [];
  return [poi.imageCredit ? { url: poi.imageUrl, credit: poi.imageCredit, kind: 'image' } : { url: poi.imageUrl, kind: 'image' }];
}

function attachmentUrl(layerUrl: string, oid: number, attachmentId: number, token?: string): string {
  const url = `${layerUrl}/${oid}/attachments/${attachmentId}`;
  return token ? `${url}?token=${encodeURIComponent(token)}` : url;
}

/** Visibility-aware polling: pauses while the tab is hidden, catches up when it is shown again. */
export class Poller {
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private last = 0;

  constructor(private readonly intervalMs: number) {}

  subscribe(listener: () => void): () => void {
    if (!(this.intervalMs > 0)) return () => {}; // REFRESH_INTERVAL_SEC = 0 → off
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.start();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.stop();
    };
  }

  private hidden(): boolean {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  }

  private start(): void {
    this.last = Date.now();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);
    this.schedule(this.intervalMs);
  }

  private stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
  }

  private schedule(delay: number): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.hidden() || !this.listeners.size) return;
    this.timer = setTimeout(this.tick, Math.max(0, delay));
  }

  private readonly tick = (): void => {
    this.timer = undefined;
    if (this.hidden()) return;
    this.last = Date.now();
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (e) {
        console.error('[salam-baghdad] data listener failed', e);
      }
    }
    this.schedule(this.intervalMs);
  };

  private readonly onVisibility = (): void => {
    if (this.hidden()) {
      if (this.timer !== undefined) clearTimeout(this.timer);
      this.timer = undefined;
      return;
    }
    const elapsed = Date.now() - this.last;
    if (elapsed >= this.intervalMs) this.tick();
    else this.schedule(this.intervalMs - elapsed);
  };
}

export interface ArcGISServiceOptions {
  /** Polling interval for `subscribe` (seconds, 0 = off). */
  refreshIntervalSec?: number;
  /** Photo → upload file. Default: `photoToUploadFile` (≤ 1280 px JPEG). */
  preparePhoto?: (photo: Blob) => Promise<File>;
  /** Clock (tests). */
  now?: () => number;
}

const PHOTO_NOT_UPLOADED = 'Your place was submitted, but the photo could not be uploaded.';

// ───────────────────────────────────────────────────────────────────────────────
// Public service
// ───────────────────────────────────────────────────────────────────────────────

/** ARCGIS implementation of `PublicDataService` (anonymous; never sends a token). */
export class ArcGISPublicDataService implements PublicDataService {
  readonly mode = 'arcgis' as const;
  private readonly publicLayer: LayerClient | null;
  private readonly submitLayer: LayerClient | null;
  private readonly poller: Poller;
  private readonly preparePhoto: (photo: Blob) => Promise<File>;
  private readonly now: () => number;

  constructor(
    private readonly cfg: ArcGISConfig,
    options: ArcGISServiceOptions = {},
  ) {
    this.publicLayer = cfg.publicLayerUrl ? new LayerClient(cfg.publicLayerUrl, 'public') : null;
    this.submitLayer = cfg.submitLayerUrl ? new LayerClient(cfg.submitLayerUrl, 'submit') : null;
    this.poller = new Poller((options.refreshIntervalSec ?? 120) * 1000);
    this.preparePhoto = options.preparePhoto ?? ((photo) => photoToUploadFile(photo));
    this.now = options.now ?? Date.now;
  }

  /** Approved POIs from the public view (filtered again client-side, private fields stripped). */
  async listPublicPois(): Promise<Poi[]> {
    const layer = this.publicLayer;
    if (!layer) {
      throw new DataServiceError('The map has no data source: ARCGIS_PUBLIC_LAYER_URL is not configured.', 'config');
    }
    const meta = await layer.meta();
    const features = await layer.queryAll(meta);
    // A view that hides `status` is already filtered to approved rows by its definition query.
    const assumeStatus = meta.fieldByLower.has('status') ? undefined : 'approved';
    return featuresToPois(features, meta, { includePrivate: false, assumeStatus })
      .filter((p) => p.status === 'approved')
      .map(stripPrivate);
  }

  /** Add a proposal through the add-only submit view; the photo is attached best-effort. */
  async submitPoi(input: PoiSubmission): Promise<SubmissionReceipt> {
    const layer = this.submitLayer;
    if (!layer) {
      throw new DataServiceError('Submissions are not available right now: the submission layer is not configured.', 'config');
    }
    validateSubmission(input);
    const meta = await layer.meta();
    if (meta.capabilities.size && !meta.capabilities.has('create') && !meta.capabilities.has('editing')) {
      throw new DataServiceError(
        'The submission layer does not accept new entries. (ArcGIS Online: allow "Add" on the submit view.)',
        'config',
      );
    }

    const id = newFormId();
    const attributes = filterAttributes(attributesFromSubmission(input, { poiId: id, submittedAt: this.now() }), meta);
    if (!meta.fieldByLower.has('name')) {
      throw new DataServiceError('The submission layer has no "name" field. (See docs/ARCGIS_SETUP.md.)', 'config');
    }
    const geometry = toLayerGeometry(input.lon, input.lat, meta.spatialReference);
    const res = await layer.run(() => addFeatures({ url: layer.url, features: [{ geometry, attributes }], ...layer.opts() }));
    const result = checkEditResult(res?.addResults?.[0], 'add', true);

    const objectId = typeof result.objectId === 'number' ? result.objectId : undefined;
    const storedId = meta.fieldByLower.has('poi_id') || objectId === undefined ? id : `oid-${objectId}`;
    const warnings: string[] = [];
    let photoUploaded = false;
    if (input.photo) {
      if (!meta.hasAttachments) {
        warnings.push('Photo uploads are not enabled right now, so your place was submitted without the photo.');
      } else if (objectId === undefined) {
        warnings.push(PHOTO_NOT_UPLOADED);
      } else {
        try {
          const file = await this.preparePhoto(input.photo);
          const up = await layer.run(() => addAttachment({ url: layer.url, featureId: objectId, attachment: file, ...layer.opts() }));
          if (up?.addAttachmentResult?.success) photoUploaded = true;
          else warnings.push(PHOTO_NOT_UPLOADED);
        } catch (e) {
          console.warn('[salam-baghdad] photo upload failed', e);
          warnings.push(PHOTO_NOT_UPLOADED);
        }
      }
    }
    return { id: storedId, reference: referenceForId(storedId), photoUploaded, warnings };
  }

  /** image_url first, then the photos attached to the (approved) feature in the public view. */
  async getPhotos(poi: Poi): Promise<PoiPhoto[]> {
    if (poi.status !== 'approved') return [];
    const photos = imagePhotos(poi);
    const layer = this.publicLayer;
    if (!layer || poi.objectId === undefined) return photos;
    try {
      const meta = await layer.meta();
      if (!meta.hasAttachments) return photos;
      const oid = poi.objectId;
      for (const info of await layer.attachmentInfos(oid)) {
        photos.push({ url: attachmentUrl(layer.url, oid, info.id), kind: 'attachment' });
      }
    } catch (e) {
      console.warn('[salam-baghdad] could not load photos', e);
    }
    return photos;
  }

  /** Polls every REFRESH_INTERVAL_SEC while the tab is visible. */
  subscribe(listener: () => void): () => void {
    return this.poller.subscribe(listener);
  }

  canSubmit(): boolean {
    return Boolean(this.cfg.submitLayerUrl);
  }
}

// ───────────────────────────────────────────────────────────────────────────────
// Manager service
// ───────────────────────────────────────────────────────────────────────────────

/** ARCGIS implementation of `ManagerDataService` (full layer, signed-in user's token). */
export class ArcGISManagerDataService implements ManagerDataService {
  readonly mode = 'arcgis' as const;
  private readonly layer: LayerClient | null;
  private readonly poller: Poller;
  private readonly now: () => number;
  /** app id → OBJECTID (from the last listing / lookups). */
  private readonly idToOid = new Map<string, number>();
  /** app id → last known POI (copy), for "did the location change?" checks. */
  private readonly lastSeen = new Map<string, Poi>();

  constructor(
    readonly session: ManagerSession,
    cfg: ArcGISConfig,
    options: ArcGISServiceOptions = {},
  ) {
    this.layer = cfg.poiLayerUrl ? new LayerClient(cfg.poiLayerUrl, 'poi', () => this.authentication()) : null;
    this.poller = new Poller((options.refreshIntervalSec ?? 120) * 1000);
    this.now = options.now ?? Date.now;
  }

  private authentication(): IAuthenticationManager {
    const auth = this.session.authentication as Partial<IAuthenticationManager> | undefined;
    if (!auth || typeof auth.getToken !== 'function') {
      throw new DataServiceError('Please sign in with your ArcGIS account to manage places.', 'auth');
    }
    return auth as IAuthenticationManager;
  }

  private requireLayer(): LayerClient {
    if (!this.layer) {
      throw new DataServiceError('The manager console has no data source: ARCGIS_POI_LAYER_URL is not configured.', 'config');
    }
    return this.layer;
  }

  private reviewer(): string | null {
    return cleanText(this.session.username, 'reviewed_by') ?? null;
  }

  private remember(poi: Poi): void {
    if (poi.objectId !== undefined) this.idToOid.set(poi.id, poi.objectId);
    this.lastSeen.set(poi.id, { ...poi });
  }

  /** Every POI in every status, including private submitter fields. */
  async listAllPois(): Promise<Poi[]> {
    const layer = this.requireLayer();
    const meta = await layer.meta();
    const pois = featuresToPois(await layer.queryAll(meta), meta, { includePrivate: true });
    this.idToOid.clear();
    this.lastSeen.clear();
    pois.forEach((p) => this.remember(p));
    return pois;
  }

  private async resolveObjectId(id: string): Promise<number> {
    const known = this.idToOid.get(id);
    if (known !== undefined) return known;
    const oid = /^oid-(\d+)$/.exec(id);
    if (oid) return Number(oid[1]);
    const layer = this.requireLayer();
    const meta = await layer.meta();
    const poiIdField = meta.fieldByLower.get('poi_id')?.name;
    if (!poiIdField) throw new DataServiceError(NOT_FOUND, 'not-found');
    const res = await layer.run(() =>
      queryFeatures({
        url: layer.url,
        where: `${poiIdField} = '${id.replace(/'/g, "''")}'`,
        outFields: [meta.objectIdField],
        returnGeometry: false,
        ...layer.opts(),
      }),
    );
    const value = 'features' in res ? res.features?.[0]?.attributes?.[meta.objectIdField] : undefined;
    if (typeof value !== 'number') throw new DataServiceError(NOT_FOUND, 'not-found');
    this.idToOid.set(id, value);
    return value;
  }

  private async fetchPoi(oid: number, meta: LayerMeta): Promise<Poi> {
    const feature = await this.requireLayer().queryByObjectId(oid);
    const [poi] = feature ? featuresToPois([feature], meta, { includePrivate: true }) : [];
    if (!poi) throw new DataServiceError(NOT_FOUND, 'not-found');
    this.remember(poi);
    return poi;
  }

  private async applyEdit(oid: number, meta: LayerMeta, attributes: Attributes, geometry?: IPoint): Promise<void> {
    const layer = this.requireLayer();
    const feature: IFeature = { attributes: { ...attributes, [meta.objectIdField]: oid } };
    if (geometry) feature.geometry = geometry;
    const res = await layer.run(() => updateFeatures({ url: layer.url, features: [feature], ...layer.opts() }));
    checkEditResult(res?.updateResults?.[0], 'update', false);
  }

  /** Approve (publish), reject or reset to pending; records reviewed_at / reviewed_by / review_note. */
  async setStatus(id: string, status: PoiStatus, note?: string): Promise<Poi> {
    validateStatus(status);
    const meta = await this.requireLayer().meta();
    if (!meta.fieldByLower.has('status')) {
      throw new DataServiceError('The POI layer has no "status" field, so places cannot be published. (See docs/ARCGIS_SETUP.md.)', 'config');
    }
    const oid = await this.resolveObjectId(id);
    const attrs: Attributes = { status, reviewed_at: this.now(), reviewed_by: this.reviewer() };
    if (note !== undefined) attrs.review_note = cleanText(note, 'review_note') ?? null;
    await this.applyEdit(oid, meta, filterAttributes(attrs, meta));
    return this.fetchPoi(oid, meta);
  }

  /** Edit attributes; moves the point when lon/lat changed. `''` (or null) clears a field. */
  async updatePoi(id: string, patch: PoiPatch | PoiPatchInput): Promise<Poi> {
    validatePatch(patch);
    const meta = await this.requireLayer().meta();
    const oid = await this.resolveObjectId(id);
    const attrs = attributesFromPatch(patch);
    const lon = typeof patch.lon === 'number' ? patch.lon : undefined;
    const lat = typeof patch.lat === 'number' ? patch.lat : undefined;
    let current = this.lastSeen.get(id);
    if (!current && (lon !== undefined || lat !== undefined || typeof attrs.status === 'string')) current = await this.fetchPoi(oid, meta);

    if (typeof attrs.status === 'string' && attrs.status !== current?.status) {
      if (!('reviewed_at' in attrs)) attrs.reviewed_at = this.now();
      if (!('reviewed_by' in attrs)) attrs.reviewed_by = this.reviewer();
    }
    let geometry: IPoint | undefined;
    if (lon !== undefined || lat !== undefined) {
      const x = lon ?? current!.lon;
      const y = lat ?? current!.lat;
      if (!current || Math.abs(x - current.lon) > 1e-9 || Math.abs(y - current.lat) > 1e-9) {
        geometry = toLayerGeometry(x, y, meta.spatialReference);
      }
    }
    const attributes = filterAttributes(attrs, meta);
    if (Object.keys(attributes).length || geometry) await this.applyEdit(oid, meta, attributes, geometry);
    return this.fetchPoi(oid, meta);
  }

  /** Permanently delete the feature (and its attachments). */
  async deletePoi(id: string): Promise<void> {
    const layer = this.requireLayer();
    const oid = await this.resolveObjectId(id);
    const res = await layer.run(() => deleteFeatures({ url: layer.url, objectIds: [oid], ...layer.opts() }));
    checkEditResult(res?.deleteResults?.[0], 'delete', false);
    this.idToOid.delete(id);
    this.lastSeen.delete(id);
  }

  /**
   * image_url first, then all attached photos (also of pending submissions). Attachment URLs
   * carry `?token=` because an <img> element cannot send an Authorization header.
   */
  async getPhotos(poi: Poi): Promise<PoiPhoto[]> {
    const photos = imagePhotos(poi);
    const layer = this.layer;
    if (!layer) return photos;
    try {
      const meta = await layer.meta();
      if (!meta.hasAttachments) return photos;
      const oid = poi.objectId ?? (await this.resolveObjectId(poi.id));
      const infos = await layer.attachmentInfos(oid);
      if (!infos.length) return photos;
      const token = await this.authentication().getToken(layer.url);
      for (const info of infos) photos.push({ url: attachmentUrl(layer.url, oid, info.id, token), kind: 'attachment' });
    } catch (e) {
      console.warn('[salam-baghdad] could not load photos', e);
    }
    return photos;
  }

  /** Polls every REFRESH_INTERVAL_SEC while the tab is visible. */
  subscribe(listener: () => void): () => void {
    return this.poller.subscribe(listener);
  }
}
