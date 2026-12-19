/**
 * Manager authentication — implements `ManagerAuth` (src/auth/types.ts).
 *
 *   const auth = getManagerAuth();
 *   auth.methods();                       // ['oauth', 'password'] | ['password'] | ['passcode']
 *   const session = await auth.restore(); // completes an OAuth redirect or loads the stored session
 *   if (!session) await auth.signInWithPasscode('…');  // or signInWithOAuth() / signInWithPassword()
 *   createManagerDataService(session);    // src/data
 *
 * ARCGIS mode: ArcGIS Online is the real gatekeeper (the full layer is not public). Sign-in
 * uses OAuth 2.0 with PKCE (no secret in the browser) or a built-in username/password.
 * The ArcGISIdentityManager is kept in sessionStorage (this tab only, cleared when it closes),
 * serialized WITHOUT the password; PKCE access tokens (30 min) are refreshed automatically
 * with the refresh token, so the session lasts until the refresh token expires.
 * DEMO mode: a passcode gate only — demo data lives in the visitor's own browser.
 *
 * Every failure is a `ManagerAuthError` whose message can be shown to the user as-is.
 */
import { ROUTES } from '../lib/brand';
import { getConfig, type AppConfig, type DataMode } from '../lib/config';
import type { ManagerAuth, ManagerSession, SignInMethod } from './types';

type RestRequestModule = typeof import('@esri/arcgis-rest-request');
type IdentityManager = import('@esri/arcgis-rest-request').ArcGISIdentityManager;

export type { ManagerAuth, ManagerSession, SignInMethod } from './types';

export type ManagerAuthErrorCode =
  | 'invalid-credentials'
  | 'cancelled'
  | 'expired'
  | 'config'
  | 'network'
  | 'unsupported'
  | 'unknown';

/** Sign-in failure with a user-presentable message. */
export class ManagerAuthError extends Error {
  constructor(
    message: string,
    readonly code: ManagerAuthErrorCode,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'ManagerAuthError';
  }
}

/** sessionStorage key of the manager session. */
export const SESSION_STORAGE_KEY = 'salam-baghdad:v1:manager-session';
/** Identity used for demo-mode sessions. */
export const DEMO_MANAGER = { username: 'demo-manager', fullName: 'Demo manager' } as const;

/** Treat tokens that expire within this margin as already expired. */
const EXPIRY_MARGIN_MS = 60_000;
const REVOKE_TIMEOUT_MS = 4000;
const OAUTH_PARAMS = ['code', 'state', 'error', 'error_description', 'error_uri'] as const;

let restModule: Promise<RestRequestModule> | undefined;
function loadRest(): Promise<RestRequestModule> {
  if (!restModule) {
    const p = import('@esri/arcgis-rest-request');
    restModule = p;
    p.catch(() => {
      if (restModule === p) restModule = undefined;
    });
  }
  return restModule.catch((e: unknown) => {
    throw new ManagerAuthError('The ArcGIS sign-in module could not be loaded. Please check your connection and reload the page.', 'network', e);
  });
}

// ───────────────────────────────────────────────────────────────────────────────
// Storage helpers (never throw)
// ───────────────────────────────────────────────────────────────────────────────

const memory = new Map<string, string>();

function sessionStore(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    const s = window.sessionStorage;
    void s.length;
    return s;
  } catch {
    return {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, v),
      removeItem: (k) => void memory.delete(k),
    };
  }
}

function storageGet(key: string): string | null {
  try {
    return sessionStore().getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    sessionStore().setItem(key, value);
  } catch {
    /* session will not survive a reload — acceptable */
  }
}

function storageRemove(key: string): void {
  try {
    sessionStore().removeItem(key);
  } catch {
    /* ignore */
  }
}

interface StoredSession {
  v: 1;
  mode: DataMode;
  method: SignInMethod;
  username: string;
  fullName?: string;
  expires?: number;
  /** Portal the identity belongs to (a config change invalidates the session). */
  portal?: string;
  /** `ArcGISIdentityManager.toJSON()` without the password. */
  identity?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();

function readStored(): StoredSession | null {
  const raw = storageGet(SESSION_STORAGE_KEY);
  if (!raw) return null;
  try {
    const o: unknown = JSON.parse(raw);
    if (
      isObj(o) &&
      o.v === 1 &&
      (o.mode === 'demo' || o.mode === 'arcgis') &&
      (o.method === 'oauth' || o.method === 'password' || o.method === 'passcode') &&
      typeof o.username === 'string'
    ) {
      return o as unknown as StoredSession;
    }
  } catch {
    /* corrupt */
  }
  storageRemove(SESSION_STORAGE_KEY);
  return null;
}

// ───────────────────────────────────────────────────────────────────────────────
// ArcGIS identity helpers
// ───────────────────────────────────────────────────────────────────────────────

/** Serialize an identity WITHOUT the password (never persisted). */
function serializeIdentity(manager: IdentityManager): string {
  const json: Record<string, unknown> = { ...manager.toJSON() };
  delete json.password;
  return JSON.stringify(json);
}

function toMs(d: unknown): number | undefined {
  const t = d instanceof Date ? d.getTime() : typeof d === 'number' ? d : NaN;
  return Number.isFinite(t) ? t : undefined;
}

function canRefreshWithToken(manager: IdentityManager): boolean {
  return Boolean(manager.refreshToken && manager.clientId);
}

/** When the session ends: refresh-token expiry for OAuth, token expiry otherwise (if known). */
function sessionExpiry(manager: IdentityManager): number | undefined {
  return canRefreshWithToken(manager) ? toMs(manager.refreshTokenExpires) : toMs(manager.tokenExpires);
}

function isUsable(manager: IdentityManager, now = Date.now()): boolean {
  const limit = now + EXPIRY_MARGIN_MS;
  if (canRefreshWithToken(manager)) {
    const refreshExpires = toMs(manager.refreshTokenExpires);
    if (refreshExpires === undefined || refreshExpires > limit) return true;
  }
  if (!manager.token) return false;
  const tokenExpires = toMs(manager.tokenExpires);
  return tokenExpires === undefined || tokenExpires > limit;
}

function readOAuthCallback(): boolean {
  if (typeof location === 'undefined') return false;
  const p = new URLSearchParams(location.search);
  return p.has('state') && (p.has('code') || p.has('error'));
}

/** Remove OAuth parameters from the address bar (keeps path, other params and hash). */
function cleanOAuthParams(): void {
  try {
    const url = new URL(location.href);
    let changed = false;
    for (const k of OAUTH_PARAMS) {
      if (url.searchParams.has(k)) {
        url.searchParams.delete(k);
        changed = true;
      }
    }
    if (changed) history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    /* ignore */
  }
}

function errorText(e: unknown): string {
  if (!isObj(e) && !(e instanceof Error)) return String(e ?? '');
  const err = e as { message?: unknown; originalMessage?: unknown; code?: unknown; response?: unknown };
  const parts: string[] = [];
  for (const v of [err.code, err.message, err.originalMessage]) if (typeof v === 'string' || typeof v === 'number') parts.push(String(v));
  const body = isObj(err.response) && isObj(err.response.error) ? err.response.error : undefined;
  if (body) {
    for (const v of [body.message, body.error, body.error_description]) if (typeof v === 'string') parts.push(v);
    if (Array.isArray(body.details)) parts.push(...body.details.filter((d): d is string => typeof d === 'string'));
  }
  return parts.join(' ');
}

function isNetworkFailure(e: unknown): boolean {
  return e instanceof Error && e.name === 'TypeError' && /fetch|network|load failed|cors|connection/i.test(e.message);
}

const NETWORK_MESSAGE = "Can't reach ArcGIS Online. Please check your internet connection and try again.";

function passwordError(e: unknown, cfg: AppConfig): ManagerAuthError {
  if (e instanceof ManagerAuthError) return e;
  if (isNetworkFailure(e)) return new ManagerAuthError(NETWORK_MESSAGE, 'network', e);
  const text = errorText(e);
  if (/too many|locked/i.test(text)) {
    return new ManagerAuthError('This account is temporarily locked after too many failed attempts. Please try again later.', 'invalid-credentials', e);
  }
  if (/invalid username or password|unable to generate token|invalid credentials|\b400\b|TOKEN_REFRESH_FAILED/i.test(text)) {
    const hint = cfg.arcgis.clientId ? ' Organization (enterprise / SAML) accounts must use “Sign in with ArcGIS”.' : '';
    return new ManagerAuthError(`Incorrect username or password.${hint}`, 'invalid-credentials', e);
  }
  return new ManagerAuthError('ArcGIS sign-in failed. Please try again.', 'unknown', e);
}

function oauthError(e: unknown, redirectUri: string): ManagerAuthError {
  if (e instanceof ManagerAuthError) return e;
  if (isNetworkFailure(e)) return new ManagerAuthError(NETWORK_MESSAGE, 'network', e);
  const name = e instanceof Error ? e.name : '';
  const code = isObj(e) || e instanceof Error ? (e as { code?: unknown }).code : undefined;
  const text = errorText(e);
  if (name === 'ArcGISAccessDeniedError' || code === 'access_denied' || /access_denied/.test(text)) {
    return new ManagerAuthError('Sign-in was cancelled: access to your ArcGIS account was not granted.', 'cancelled', e);
  }
  if (code === 'no-auth-state' || code === 'mismatched-auth-state' || e instanceof SyntaxError) {
    return new ManagerAuthError('This sign-in link has expired or was started in another tab. Please sign in again.', 'expired', e);
  }
  if (/invalid_client|unauthorized_client|client_id|redirect_uri|redirect uri|invalid_request|invalid app/i.test(text)) {
    return new ManagerAuthError(
      `ArcGIS rejected the sign-in request. Check that ARCGIS_CLIENT_ID is correct and that ${redirectUri} is registered as a redirect URI of the ArcGIS app.`,
      'config',
      e,
    );
  }
  if (/invalid_grant|expired|authorization code/i.test(text)) {
    return new ManagerAuthError('The sign-in code has expired. Please sign in again.', 'expired', e);
  }
  return new ManagerAuthError('ArcGIS sign-in failed. Please try again.', 'unknown', e);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

// ───────────────────────────────────────────────────────────────────────────────
// Implementation
// ───────────────────────────────────────────────────────────────────────────────

class ManagerAuthImpl implements ManagerAuth {
  private current: ManagerSession | null = null;
  private restoring: Promise<ManagerSession | null> | undefined;
  private persistenceBound = false;

  methods(): SignInMethod[] {
    const cfg = getConfig();
    if (cfg.dataMode === 'arcgis') return cfg.arcgis.clientId ? ['oauth', 'password'] : ['password'];
    return ['passcode'];
  }

  /**
   * Completes an OAuth redirect when the URL carries `?code=…&state=…` (or an OAuth error),
   * otherwise restores the session stored in this tab. Resolves null when signed out
   * (also when the stored session expired or no longer matches the configuration).
   * Rejects with a `ManagerAuthError` only when an OAuth redirect failed (cancelled, expired,
   * misconfigured) — the URL is cleaned either way, so a reload starts fresh.
   */
  restore(): Promise<ManagerSession | null> {
    if (!this.restoring) {
      this.restoring = this.doRestore().finally(() => {
        this.restoring = undefined;
      });
    }
    return this.restoring;
  }

  private async doRestore(): Promise<ManagerSession | null> {
    const cfg = getConfig();
    if (cfg.dataMode === 'arcgis' && cfg.arcgis.clientId && readOAuthCallback()) return this.completeOAuth(cfg);
    return this.loadStored(cfg);
  }

  private oauthOptions(cfg: AppConfig) {
    return {
      clientId: cfg.arcgis.clientId,
      portal: cfg.arcgis.portalUrl,
      redirectUri: `${location.origin}${ROUTES.manager}`,
      popup: false,
      pkce: true,
    };
  }

  private async completeOAuth(cfg: AppConfig): Promise<ManagerSession> {
    const options = this.oauthOptions(cfg);
    const { ArcGISIdentityManager } = await loadRest();
    let manager: IdentityManager;
    try {
      manager = await ArcGISIdentityManager.completeOAuth2(options);
    } catch (e) {
      cleanOAuthParams();
      throw oauthError(e, options.redirectUri);
    }
    cleanOAuthParams();
    return this.establish(manager, 'oauth', cfg, (e) => oauthError(e, options.redirectUri));
  }

  /** Fetch the user, drop the password from memory, persist, and make the session current. */
  private async establish(
    manager: IdentityManager,
    method: 'oauth' | 'password',
    cfg: AppConfig,
    mapError: (e: unknown) => ManagerAuthError,
  ): Promise<ManagerSession> {
    let user: { username?: string; fullName?: string; firstName?: string; lastName?: string } | undefined;
    try {
      user = await manager.getUser();
    } catch (e) {
      throw mapError(e);
    }
    const { ArcGISIdentityManager } = await loadRest();
    const identity = serializeIdentity(manager);
    const clean = ArcGISIdentityManager.deserialize(identity);
    const username = manager.username || user?.username || '';
    const fullName = user?.fullName || [user?.firstName, user?.lastName].filter(Boolean).join(' ') || undefined;
    const session: ManagerSession = { mode: 'arcgis', method, username, authentication: clean };
    if (fullName) session.fullName = fullName;
    const expires = sessionExpiry(clean);
    if (expires !== undefined) session.expires = expires;
    this.setCurrent(session, cfg);
    return session;
  }

  private setCurrent(session: ManagerSession, cfg: AppConfig): void {
    this.current = session;
    this.persist(session, cfg);
    if (session.mode === 'arcgis') this.bindPersistence();
  }

  private persist(session: ManagerSession, cfg: AppConfig): void {
    const stored: StoredSession = { v: 1, mode: session.mode, method: session.method, username: session.username };
    if (session.fullName) stored.fullName = session.fullName;
    if (session.expires !== undefined) stored.expires = session.expires;
    if (session.mode === 'arcgis' && session.authentication) {
      stored.portal = cfg.arcgis.portalUrl;
      stored.identity = serializeIdentity(session.authentication as IdentityManager);
    }
    storageSet(SESSION_STORAGE_KEY, JSON.stringify(stored));
  }

  /** Tokens are refreshed in memory; write them back before the page goes away. */
  private bindPersistence(): void {
    if (this.persistenceBound || typeof window === 'undefined') return;
    this.persistenceBound = true;
    const save = () => {
      const s = this.current;
      if (s?.mode === 'arcgis' && s.authentication) this.persist(s, getConfig());
    };
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') save();
    });
  }

  private async loadStored(cfg: AppConfig): Promise<ManagerSession | null> {
    const stored = readStored();
    if (!stored) return null;
    const drop = () => {
      storageRemove(SESSION_STORAGE_KEY);
      this.current = null;
      return null;
    };
    if (stored.mode !== cfg.dataMode) return drop();

    if (stored.mode === 'demo') {
      if (stored.method !== 'passcode') return drop();
      const session: ManagerSession = {
        mode: 'demo',
        method: 'passcode',
        username: stored.username || DEMO_MANAGER.username,
        fullName: stored.fullName || DEMO_MANAGER.fullName,
      };
      this.current = session;
      return session;
    }

    if (stored.method === 'passcode' || typeof stored.identity !== 'string') return drop();
    if (stored.portal && !sameUrl(stored.portal, cfg.arcgis.portalUrl)) return drop();
    const { ArcGISIdentityManager } = await loadRest();
    let manager: IdentityManager;
    try {
      manager = ArcGISIdentityManager.deserialize(stored.identity);
    } catch {
      return drop();
    }
    if (!isUsable(manager)) return drop();
    const session: ManagerSession = {
      mode: 'arcgis',
      method: stored.method,
      username: stored.username || manager.username || '',
      authentication: manager,
    };
    if (stored.fullName) session.fullName = stored.fullName;
    const expires = sessionExpiry(manager);
    if (expires !== undefined) session.expires = expires;
    this.current = session;
    this.bindPersistence();
    return session;
  }

  /** Redirects the browser to ArcGIS Online (OAuth 2.0 authorization code + PKCE). */
  async signInWithOAuth(): Promise<void> {
    const cfg = getConfig();
    if (cfg.dataMode !== 'arcgis') {
      throw new ManagerAuthError('ArcGIS sign-in is only available when the app is connected to ArcGIS Online.', 'unsupported');
    }
    if (!cfg.arcgis.clientId) {
      throw new ManagerAuthError('ArcGIS sign-in is not configured: set ARCGIS_CLIENT_ID (the client id of a registered ArcGIS app).', 'config');
    }
    const options = this.oauthOptions(cfg);
    const { ArcGISIdentityManager } = await loadRest();
    try {
      await ArcGISIdentityManager.beginOAuth2(options);
    } catch (e) {
      throw new ManagerAuthError('Could not start the ArcGIS sign-in. Please allow site data (storage) for this site and try again.', 'unknown', e);
    }
  }

  /** ArcGIS built-in account (organization/SAML accounts must use OAuth). */
  async signInWithPassword(username: string, password: string): Promise<ManagerSession> {
    const cfg = getConfig();
    if (cfg.dataMode !== 'arcgis') {
      throw new ManagerAuthError('ArcGIS sign-in is only available when the app is connected to ArcGIS Online.', 'unsupported');
    }
    const user = typeof username === 'string' ? username.trim() : '';
    if (!user || typeof password !== 'string' || !password) {
      throw new ManagerAuthError('Please enter your ArcGIS username and password.', 'invalid-credentials');
    }
    const { ArcGISIdentityManager } = await loadRest();
    let manager: IdentityManager;
    try {
      manager = await ArcGISIdentityManager.signIn({ username: user, password, portal: cfg.arcgis.portalUrl });
    } catch (e) {
      throw passwordError(e, cfg);
    }
    return this.establish(manager, 'password', cfg, (e) => passwordError(e, cfg));
  }

  /** Demo-mode gate (not real security: demo data lives in the visitor's browser). */
  async signInWithPasscode(passcode: string): Promise<ManagerSession> {
    const cfg = getConfig();
    if (cfg.dataMode !== 'demo') {
      throw new ManagerAuthError('Passcode sign-in is only available in demo mode. Please sign in with your ArcGIS account.', 'unsupported');
    }
    const entered = typeof passcode === 'string' ? passcode.trim() : '';
    if (!entered) throw new ManagerAuthError('Please enter the passcode.', 'invalid-credentials');
    if (entered !== cfg.managerDemoPasscode) {
      throw new ManagerAuthError('That passcode is not correct. Please try again.', 'invalid-credentials');
    }
    const session: ManagerSession = { mode: 'demo', method: 'passcode', ...DEMO_MANAGER };
    this.setCurrent(session, cfg);
    return session;
  }

  /** Revokes the OAuth refresh token where possible (best effort) and forgets the session. */
  async signOut(): Promise<void> {
    const cfg = getConfig();
    let manager = this.current?.authentication as IdentityManager | undefined;
    if (!manager) {
      const stored = readStored();
      if (stored?.identity) {
        try {
          manager = (await loadRest()).ArcGISIdentityManager.deserialize(stored.identity);
        } catch {
          manager = undefined;
        }
      }
    }
    this.current = null;
    storageRemove(SESSION_STORAGE_KEY);
    if (cfg.arcgis.clientId) {
      try {
        localStorage.removeItem(`ARCGIS_REST_JS_AUTH_STATE_${cfg.arcgis.clientId}`);
        localStorage.removeItem(`ARCGIS_REST_JS_CODE_VERIFIER_${cfg.arcgis.clientId}`);
      } catch {
        /* ignore */
      }
    }
    // Only OAuth tokens can be revoked (oauth2/revokeToken needs the client id).
    if (manager && typeof manager.signOut === 'function' && manager.clientId && (manager.refreshToken || manager.token)) {
      await withTimeout(manager.signOut(), REVOKE_TIMEOUT_MS).catch((e: unknown) => {
        console.warn('[salam-baghdad] could not revoke the ArcGIS token', e);
      });
    }
  }
}

let instance: ManagerAuthImpl | undefined;

/** The manager authentication for the configured data mode (shared instance). */
export function getManagerAuth(): ManagerAuth {
  instance ??= new ManagerAuthImpl();
  return instance;
}

/** @internal Test helper: forget the shared instance. */
export function __resetManagerAuthForTests(): void {
  instance = undefined;
}
