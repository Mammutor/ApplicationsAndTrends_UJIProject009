/**
 * Manager authentication contracts (implemented in src/auth/index.ts).
 *
 * ARCGIS mode: real access control is enforced by ArcGIS Online. The full layer is shared with the
 * owner's organization only (not public), so any signed-in member of that organization can read
 * submissions and, with editing privileges, change their status. Accounts from elsewhere get 403.
 * DEMO mode: a passcode gate only (data lives in the visitor's own browser).
 */
import type { DataMode } from '../lib/config';

export type SignInMethod = 'oauth' | 'password' | 'passcode';

export interface ManagerSession {
  mode: DataMode;
  method: SignInMethod;
  username: string;
  fullName?: string;
  /** Epoch ms when the session/token expires (if known). */
  expires?: number;
  /**
   * ARCGIS mode only: something that can authenticate @esri/arcgis-rest-request calls
   * (an ArcGISIdentityManager instance). Typed loosely to keep this file dependency-free.
   */
  authentication?: unknown;
}

export interface ManagerAuth {
  /** Sign-in methods available with the current configuration, in preferred order. */
  methods(): SignInMethod[];
  /**
   * Restore an existing session: completes an OAuth redirect if the URL carries one,
   * otherwise loads a stored session. Resolves null when signed out.
   */
  restore(): Promise<ManagerSession | null>;
  /** ArcGIS OAuth 2.0 (PKCE) — redirects the browser to ArcGIS Online. */
  signInWithOAuth(): Promise<void>;
  /** ArcGIS username/password (built-in accounts only). */
  signInWithPassword(username: string, password: string): Promise<ManagerSession>;
  /** DEMO mode passcode. */
  signInWithPasscode(passcode: string): Promise<ManagerSession>;
  signOut(): Promise<void>;
}
