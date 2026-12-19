/**
 * DEMO mode data services — no backend needed.
 *
 *   seed     public/data/baghdad-pois.geojson (OpenStreetMap, status "approved"), fetched once
 *   overlay  localStorage, one key per changed POI:
 *              salam-baghdad:v1:rec:<id>    { v: 1, kind: 'submission' | 'patch' | 'deleted', … }
 *              salam-baghdad:v1:photo:<id>  { v: 1, dataUrl }   (compressed JPEG data URL)
 *   sync     'storage' events + BroadcastChannel('salam-baghdad') → other tabs/instances refresh
 *
 * Records are stored as ArcGIS-style attributes and read back through the same
 * `poiFromAttributes()` used for ArcGIS, so demo and production behave identically. Every read
 * is defensive: corrupt or foreign entries are skipped (with one console warning), never fatal.
 * Each change touches only its own key, so two tabs editing different places cannot clobber
 * each other.
 */
import type { ManagerSession } from '../auth/types';
import type { Poi, PoiPatch, PoiPhoto, PoiStatus, PoiSubmission, SubmissionReceipt } from '../lib/types';
import {
  attributesFromPatch,
  attributesFromSubmission,
  cleanText,
  newFormId,
  poiFromAttributes,
  referenceForId,
  stripPrivate,
  type Attributes,
  type PoiPatchInput,
} from './mapping';
import { photoToDataUrl } from './photo';
import { DataServiceError, type ManagerDataService, type PublicDataService } from './service';
import { validatePatch, validateStatus, validateSubmission } from './validation';

/** Prefix of every key the app writes to browser storage. */
export const STORAGE_PREFIX = 'salam-baghdad:';
/** Schema version of the demo overlay (part of every key and record). */
export const DEMO_SCHEMA_VERSION = 1;
const NS = `${STORAGE_PREFIX}v${DEMO_SCHEMA_VERSION}:`;
export const DEMO_KEYS = { record: `${NS}rec:`, photo: `${NS}photo:` } as const;
/** BroadcastChannel used to tell other tabs that demo data changed. */
export const DEMO_CHANNEL = 'salam-baghdad';

/** URL of the bundled OpenStreetMap seed. */
export function defaultSeedUrl(): string {
  return `${import.meta.env?.BASE_URL ?? '/'}data/baghdad-pois.geojson`;
}

// ───────────────────────────────────────────────────────────────────────────────
// Storage
// ───────────────────────────────────────────────────────────────────────────────

/** The subset of the Web Storage API the demo store needs (injectable for tests). */
export interface KeyValueStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Non-persistent fallback when localStorage is blocked (private mode, sandboxed iframes…). */
export class MemoryStorage implements KeyValueStorage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

let memoryFallback: MemoryStorage | undefined;

function browserStorage(): KeyValueStorage {
  try {
    const ls = window.localStorage;
    void ls.length; // throws SecurityError when storage is disabled
    return ls;
  } catch {
    if (!memoryFallback) {
      console.warn('[salam-baghdad] Browser storage is unavailable: demo changes last only until this page is closed.');
      memoryFallback = new MemoryStorage();
    }
    return memoryFallback;
  }
}

/** True for "storage full" errors across browsers. */
export function isQuotaError(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const { name, code } = e as { name?: unknown; code?: unknown };
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014;
}

// ───────────────────────────────────────────────────────────────────────────────
// Records
// ───────────────────────────────────────────────────────────────────────────────

interface XY {
  x: number;
  y: number;
}

type StoredRecord =
  | { v: typeof DEMO_SCHEMA_VERSION; kind: 'submission'; attributes: Attributes; geometry: XY }
  | { v: typeof DEMO_SCHEMA_VERSION; kind: 'patch'; attributes: Attributes; geometry?: XY }
  | { v: typeof DEMO_SCHEMA_VERSION; kind: 'deleted'; at: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Keep only primitive attribute values (and never a `__proto__` key). */
function sanitizeAttributes(input: unknown): Attributes | null {
  if (!isObj(input)) return null;
  const out: Attributes = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === '__proto__') continue;
    if (typeof v === 'string' || v === null) out[k] = v;
    else if (isFiniteNum(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v ? 1 : 0;
  }
  return out;
}

function parseXY(v: unknown): XY | null {
  if (!isObj(v) || !isFiniteNum(v.x) || !isFiniteNum(v.y) || Math.abs(v.x) > 180 || Math.abs(v.y) > 90) return null;
  return { x: v.x, y: v.y };
}

/** Parse a stored record; anything unexpected → null (never throws). */
function parseRecord(raw: string | null): StoredRecord | null {
  if (!raw) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(o) || o.v !== DEMO_SCHEMA_VERSION) return null;
  if (o.kind === 'deleted') return { v: DEMO_SCHEMA_VERSION, kind: 'deleted', at: isFiniteNum(o.at) ? o.at : 0 };
  const attributes = sanitizeAttributes(o.attributes);
  if (!attributes) return null;
  const geometry = parseXY(o.geometry);
  if (o.kind === 'submission') return geometry ? { v: DEMO_SCHEMA_VERSION, kind: 'submission', attributes, geometry } : null;
  if (o.kind === 'patch') {
    if (o.geometry !== undefined && !geometry) return null;
    return geometry ? { v: DEMO_SCHEMA_VERSION, kind: 'patch', attributes, geometry } : { v: DEMO_SCHEMA_VERSION, kind: 'patch', attributes };
  }
  return null;
}

// ───────────────────────────────────────────────────────────────────────────────
// Seed
// ───────────────────────────────────────────────────────────────────────────────

interface SeedFeature {
  attributes: Attributes;
  geometry: XY;
  /** Pre-mapped POI (shallow-copied before it is handed out). */
  poi: Poi;
}

interface SeedIndex {
  byId: Map<string, SeedFeature>;
  order: string[];
}

const PRIVATE = { includePrivate: true } as const;

/** Index a GeoJSON FeatureCollection of POIs (exported for tests). */
export function indexSeed(json: unknown): SeedIndex {
  if (!isObj(json) || json.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
    throw new DataServiceError('The places data file is not valid GeoJSON.', 'server');
  }
  const byId = new Map<string, SeedFeature>();
  const order: string[] = [];
  for (const f of json.features as unknown[]) {
    if (!isObj(f) || !isObj(f.geometry) || f.geometry.type !== 'Point' || !Array.isArray(f.geometry.coordinates)) continue;
    const geometry = parseXY({ x: f.geometry.coordinates[0], y: f.geometry.coordinates[1] });
    if (!geometry) continue;
    const attributes = sanitizeAttributes(f.properties) ?? {};
    const propId = typeof attributes.poi_id === 'string' ? attributes.poi_id.trim() : '';
    const id = propId || (typeof f.id === 'string' || isFiniteNum(f.id) ? String(f.id) : '');
    if (!id || byId.has(id)) continue;
    attributes.poi_id = id;
    // The seed is the published OpenStreetMap dataset: a missing status means "approved".
    if (attributes.status === undefined) attributes.status = 'approved';
    const poi = poiFromAttributes(attributes, [geometry.x, geometry.y], PRIVATE);
    if (!poi) continue;
    byId.set(id, { attributes, geometry, poi });
    order.push(id);
  }
  return { byId, order };
}

const seedCache = new Map<string, Promise<SeedIndex>>();

async function fetchSeed(url: string, fetchFn: typeof fetch): Promise<SeedIndex> {
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { Accept: 'application/geo+json, application/json' } });
  } catch (e) {
    throw new DataServiceError("Couldn't load the places. Please check your internet connection and try again.", 'network', e);
  }
  if (!res.ok) {
    throw new DataServiceError(`Couldn't load the places (HTTP ${res.status}). Please try again in a moment.`, 'network');
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch (e) {
    throw new DataServiceError('The places data file is damaged and could not be read.', 'server', e);
  }
  return indexSeed(json);
}

/** Load + index the seed once per URL (a failed load is retried on the next call). */
function loadSeed(url: string, fetchFn: typeof fetch): Promise<SeedIndex> {
  let p = seedCache.get(url);
  if (!p) {
    p = fetchSeed(url, fetchFn);
    seedCache.set(url, p);
    p.catch(() => {
      if (seedCache.get(url) === p) seedCache.delete(url);
    });
  }
  return p;
}

/** Forget the memoized seed (tests). */
export function clearSeedCache(): void {
  seedCache.clear();
}

// ───────────────────────────────────────────────────────────────────────────────
// Backend shared by the public and manager services
// ───────────────────────────────────────────────────────────────────────────────

export interface LocalServiceOptions {
  /** Default: window.localStorage (in-memory fallback when blocked). */
  storage?: KeyValueStorage;
  /** Default: `${BASE_URL}data/baghdad-pois.geojson`. */
  seedUrl?: string;
  /** Default: global fetch. */
  fetch?: typeof fetch;
  /** Photo → data URL. Default: `photoToDataUrl` (≤ 1280 px JPEG, quality 0.8). */
  processPhoto?: (photo: Blob) => Promise<string>;
  /** Clock (tests). */
  now?: () => number;
  /** BroadcastChannel name; null disables it. Default 'salam-baghdad'. */
  channelName?: string | null;
  /** Listener notifications are coalesced within this window (ms). Default 60. */
  notifyDelayMs?: number;
}

interface Resolved {
  poi: Poi | null;
  inSeed: boolean;
  record: StoredRecord | null;
}

const NOT_FOUND = 'This place no longer exists — it may have been deleted in another tab.';

class DemoBackend {
  private readonly storage: KeyValueStorage;
  private readonly seedUrl: string;
  private readonly fetchFn: typeof fetch;
  readonly processPhoto: (photo: Blob) => Promise<string>;
  readonly now: () => number;
  private readonly channelName: string | null;
  private readonly notifyDelayMs: number;
  private readonly listeners = new Set<() => void>();
  private readonly warned = new Set<string>();
  private channel: BroadcastChannel | null | undefined;
  private attached = false;
  private notifyTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(opts: LocalServiceOptions = {}) {
    this.storage = opts.storage ?? browserStorage();
    this.seedUrl = opts.seedUrl ?? defaultSeedUrl();
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
    this.processPhoto = opts.processPhoto ?? ((photo) => photoToDataUrl(photo));
    this.now = opts.now ?? Date.now;
    this.channelName = opts.channelName === undefined ? DEMO_CHANNEL : opts.channelName;
    this.notifyDelayMs = opts.notifyDelayMs ?? 60;
  }

  seed(): Promise<SeedIndex> {
    return loadSeed(this.seedUrl, this.fetchFn);
  }

  // ── raw storage access (never throws on read) ───────────────────────────────

  private recordKeys(): string[] {
    const keys: string[] = [];
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k && k.startsWith(DEMO_KEYS.record)) keys.push(k);
      }
    } catch {
      /* unreadable storage = empty overlay */
    }
    return keys;
  }

  private readRaw(key: string): string | null {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  private warnCorrupt(key: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`[salam-baghdad] Ignoring unreadable demo data in browser storage (${key}).`);
  }

  readRecord(id: string): StoredRecord | null {
    const key = DEMO_KEYS.record + id;
    const raw = this.readRaw(key);
    const rec = parseRecord(raw);
    if (!rec && raw !== null) this.warnCorrupt(key);
    return rec;
  }

  private readRecords(): Map<string, StoredRecord> {
    const out = new Map<string, StoredRecord>();
    for (const key of this.recordKeys()) {
      const id = key.slice(DEMO_KEYS.record.length);
      const raw = this.readRaw(key);
      const rec = parseRecord(raw);
      if (rec && id) out.set(id, rec);
      else if (raw !== null) this.warnCorrupt(key);
    }
    return out;
  }

  recordExists(id: string): boolean {
    return this.readRaw(DEMO_KEYS.record + id) !== null;
  }

  writeRecord(id: string, rec: StoredRecord): void {
    try {
      this.storage.setItem(DEMO_KEYS.record + id, JSON.stringify(rec));
    } catch (e) {
      if (isQuotaError(e)) {
        throw new DataServiceError(
          'The browser storage for this demo is full. Delete some demo entries (or reset the demo data) and try again.',
          'quota',
          e,
        );
      }
      throw new DataServiceError('Your change could not be saved in this browser.', 'server', e);
    }
  }

  removeKey(key: string): void {
    try {
      this.storage.removeItem(key);
    } catch {
      /* ignore */
    }
  }

  /** Store a photo; returns an error kind instead of throwing. */
  writePhoto(id: string, dataUrl: string): 'ok' | 'quota' | 'error' {
    try {
      this.storage.setItem(DEMO_KEYS.photo + id, JSON.stringify({ v: DEMO_SCHEMA_VERSION, dataUrl, at: this.now() }));
      return 'ok';
    } catch (e) {
      this.removeKey(DEMO_KEYS.photo + id);
      return isQuotaError(e) ? 'quota' : 'error';
    }
  }

  readPhoto(id: string): string | undefined {
    const raw = this.readRaw(DEMO_KEYS.photo + id);
    if (!raw) return undefined;
    try {
      const o: unknown = JSON.parse(raw);
      if (isObj(o) && o.v === DEMO_SCHEMA_VERSION && typeof o.dataUrl === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(o.dataUrl)) {
        return o.dataUrl;
      }
    } catch {
      /* fall through */
    }
    this.warnCorrupt(DEMO_KEYS.photo + id);
    return undefined;
  }

  // ── merged view (seed + overlay) ────────────────────────────────────────────

  private merge(id: string, seed: SeedIndex, rec: StoredRecord | null): Poi | null {
    const base = seed.byId.get(id);
    if (base) {
      if (rec?.kind === 'deleted') return null;
      if (!rec) return { ...base.poi };
      const g = rec.geometry ?? base.geometry;
      return poiFromAttributes({ ...base.attributes, ...rec.attributes, poi_id: id }, [g.x, g.y], PRIVATE);
    }
    if (rec?.kind === 'submission') {
      return poiFromAttributes({ ...rec.attributes, poi_id: id }, [rec.geometry.x, rec.geometry.y], PRIVATE);
    }
    return null;
  }

  async resolve(id: string): Promise<Resolved> {
    const seed = await this.seed();
    const record = this.readRecord(id);
    return { poi: this.merge(id, seed, record), inSeed: seed.byId.has(id), record };
  }

  /** Every POI (all statuses, private fields included): newest submissions first, then the seed. */
  async all(): Promise<Poi[]> {
    const seed = await this.seed();
    const records = this.readRecords();
    const submissions: Poi[] = [];
    for (const [id, rec] of records) {
      if (seed.byId.has(id) || rec.kind !== 'submission') continue;
      const poi = this.merge(id, seed, rec);
      if (poi) submissions.push(poi);
    }
    submissions.sort((a, b) => (b.submittedAt ?? 0) - (a.submittedAt ?? 0));
    const out = submissions;
    for (const id of seed.order) {
      const poi = this.merge(id, seed, records.get(id) ?? null);
      if (poi) out.push(poi);
    }
    return out;
  }

  /** Apply attribute (and optional geometry) changes to one POI and return the result. */
  async change(id: string, attrs: Attributes, geometry?: XY): Promise<Poi> {
    const { poi, inSeed, record } = await this.resolve(id);
    if (!poi) throw new DataServiceError(NOT_FOUND, 'not-found');
    const now = this.now();
    if (inSeed) {
      const prev = record && record.kind !== 'deleted' ? record : null;
      const g = geometry ?? prev?.geometry;
      const attributes = { ...(prev?.attributes ?? {}), ...attrs, EditDate: now };
      this.writeRecord(id, g ? { v: DEMO_SCHEMA_VERSION, kind: 'patch', attributes, geometry: g } : { v: DEMO_SCHEMA_VERSION, kind: 'patch', attributes });
    } else if (record?.kind === 'submission') {
      this.writeRecord(id, {
        v: DEMO_SCHEMA_VERSION,
        kind: 'submission',
        attributes: { ...record.attributes, ...attrs, EditDate: now },
        geometry: geometry ?? record.geometry,
      });
    } else {
      throw new DataServiceError(NOT_FOUND, 'not-found');
    }
    this.changed();
    const after = await this.resolve(id);
    if (!after.poi) throw new DataServiceError(NOT_FOUND, 'not-found');
    return after.poi;
  }

  async remove(id: string): Promise<void> {
    const { poi, inSeed } = await this.resolve(id);
    if (!poi) throw new DataServiceError(NOT_FOUND, 'not-found');
    if (inSeed) this.writeRecord(id, { v: DEMO_SCHEMA_VERSION, kind: 'deleted', at: this.now() });
    else this.removeKey(DEMO_KEYS.record + id);
    this.removeKey(DEMO_KEYS.photo + id);
    this.changed();
  }

  photosFor(poi: Poi): PoiPhoto[] {
    const photos: PoiPhoto[] = [];
    if (poi.imageUrl) photos.push(poi.imageCredit ? { url: poi.imageUrl, credit: poi.imageCredit, kind: 'image' } : { url: poi.imageUrl, kind: 'image' });
    const local = this.readPhoto(poi.id);
    if (local) photos.push({ url: local, kind: 'attachment' });
    return photos;
  }

  /** Remove every demo key (records + photos) and notify. */
  resetAll(): void {
    const keys: string[] = [];
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const k = this.storage.key(i);
        if (k && (k.startsWith(DEMO_KEYS.record) || k.startsWith(DEMO_KEYS.photo))) keys.push(k);
      }
    } catch {
      /* ignore */
    }
    for (const k of keys) this.removeKey(k);
    this.changed();
  }

  // ── change notifications ────────────────────────────────────────────────────

  private getChannel(): BroadcastChannel | null {
    if (this.channel !== undefined) return this.channel;
    this.channel = null;
    if (this.channelName && typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(this.channelName);
        (this.channel as { unref?: () => void }).unref?.(); // Node: never keep the process alive
      } catch {
        this.channel = null;
      }
    }
    return this.channel;
  }

  private readonly onStorage = (e: StorageEvent): void => {
    if (e.key === null || e.key.startsWith(STORAGE_PREFIX)) this.scheduleNotify();
  };

  private readonly onMessage = (e: MessageEvent): void => {
    if (isObj(e.data) && e.data.type === 'salam-baghdad:changed') this.scheduleNotify();
  };

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    if (!this.attached) {
      this.attached = true;
      if (typeof window !== 'undefined') window.addEventListener('storage', this.onStorage);
      this.getChannel()?.addEventListener('message', this.onMessage);
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.detach();
    };
  }

  private detach(): void {
    if (!this.attached) return;
    this.attached = false;
    if (typeof window !== 'undefined') window.removeEventListener('storage', this.onStorage);
    this.channel?.removeEventListener('message', this.onMessage);
    if (this.notifyTimer !== undefined) clearTimeout(this.notifyTimer);
    this.notifyTimer = undefined;
  }

  /** Tell other tabs/instances (and our own listeners) that data changed. */
  changed(): void {
    try {
      this.getChannel()?.postMessage({ type: 'salam-baghdad:changed', at: Date.now() });
    } catch {
      /* channel closed */
    }
    this.scheduleNotify();
  }

  private scheduleNotify(): void {
    if (!this.listeners.size || this.notifyTimer !== undefined) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = undefined;
      for (const listener of [...this.listeners]) {
        try {
          listener();
        } catch (e) {
          console.error('[salam-baghdad] data listener failed', e);
        }
      }
    }, this.notifyDelayMs);
  }

  dispose(): void {
    this.listeners.clear();
    this.detach();
    this.channel?.close();
    this.channel = undefined;
  }
}

// ───────────────────────────────────────────────────────────────────────────────
// Public service
// ───────────────────────────────────────────────────────────────────────────────

/** DEMO implementation of `PublicDataService`. */
export class LocalPublicDataService implements PublicDataService {
  readonly mode = 'demo' as const;
  private readonly backend: DemoBackend;

  constructor(options: LocalServiceOptions = {}) {
    this.backend = new DemoBackend(options);
  }

  /** Approved POIs only, private fields stripped. */
  async listPublicPois(): Promise<Poi[]> {
    const all = await this.backend.all();
    return all.filter((p) => p.status === 'approved').map(stripPrivate);
  }

  /** Store a proposal as `pending` (never public until a manager approves it). */
  async submitPoi(input: PoiSubmission): Promise<SubmissionReceipt> {
    validateSubmission(input);
    const b = this.backend;
    const warnings: string[] = [];

    let dataUrl: string | undefined;
    if (input.photo) {
      try {
        dataUrl = await b.processPhoto(input.photo);
      } catch {
        warnings.push('Your photo could not be processed, so your place was submitted without it.');
      }
    }

    const now = b.now();
    const id = newFormId((candidate) => b.recordExists(candidate));
    const attributes: Attributes = { ...attributesFromSubmission(input, { poiId: id, submittedAt: now }), CreationDate: now, EditDate: now };
    b.writeRecord(id, { v: DEMO_SCHEMA_VERSION, kind: 'submission', attributes, geometry: { x: input.lon, y: input.lat } });

    let photoUploaded = false;
    if (dataUrl) {
      const result = b.writePhoto(id, dataUrl);
      if (result === 'ok') photoUploaded = true;
      else if (result === 'quota') warnings.push("Your photo didn't fit into this demo's browser storage, so your place was submitted without it.");
      else warnings.push('Your photo could not be saved, so your place was submitted without it.');
    }
    b.changed();
    return { id, reference: referenceForId(id), photoUploaded, warnings };
  }

  /** Photos of a PUBLIC (approved) POI; pending/rejected POIs never expose their photo. */
  async getPhotos(poi: Poi): Promise<PoiPhoto[]> {
    const { poi: current } = await this.backend.resolve(poi.id);
    if (!current || current.status !== 'approved') return [];
    return this.backend.photosFor(current);
  }

  subscribe(listener: () => void): () => void {
    return this.backend.subscribe(listener);
  }

  canSubmit(): boolean {
    return true;
  }

  /** Remove listeners and close the BroadcastChannel. */
  dispose(): void {
    this.backend.dispose();
  }
}

// ───────────────────────────────────────────────────────────────────────────────
// Manager service
// ───────────────────────────────────────────────────────────────────────────────

/** DEMO implementation of `ManagerDataService` (all records, private fields included). */
export class LocalManagerDataService implements ManagerDataService {
  readonly mode = 'demo' as const;
  private readonly backend: DemoBackend;

  constructor(
    readonly session: ManagerSession,
    options: LocalServiceOptions = {},
  ) {
    this.backend = new DemoBackend(options);
  }

  private reviewer(): string | null {
    return cleanText(this.session.username, 'reviewed_by') ?? null;
  }

  listAllPois(): Promise<Poi[]> {
    return this.backend.all();
  }

  /** Change the review status; records reviewed_at / reviewed_by (+ review_note when given; '' clears it). */
  setStatus(id: string, status: PoiStatus, note?: string): Promise<Poi> {
    validateStatus(status);
    const attrs: Attributes = { status, reviewed_at: this.backend.now(), reviewed_by: this.reviewer() };
    if (note !== undefined) attrs.review_note = cleanText(note, 'review_note') ?? null;
    return this.backend.change(id, attrs);
  }

  /**
   * Edit attributes and/or the location (lon/lat). `''` (or null) clears a field.
   * A status change through this method is recorded like `setStatus`.
   */
  async updatePoi(id: string, patch: PoiPatch | PoiPatchInput): Promise<Poi> {
    validatePatch(patch);
    const { poi: current } = await this.backend.resolve(id);
    if (!current) throw new DataServiceError(NOT_FOUND, 'not-found');
    const attrs = attributesFromPatch(patch);
    if (typeof attrs.status === 'string' && attrs.status !== current.status) {
      if (!('reviewed_at' in attrs)) attrs.reviewed_at = this.backend.now();
      if (!('reviewed_by' in attrs)) attrs.reviewed_by = this.reviewer();
    }
    const lon = typeof patch.lon === 'number' ? patch.lon : undefined;
    const lat = typeof patch.lat === 'number' ? patch.lat : undefined;
    const geometry = lon !== undefined || lat !== undefined ? { x: lon ?? current.lon, y: lat ?? current.lat } : undefined;
    return this.backend.change(id, attrs, geometry);
  }

  /** Delete a submission, or hide an OpenStreetMap seed POI (tombstone). */
  deletePoi(id: string): Promise<void> {
    return this.backend.remove(id);
  }

  /** All photos, including the photo of a pending submission. */
  async getPhotos(poi: Poi): Promise<PoiPhoto[]> {
    const { poi: current } = await this.backend.resolve(poi.id);
    return this.backend.photosFor(current ?? poi);
  }

  subscribe(listener: () => void): () => void {
    return this.backend.subscribe(listener);
  }

  /** Remove every demo change (submissions, edits, deletions, photos) from this browser. */
  resetDemoData(): void {
    this.backend.resetAll();
  }

  dispose(): void {
    this.backend.dispose();
  }
}

/** Remove every demo change from this browser (all tabs are notified). */
export function resetDemoData(options: LocalServiceOptions = {}): void {
  const backend = new DemoBackend(options);
  backend.resetAll();
  backend.dispose();
}
