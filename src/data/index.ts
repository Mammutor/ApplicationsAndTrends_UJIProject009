/**
 * Data-service factories — the ONLY entry point pages use (never import local.ts / arcgis.ts).
 *
 *   const data = getPublicDataService();             // map, hub, submission form
 *   const pois = await data.listPublicPois();
 *   const off = data.subscribe(() => refresh());
 *
 *   const mgr = createManagerDataService(session);   // manager console, after sign-in
 *   await mgr.setStatus(id, 'approved');
 *
 * The mode comes from `getConfig().dataMode`. The ArcGIS connector (and @esri/arcgis-rest-js)
 * is loaded lazily, so demo-mode pages never download it.
 */
import type { ManagerSession } from '../auth/types';
import { getConfig, type AppConfig, type DataMode } from '../lib/config';
import type { Poi, PoiPatch, PoiPhoto, PoiStatus, PoiSubmission, SubmissionReceipt } from '../lib/types';
import { LocalManagerDataService, LocalPublicDataService, resetDemoData as resetLocalDemoData } from './local';
import { DataServiceError, type ManagerDataService, type PublicDataService } from './service';

export type { ManagerDataService, PublicDataService } from './service';
export { DataServiceError } from './service';
export type { PoiPatchInput } from './mapping';
export { FIELDS, PRIVATE_FIELD_NAMES, referenceForId, stripPrivate } from './mapping';

type ArcGISModule = typeof import('./arcgis');

let arcgisModule: Promise<ArcGISModule> | undefined;

function loadArcGIS(): Promise<ArcGISModule> {
  if (!arcgisModule) {
    const p = import('./arcgis');
    arcgisModule = p;
    p.catch(() => {
      if (arcgisModule === p) arcgisModule = undefined;
    });
  }
  return arcgisModule.catch((e: unknown) => {
    throw new DataServiceError('The ArcGIS connector could not be loaded. Please check your connection and reload the page.', 'network', e);
  });
}

/** Subscribe to a service that is still loading; unsubscribing before it loads is safe. */
function lazySubscribe(load: () => Promise<{ subscribe(l: () => void): () => void }>, listener: () => void): () => void {
  let off: (() => void) | undefined;
  let active = true;
  load().then(
    (svc) => {
      if (active) off = svc.subscribe(listener);
    },
    () => {
      /* the next data call reports the error */
    },
  );
  return () => {
    active = false;
    off?.();
  };
}

class LazyArcGISPublicService implements PublicDataService {
  readonly mode = 'arcgis' as const;
  private impl: Promise<PublicDataService> | undefined;

  constructor(private readonly cfg: AppConfig) {}

  private load(): Promise<PublicDataService> {
    if (!this.impl) {
      const p = loadArcGIS().then(
        (m) => new m.ArcGISPublicDataService(this.cfg.arcgis, { refreshIntervalSec: this.cfg.refreshIntervalSec }),
      );
      this.impl = p;
      p.catch(() => {
        if (this.impl === p) this.impl = undefined;
      });
    }
    return this.impl;
  }

  async listPublicPois(): Promise<Poi[]> {
    return (await this.load()).listPublicPois();
  }
  async submitPoi(input: PoiSubmission): Promise<SubmissionReceipt> {
    return (await this.load()).submitPoi(input);
  }
  async getPhotos(poi: Poi): Promise<PoiPhoto[]> {
    return (await this.load()).getPhotos(poi);
  }
  subscribe(listener: () => void): () => void {
    return lazySubscribe(() => this.load(), listener);
  }
  canSubmit(): boolean {
    return Boolean(this.cfg.arcgis.submitLayerUrl);
  }
}

class LazyArcGISManagerService implements ManagerDataService {
  readonly mode = 'arcgis' as const;
  private impl: Promise<ManagerDataService> | undefined;

  constructor(
    readonly session: ManagerSession,
    private readonly cfg: AppConfig,
  ) {}

  private load(): Promise<ManagerDataService> {
    if (!this.impl) {
      const p = loadArcGIS().then(
        (m) => new m.ArcGISManagerDataService(this.session, this.cfg.arcgis, { refreshIntervalSec: this.cfg.refreshIntervalSec }),
      );
      this.impl = p;
      p.catch(() => {
        if (this.impl === p) this.impl = undefined;
      });
    }
    return this.impl;
  }

  async listAllPois(): Promise<Poi[]> {
    return (await this.load()).listAllPois();
  }
  async setStatus(id: string, status: PoiStatus, note?: string): Promise<Poi> {
    return (await this.load()).setStatus(id, status, note);
  }
  async updatePoi(id: string, patch: PoiPatch): Promise<Poi> {
    return (await this.load()).updatePoi(id, patch);
  }
  async deletePoi(id: string): Promise<void> {
    return (await this.load()).deletePoi(id);
  }
  async getPhotos(poi: Poi): Promise<PoiPhoto[]> {
    return (await this.load()).getPhotos(poi);
  }
  subscribe(listener: () => void): () => void {
    return lazySubscribe(() => this.load(), listener);
  }
}

const publicServices = new Map<DataMode, PublicDataService>();

/**
 * The public data service for the configured mode (one shared instance per mode):
 * approved POIs, submissions, photos and change notifications.
 */
export function getPublicDataService(): PublicDataService {
  const cfg = getConfig();
  let svc = publicServices.get(cfg.dataMode);
  if (!svc) {
    svc = cfg.dataMode === 'arcgis' ? new LazyArcGISPublicService(cfg) : new LocalPublicDataService();
    publicServices.set(cfg.dataMode, svc);
  }
  return svc;
}

/**
 * A manager data service bound to a signed-in session (see `getManagerAuth()`).
 * Throws `DataServiceError('auth')` when the session belongs to another data mode
 * (e.g. a demo session after the deployment switched to ArcGIS) — sign in again.
 */
export function createManagerDataService(session: ManagerSession): ManagerDataService {
  const cfg = getConfig();
  if (!session || session.mode !== cfg.dataMode) {
    throw new DataServiceError('Your session does not match the current data source. Please sign in again.', 'auth');
  }
  return cfg.dataMode === 'arcgis' ? new LazyArcGISManagerService(session, cfg) : new LocalManagerDataService(session);
}

/**
 * DEMO mode only: remove every demo change (submissions, edits, deletions, photos) from this
 * browser and notify open tabs. Does nothing in ArcGIS mode.
 */
export function resetDemoData(): void {
  if (getConfig().dataMode === 'demo') resetLocalDemoData();
}

/** @internal Test helper: forget the cached service instances. */
export function __resetDataServicesForTests(): void {
  publicServices.clear();
}
