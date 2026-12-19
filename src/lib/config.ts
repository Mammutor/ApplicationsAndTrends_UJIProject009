/**
 * Runtime configuration.
 *
 * Source order (first non-empty wins):
 *   1. window.__APP_CONFIG__  — written by /config.js. In Docker, that file is generated at
 *      container start from environment variables (docker/40-app-config.sh), so one image
 *      can be pointed at any ArcGIS organization without rebuilding.
 *   2. import.meta.env.VITE_<KEY> — handy for `npm run dev` with a .env.local file.
 *   3. Built-in defaults (demo mode with the bundled OpenStreetMap seed data).
 */

export type DataMode = 'demo' | 'arcgis';
export type BasemapId = 'light' | 'streets' | 'dark' | 'satellite';

export const CONFIG_KEYS = [
  'DATA_MODE',
  'ARCGIS_PORTAL_URL',
  'ARCGIS_CLIENT_ID',
  'ARCGIS_POI_LAYER_URL',
  'ARCGIS_PUBLIC_LAYER_URL',
  'ARCGIS_SUBMIT_LAYER_URL',
  'ARCGIS_API_KEY',
  'SURVEY123_URL',
  'MANAGER_DEMO_PASSCODE',
  'DEFAULT_BASEMAP',
  'REFRESH_INTERVAL_SEC',
] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];
export type RawConfig = Partial<Record<ConfigKey, string | undefined>>;

export interface ArcGISConfig {
  /** Portal REST root, e.g. https://www.arcgis.com/sharing/rest */
  portalUrl: string;
  /** OAuth 2.0 client id of the registered app (manager sign-in). Optional. */
  clientId: string;
  /** Full (private) layer: …/FeatureServer/0 — manager only. */
  poiLayerUrl: string;
  /** Public read-only view filtered to status = 'approved'. */
  publicLayerUrl: string;
  /** Public add-only view used by the submission form. */
  submitLayerUrl: string;
  /** Optional ArcGIS API key, only used for Esri basemap styles. */
  apiKey: string;
}

export interface AppConfig {
  dataMode: DataMode;
  arcgis: ArcGISConfig;
  /** Optional link to an equivalent Survey123 form (offered as an alternative). */
  survey123Url: string;
  /** Demo-mode manager passcode (NOT real security — demo data lives in the browser). */
  managerDemoPasscode: string;
  /** True when the passcode is the built-in default, so the login screen may show a hint. */
  isDefaultPasscode: boolean;
  defaultBasemap: BasemapId;
  /** How often (s) the public map / manager re-fetch data in ArcGIS mode. 0 disables. */
  refreshIntervalSec: number;
}

export const DEFAULT_PORTAL_URL = 'https://www.arcgis.com/sharing/rest';
export const DEFAULT_DEMO_PASSCODE = 'baghdad';
const BASEMAP_IDS: readonly BasemapId[] = ['light', 'streets', 'dark', 'satellite'];

declare global {
  interface Window {
    __APP_CONFIG__?: RawConfig;
  }
}

/**
 * Normalize a feature layer URL:
 *  - trims whitespace and trailing slashes, drops query strings and a trailing /query
 *  - ".../FeatureServer" (no layer index) -> ".../FeatureServer/0"
 * Returns '' for empty input.
 */
export function normalizeLayerUrl(input: string | undefined): string {
  let s = (input ?? '').trim();
  if (!s) return '';
  s = s.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\/query$/i, '');
  if (/\/FeatureServer$/i.test(s)) s += '/0';
  return s;
}

function pick(raw: RawConfig, env: Record<string, unknown>, key: ConfigKey): string {
  const fromRuntime = raw[key];
  if (typeof fromRuntime === 'string' && fromRuntime.trim() !== '') return fromRuntime.trim();
  const fromEnv = env[`VITE_${key}`];
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim();
  return '';
}

/** Pure parser (exported for tests). */
export function parseConfig(raw: RawConfig = {}, env: Record<string, unknown> = {}): AppConfig {
  const get = (k: ConfigKey) => pick(raw, env, k);

  const arcgis: ArcGISConfig = {
    portalUrl: (get('ARCGIS_PORTAL_URL') || DEFAULT_PORTAL_URL).replace(/\/+$/, ''),
    clientId: get('ARCGIS_CLIENT_ID'),
    poiLayerUrl: normalizeLayerUrl(get('ARCGIS_POI_LAYER_URL')),
    publicLayerUrl: normalizeLayerUrl(get('ARCGIS_PUBLIC_LAYER_URL')),
    submitLayerUrl: normalizeLayerUrl(get('ARCGIS_SUBMIT_LAYER_URL')),
    apiKey: get('ARCGIS_API_KEY'),
  };

  const modeRaw = get('DATA_MODE').toLowerCase();
  let dataMode: DataMode;
  if (modeRaw === 'demo') dataMode = 'demo';
  else if (modeRaw === 'arcgis') dataMode = 'arcgis';
  else dataMode = arcgis.publicLayerUrl ? 'arcgis' : 'demo'; // auto

  const passcode = get('MANAGER_DEMO_PASSCODE') || DEFAULT_DEMO_PASSCODE;
  const basemapRaw = get('DEFAULT_BASEMAP').toLowerCase() as BasemapId;
  const refresh = Number.parseInt(get('REFRESH_INTERVAL_SEC'), 10);

  return {
    dataMode,
    arcgis,
    survey123Url: get('SURVEY123_URL'),
    managerDemoPasscode: passcode,
    isDefaultPasscode: passcode === DEFAULT_DEMO_PASSCODE,
    defaultBasemap: BASEMAP_IDS.includes(basemapRaw) ? basemapRaw : 'light',
    refreshIntervalSec: Number.isFinite(refresh) && refresh >= 0 ? refresh : 120,
  };
}

/** Human-readable configuration problems (shown in the manager / console). */
export function getConfigIssues(cfg: AppConfig = getConfig()): string[] {
  const issues: string[] = [];
  if (cfg.dataMode !== 'arcgis') return issues;
  const { arcgis } = cfg;
  if (!arcgis.publicLayerUrl) issues.push('ARCGIS_PUBLIC_LAYER_URL is not set: the public map has no data source.');
  if (!arcgis.submitLayerUrl) issues.push('ARCGIS_SUBMIT_LAYER_URL is not set: the submission form is disabled.');
  if (!arcgis.poiLayerUrl) issues.push('ARCGIS_POI_LAYER_URL is not set: the manager console cannot load submissions.');
  for (const [k, v] of Object.entries({
    ARCGIS_POI_LAYER_URL: arcgis.poiLayerUrl,
    ARCGIS_PUBLIC_LAYER_URL: arcgis.publicLayerUrl,
    ARCGIS_SUBMIT_LAYER_URL: arcgis.submitLayerUrl,
  })) {
    if (v && !/^https:\/\/.+\/FeatureServer\/\d+$/i.test(v)) {
      issues.push(`${k} should look like https://…/FeatureServer/0 (got "${v}").`);
    }
  }
  return issues;
}

let cached: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (!cached) {
    const raw = typeof window !== 'undefined' ? (window.__APP_CONFIG__ ?? {}) : {};
    const env = (import.meta.env ?? {}) as Record<string, unknown>;
    cached = parseConfig(raw, env);
  }
  return cached;
}

/** Test helper. */
export function resetConfigCache(): void {
  cached = null;
}
