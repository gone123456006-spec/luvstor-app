import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { NativeModules, Platform } from 'react-native';
import { getOrCreateDeviceId } from './device';
import {
  getRemoteApiUrl,
  tryFailoverOnNetworkError,
  waitForRemoteServerHydration,
} from './remoteServerConfig';
import { readAuthToken, writeAuthToken } from './tokenStore';
import { userFacingMessage, USER_ERROR } from './userFacingError';

/** Production API (Render). Release APKs use this unless EXPO_PUBLIC_API_URL overrides. */
export const PRODUCTION_API_URL = 'https://luvstor-api2.onrender.com';

// Default 5001 — macOS AirPlay Receiver often owns :5000
const API_PORT = Number(process.env.EXPO_PUBLIC_API_PORT || 5001);

function hostFromUri(uri: string | undefined | null): string | null {
  if (!uri) return null;
  const host = uri.replace(/^[a-z]+:\/\//i, '').split(':')[0]?.trim();
  if (!host || host === 'localhost' || host === '127.0.0.1') return null;
  // Expo tunnel host — backend is not on ngrok; use LAN IP instead
  if (host.includes('.exp.direct') || host.includes('ngrok')) return null;
  return host;
}

function getDevLanIp(): string | null {
  const fromEnv = process.env.EXPO_PUBLIC_DEV_LAN_IP?.trim();
  if (fromEnv && fromEnv !== 'localhost' && fromEnv !== '127.0.0.1') {
    return fromEnv;
  }
  return null;
}

/** IP/host Metro uses to serve the app (same machine as backend). */
function getExpoDevHost(): string | null {
  const fromConfig = hostFromUri(Constants.expoConfig?.hostUri);
  if (fromConfig) return fromConfig;

  const manifest2 = (Constants as {
    manifest2?: { extra?: { expoClient?: { hostUri?: string; debuggerHost?: string } } };
  }).manifest2?.extra?.expoClient;
  const fromManifest2 =
    hostFromUri(manifest2?.hostUri) ?? hostFromUri(manifest2?.debuggerHost);
  if (fromManifest2) return fromManifest2;

  const legacyManifest = (Constants as { manifest?: { debuggerHost?: string } }).manifest;
  const fromLegacy = hostFromUri(legacyManifest?.debuggerHost);
  if (fromLegacy) return fromLegacy;

  // Bundle URL is the most reliable source on physical Android/iOS devices.
  const scriptURL = NativeModules.SourceCode?.scriptURL as string | undefined;
  const fromScript = hostFromUri(scriptURL);
  if (fromScript) return fromScript;

  return null;
}

function resolveApiBase(): string {
  // 0. Dynamic remote server config (disabled in __DEV__ unless opted in)
  const remote = getRemoteApiUrl();
  if (remote) {
    return remote;
  }

  // 1. Explicit override (dev LAN or forced host) — always wins
  const explicit = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (explicit) {
    return explicit.replace(/\/$/, '');
  }

  // 2. Release / production APK — never hit localhost / Metro
  if (typeof __DEV__ !== 'undefined' && !__DEV__) {
    return PRODUCTION_API_URL;
  }

  // 3. Dev: Expo Metro / bundler host (same LAN as backend)
  const expoHost = getExpoDevHost();
  if (expoHost) {
    return `http://${expoHost}:${API_PORT}`;
  }

  // 4. Tunnel mode — Metro is ngrok but API stays on PC LAN IP
  const lanIp = getDevLanIp();
  if (lanIp) {
    return `http://${lanIp}:${API_PORT}`;
  }

  if (Platform.OS === 'web') {
    return `http://localhost:${API_PORT}`;
  }

  if (Platform.OS === 'android' && !Constants.isDevice) {
    // Android emulator — host machine is always 10.0.2.2
    return `http://10.0.2.2:${API_PORT}`;
  }

  // 5. Last resort in dev
  return `http://localhost:${API_PORT}`;
}

/** Resolved at call time so physical devices use Metro's LAN IP, not localhost. */
export function getApiBase(): string {
  return resolveApiBase();
}

/** Snapshot at import — use getApiBase() when building URLs after app load. */
export const API_BASE = getApiBase();

export const AUTH_TOKEN_KEY = 'auth_token';
export const AUTH_USER_KEY = 'auth_user';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type SessionInvalidHandler = (code?: string, token?: string) => void;
let onSessionInvalid: SessionInvalidHandler | null = null;

/** Register a handler for DEVICE_MISMATCH / revoked sessions */
export function setOnSessionInvalid(handler: SessionInvalidHandler | null) {
  onSessionInvalid = handler;
}

const DEFAULT_FETCH_TIMEOUT_MS = 12_000;
/** Render cold start + Brevo send often exceeds 12s — auth must wait longer. */
export const AUTH_FETCH_TIMEOUT_MS = 45_000;
/** Uploads move real bytes over mobile data — they need more room than reads. */
export const UPLOAD_FETCH_TIMEOUT_MS = 60_000;

const WARM_UP_INTERVAL_MS = 60_000;
let lastWarmUpAt = 0;

/**
 * Fire-and-forget ping so a sleeping Render instance starts booting while the
 * user is still typing or picking a Google account, not after they tap.
 */
export function warmUpServer(): void {
  const now = Date.now();
  if (now - lastWarmUpAt < WARM_UP_INTERVAL_MS) return;
  lastWarmUpAt = now;
  fetch(`${getApiBase()}/health`, { method: 'GET' }).catch(() => undefined);
}

/**
 * `fetch` that always settles. Anything that talks to the API must go through
 * this (or `apiRequest`) — a bare `fetch` can hang until the OS TCP timeout,
 * which leaves screens stuck on a spinner for minutes.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    const aborted =
      (err instanceof Error && err.name === 'AbortError') ||
      controller.signal.aborted;
    if (aborted && !externalSignal?.aborted) {
      throw new Error(USER_ERROR.offline);
    }
    throw new Error(USER_ERROR.offline);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Concurrent identical GETs collapse into one request. Several screens and
 * contexts ask for the same data (e.g. /api/users/me) on startup, which used to
 * multiply into a burst against the API for no benefit.
 */
const inflightGets = new Map<string, Promise<Record<string, unknown>>>();

async function apiFetch(
  path: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
) {
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET' && !options.signal) {
    const key = `${path}|${(options.headers as Record<string, string>)?.Authorization || ''}`;
    const existing = inflightGets.get(key);
    if (existing) return existing;
    const run = apiFetchUncoalesced(path, options, timeoutMs).finally(() => {
      inflightGets.delete(key);
    });
    inflightGets.set(key, run);
    return run;
  }
  return apiFetchUncoalesced(path, options, timeoutMs);
}

function bearerFrom(headers: RequestInit['headers']): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) {
    const raw = headers.get('authorization') || '';
    return raw.startsWith('Bearer ') ? raw.slice(7) : null;
  }
  const map = headers as Record<string, string>;
  const raw = map.Authorization || map.authorization || '';
  return raw.startsWith('Bearer ') ? raw.slice(7) : null;
}

async function isCurrentToken(token: string): Promise<boolean> {
  try {
    return (await readAuthToken()) === token;
  } catch {
    return false;
  }
}

function decodeJwtIdentity(token: string): { userId: string; deviceId: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const raw = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = raw.length % 4 === 0 ? '' : '='.repeat(4 - (raw.length % 4));
    const b64 = raw + pad;
    let json = '';
    if (typeof globalThis.atob === 'function') {
      json = globalThis.atob(b64);
    } else {
      const Buf = (globalThis as { Buffer?: { from: (s: string, enc: string) => { toString: (enc: string) => string } } }).Buffer ?? null;
      if (!Buf) return null;
      json = Buf.from(b64, 'base64').toString('utf8');
    }
    const payload = JSON.parse(json) as { userId?: unknown; deviceId?: unknown };
    const userId = String(payload?.userId || '').trim();
    const deviceId = String(payload?.deviceId || '').trim();
    if (!userId || !deviceId) return null;
    return { userId, deviceId };
  } catch {
    return null;
  }
}

/**
 * Guard against stale/cached `X-Auth-Token` headers (e.g. iOS NSURLCache)
 * overwriting the active account's JWT with a different user or device token.
 */
export function shouldAcceptRenewedToken(usedToken: string, renewed: string): boolean {
  if (!usedToken || !renewed || usedToken === renewed) return false;
  const used = decodeJwtIdentity(usedToken);
  const next = decodeJwtIdentity(renewed);
  if (!used || !next) return false;
  return used.userId === next.userId && used.deviceId === next.deviceId;
}

/** Only replace the token the request was made with — and only for the same user & device. */
async function storeRenewedToken(usedToken: string, renewed: string): Promise<void> {
  try {
    if (!shouldAcceptRenewedToken(usedToken, renewed)) {
      console.warn('[Auth] Ignored mismatched X-Auth-Token renewal header');
      return;
    }
    if (await isCurrentToken(usedToken)) {
      await writeAuthToken(renewed);
    }
  } catch {
    /* next renewal retries */
  }
}

let appVersionHeadersCache: Record<string, string> | null = null;

/** Lets the admin panel see which app version each user runs */
function appVersionHeaders(): Record<string, string> {
  if (appVersionHeadersCache) return appVersionHeadersCache;
  const headers: Record<string, string> = {};
  if (Platform.OS === 'ios' || Platform.OS === 'android') {
    let version = '';
    let build = '';
    try {
      const Application = require('expo-application');
      version = Application.nativeApplicationVersion || '';
      build = Application.nativeBuildVersion || '';
    } catch {
      /* fall back to app.json */
    }
    version = version || Constants.expoConfig?.version || '';
    if (version) headers['X-App-Version'] = String(version).slice(0, 32);
    if (build) headers['X-App-Build'] = String(build).slice(0, 32);
    headers['X-App-Platform'] = Platform.OS;
  }
  appVersionHeadersCache = headers;
  return headers;
}

async function apiFetchUncoalesced(
  path: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
) {
  await waitForRemoteServerHydration();
  const baseHeaders = options.headers;
  const usedToken = bearerFrom(baseHeaders);
  const isAuthGet =
    Boolean(usedToken) && (options.method || 'GET').toUpperCase() === 'GET';
  const withVersion: RequestInit =
    !baseHeaders || (typeof baseHeaders === 'object' && !Array.isArray(baseHeaders) && !(baseHeaders instanceof Headers))
      ? {
          ...options,
          ...(isAuthGet ? { cache: 'no-store' as RequestCache } : {}),
          headers: {
            ...appVersionHeaders(),
            ...(isAuthGet
              ? { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache' }
              : {}),
            ...((baseHeaders as Record<string, string>) || {}),
          },
        }
      : isAuthGet
        ? { ...options, cache: 'no-store' as RequestCache }
        : options;

  const prevBase = getApiBase();
  let res: Response;
  try {
    res = await fetchWithTimeout(`${prevBase}${path}`, withVersion, timeoutMs);
  } catch (err) {
    if (!options.signal?.aborted) {
      const switched = await tryFailoverOnNetworkError(prevBase);
      const nextBase = getApiBase();
      if (switched && nextBase !== prevBase) {
        res = await fetchWithTimeout(`${nextBase}${path}`, withVersion, timeoutMs);
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }

  if (
    (res.status === 502 || res.status === 503 || res.status === 504) &&
    !options.signal?.aborted
  ) {
    const switched = await tryFailoverOnNetworkError(prevBase);
    const nextBase = getApiBase();
    if (switched && nextBase !== prevBase) {
      res = await fetchWithTimeout(`${nextBase}${path}`, withVersion, timeoutMs);
    }
  }

  let data: Record<string, unknown> = {};
  try {
    data = await res.json();
  } catch {
    /* empty */
  }

  if (!res.ok) {
    const code = typeof data.code === 'string' ? data.code : undefined;
    const message = (data.error as string) || `Request failed (${res.status})`;

    if (
      (code === 'DEVICE_MISMATCH' || code === 'INVALID_TOKEN') &&
      usedToken &&
      (await isCurrentToken(usedToken))
    ) {
      // Only invalidate when the failed request carried the currently active
      // session token — never let a stale request from a prior account wipe a
      // brand-new login.
      onSessionInvalid?.(code, usedToken);
    }

    throw new ApiError(
      userFacingMessage({ message, code, status: res.status }, USER_ERROR.generic),
      res.status,
      code,
    );
  }

  const renewed = res.headers?.get?.('x-auth-token');
  if (renewed && usedToken) void storeRenewedToken(usedToken, renewed);

  return data;
}

export async function apiGoogleLogin(
  idToken: string,
  options?: { forceTransfer?: boolean }
): Promise<{ success: boolean; token: string; user: any }> {
  const deviceId = await getOrCreateDeviceId();
  const { peekPendingReferralCode, captureInstallReferrerOnce } = await import(
    './pendingReferral'
  );
  await captureInstallReferrerOnce();
  const referralCode = await peekPendingReferralCode();
  return apiFetch(
    '/api/auth/google',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken,
        deviceId,
        forceTransfer: Boolean(options?.forceTransfer),
        ...(referralCode ? { referralCode } : {}),
      }),
    },
    AUTH_FETCH_TIMEOUT_MS,
  ) as Promise<{ success: boolean; token: string; user: any }>;
}

export async function apiSendOTP(email: string): Promise<{
  success: boolean;
  message: string;
  resendCooldownSeconds?: number;
  devMode?: boolean;
}> {
  return apiFetch(
    '/api/auth/send-otp',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    },
    AUTH_FETCH_TIMEOUT_MS,
  ) as Promise<{
    success: boolean;
    message: string;
    resendCooldownSeconds?: number;
    devMode?: boolean;
  }>;
}

export async function apiVerifyOTP(
  email: string,
  otp: string,
  options?: { forceTransfer?: boolean }
): Promise<{ success: boolean; token: string; user: any }> {
  const deviceId = await getOrCreateDeviceId();
  const { peekPendingReferralCode, captureInstallReferrerOnce } = await import(
    './pendingReferral'
  );
  await captureInstallReferrerOnce();
  const referralCode = await peekPendingReferralCode();
  return apiFetch(
    '/api/auth/verify-otp',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        otp,
        deviceId,
        forceTransfer: Boolean(options?.forceTransfer),
        ...(referralCode ? { referralCode } : {}),
      }),
    },
    AUTH_FETCH_TIMEOUT_MS,
  ) as Promise<{ success: boolean; token: string; user: any }>;
}

/** OTP-verified move of the session onto this device */
export async function apiTransferDevice(
  email: string,
  otp: string
): Promise<{ success: boolean; token: string; user: any }> {
  const deviceId = await getOrCreateDeviceId();
  return apiFetch('/api/auth/transfer-device', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, otp, deviceId }),
  }) as Promise<{ success: boolean; token: string; user: any }>;
}

export async function apiLogout(token: string): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    // Still clear local session even if network fails
  }
}

/**
 * Upgrade JWT/device binding from a legacy installation UUID to the stable
 * hardware device id — call while still logged in so reinstall won't look "new".
 */
export async function apiSyncDevice(
  token: string
): Promise<{ success: boolean; synced?: boolean; token: string; user: any } | null> {
  const { getOrCreateDeviceId, peekJwtDeviceId } = await import('./device');
  const deviceId = await getOrCreateDeviceId();
  const jwtDevice = peekJwtDeviceId(token);
  if (jwtDevice && jwtDevice === deviceId) {
    return null; // already bound to stable id
  }
  return apiFetch('/api/auth/sync-device', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ deviceId }),
  }) as Promise<{ success: boolean; synced?: boolean; token: string; user: any }>;
}

export async function saveAuthSession(token: string, user: object): Promise<void> {
  await writeAuthToken(token);
  await AsyncStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
}

export async function apiRequest(
  path: string,
  token: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<any> {
  return apiFetch(
    path,
    {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    },
    timeoutMs,
  );
}
