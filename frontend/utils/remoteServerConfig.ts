/**
 * Dynamic remote backend URL switcher (multi-account ready).
 *
 * Reads a public HTTPS JSON config file (e.g., GitHub Gist raw URL) set via
 * `EXPO_PUBLIC_REMOTE_CONFIG_URL`, caches the last valid config in AsyncStorage
 * for instant cold-boot, refreshes periodically, and fails over automatically on
 * network/502/503/504 errors — including baked `EXPO_PUBLIC_FALLBACK_API_URLS`
 * (e.g., a second Render account) with zero APK rebuilds.
 *
 * Dependency rule: must NOT import `./api.ts` (uses native `fetch` directly).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import {
  buildCacheBustedConfigUrl,
  isValidRemoteConfigUrl,
  normalizeHttpsOrigin,
  parseFallbackUrlsEnv,
  parseRemoteServerConfig,
  type RemoteServerConfig,
} from './remoteServerConfigParser';

const STORAGE_KEY = 'luvstor_remote_server_config_v1';

const FETCH_TIMEOUT_MS = 6_000;
/** Render Free tier can take several seconds to wake from sleep. */
const HEALTH_PROBE_TIMEOUT_MS = 12_000;
const MIN_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const FAILOVER_COOLDOWN_MS = 20_000;
const HYDRATION_WAIT_CAP_MS = 350;

type ServerChangeListener = (apiUrl: string) => void;

let activeConfig: RemoteServerConfig | null = null;
let ephemeralFailoverUrl: string | null = null;
let hydrated = false;
let hydrationPromise: Promise<void> | null = null;
let inflightRefresh: Promise<boolean> | null = null;
let lastFetchedAt = 0;
let inflightFailover: Promise<boolean> | null = null;
let lastFailoverAt = 0;
let appStateBound = false;

const listeners = new Set<ServerChangeListener>();

/** Returns the validated HTTPS remote config JSON URL, or null if unset/invalid. */
export function getConfiguredRemoteConfigUrl(): string | null {
  const raw = process.env.EXPO_PUBLIC_REMOTE_CONFIG_URL?.trim();
  if (!raw || !isValidRemoteConfigUrl(raw)) return null;
  return raw;
}

/** Returns validated fallback HTTPS origins baked via `EXPO_PUBLIC_FALLBACK_API_URLS`. */
export function getBakedFallbackUrls(): string[] {
  return parseFallbackUrlsEnv(process.env.EXPO_PUBLIC_FALLBACK_API_URLS);
}

/**
 * Dynamic server switching is active when either `EXPO_PUBLIC_REMOTE_CONFIG_URL`
 * or `EXPO_PUBLIC_FALLBACK_API_URLS` is configured.
 * In `__DEV__` mode it stays disabled unless `EXPO_PUBLIC_ENABLE_REMOTE_CONFIG_IN_DEV === '1'`
 * so local Metro LAN development is never hijacked.
 */
export function isRemoteServerConfigEnabled(): boolean {
  const hasRemoteUrl = Boolean(getConfiguredRemoteConfigUrl());
  const hasBakedFallbacks = getBakedFallbackUrls().length > 0;
  if (!hasRemoteUrl && !hasBakedFallbacks) return false;
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    return process.env.EXPO_PUBLIC_ENABLE_REMOTE_CONFIG_IN_DEV === '1';
  }
  return true;
}

export function getRemoteApiUrl(): string | null {
  if (!isRemoteServerConfigEnabled()) return null;
  return ephemeralFailoverUrl || activeConfig?.apiUrl || null;
}

export function getRemoteMediaUrl(): string | null {
  if (!isRemoteServerConfigEnabled()) return null;
  return (
    ephemeralFailoverUrl ||
    activeConfig?.mediaUrl ||
    activeConfig?.apiUrl ||
    null
  );
}

export function getRemoteShareUrl(): string | null {
  if (!isRemoteServerConfigEnabled()) return null;
  return (
    ephemeralFailoverUrl ||
    activeConfig?.shareUrl ||
    activeConfig?.apiUrl ||
    null
  );
}

/** Deduplicated fallback origins excluding the currently active API URL. */
export function getRemoteFallbackUrls(): string[] {
  if (!isRemoteServerConfigEnabled()) return [];
  const active = getRemoteApiUrl();
  const out: string[] = [];
  for (const url of [
    ...(activeConfig?.fallbackUrls || []),
    ...getBakedFallbackUrls(),
  ]) {
    if (!url || url === active) continue;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/** Subscribe to active backend API URL changes (e.g., to reconnect Socket.IO). */
export function subscribeRemoteServerChange(
  listener: ServerChangeListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyIfChanged(prevApiUrl: string | null): void {
  const next = getRemoteApiUrl();
  if (!next || next === prevApiUrl) return;
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      /* keep other subscribers healthy */
    }
  });
}

async function fetchWithAbort(
  url: string,
  timeoutMs: number,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Concurrently probe all candidate origins against `/health` and resolve with
 * the first healthy one. Aborts remaining probes as soon as a winner responds.
 */
async function findFirstHealthyFallback(
  candidates: string[],
): Promise<string | null> {
  if (candidates.length === 0) return null;

  const controllers = candidates.map(() => new AbortController());
  const timers = controllers.map((ctrl) =>
    setTimeout(() => ctrl.abort(), HEALTH_PROBE_TIMEOUT_MS),
  );

  const cleanup = () => {
    timers.forEach((t) => clearTimeout(t));
    controllers.forEach((ctrl) => {
      try {
        ctrl.abort();
      } catch {
        /* ignore */
      }
    });
  };

  try {
    const probes = candidates.map(async (origin, idx) => {
      const res = await fetch(`${origin}/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controllers[idx].signal,
      });
      if (!res.ok) {
        throw new Error(`Health check failed (${res.status})`);
      }
      return origin;
    });
    return await Promise.any(probes);
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

/** Load last-known valid remote config from AsyncStorage (instant cold-start). */
export function hydrateRemoteServerConfig(): Promise<void> {
  if (
    !isRemoteServerConfigEnabled() ||
    !getConfiguredRemoteConfigUrl() ||
    hydrated
  ) {
    return Promise.resolve();
  }
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    const prev = getRemoteApiUrl();
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw && !activeConfig) {
        const parsed = parseRemoteServerConfig(raw);
        if (parsed) {
          activeConfig = parsed;
          notifyIfChanged(prev);
        }
      }
    } catch {
      /* ignore storage errors */
    } finally {
      hydrated = true;
      hydrationPromise = null;
    }
  })();

  return hydrationPromise;
}

/**
 * Wait briefly for AsyncStorage hydration so the very first API call uses the
 * cached server URL without stalling boot if storage is slow.
 */
export async function waitForRemoteServerHydration(): Promise<void> {
  if (
    !isRemoteServerConfigEnabled() ||
    !getConfiguredRemoteConfigUrl() ||
    hydrated
  ) {
    return;
  }
  await Promise.race([
    hydrateRemoteServerConfig(),
    new Promise<void>((resolve) => {
      setTimeout(resolve, HYDRATION_WAIT_CAP_MS);
    }),
  ]);
}

/**
 * Fetch the latest remote config JSON, validate it, cache it, and notify
 * subscribers if the active API URL changed.
 *
 * Returns `true` if the active API URL changed.
 */
export async function refreshRemoteServerConfig(opts?: {
  force?: boolean;
  timeoutMs?: number;
}): Promise<boolean> {
  if (!isRemoteServerConfigEnabled()) return false;
  const configUrl = getConfiguredRemoteConfigUrl();
  if (!configUrl) return false;

  if (!opts?.force && Date.now() - lastFetchedAt < MIN_REFRESH_INTERVAL_MS) {
    return false;
  }
  if (inflightRefresh) return inflightRefresh;

  const timeoutMs = opts?.timeoutMs ?? FETCH_TIMEOUT_MS;
  inflightRefresh = (async () => {
    const prevApiUrl = getRemoteApiUrl();
    try {
      const url = buildCacheBustedConfigUrl(configUrl);
      const res = await fetchWithAbort(url, timeoutMs, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return false;

      const text = await res.text();
      const parsed = parseRemoteServerConfig(text);
      if (!parsed) return false;

      lastFetchedAt = Date.now();
      ephemeralFailoverUrl = null;
      activeConfig = parsed;

      try {
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      } catch {
        /* ignore cache write failure */
      }

      notifyIfChanged(prevApiUrl);
      return getRemoteApiUrl() !== prevApiUrl;
    } catch {
      return false;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

/**
 * Called on network errors, 502/503/504 responses, or repeated socket failures.
 * 1) Force-refreshes the remote JSON link if configured.
 * 2) Otherwise probes configured + baked fallback server URLs concurrently.
 *
 * Returns `true` if the active API URL switched to a different host.
 */
export async function tryFailoverOnNetworkError(
  failedBase?: string,
): Promise<boolean> {
  if (!isRemoteServerConfigEnabled()) return false;
  if (inflightFailover) return inflightFailover;
  if (Date.now() - lastFailoverAt < FAILOVER_COOLDOWN_MS) return false;

  lastFailoverAt = Date.now();
  inflightFailover = (async () => {
    try {
      const failedOrigin =
        normalizeHttpsOrigin(failedBase) ?? getRemoteApiUrl();

      if (getConfiguredRemoteConfigUrl()) {
        await refreshRemoteServerConfig({ force: true });
        const afterRefresh = getRemoteApiUrl();
        if (afterRefresh && afterRefresh !== failedOrigin) {
          return true;
        }
      }

      const candidates: string[] = [];
      for (const candidate of [
        ...(activeConfig?.fallbackUrls || []),
        ...getBakedFallbackUrls(),
      ]) {
        if (!candidate || candidate === failedOrigin) continue;
        if (!candidates.includes(candidate)) candidates.push(candidate);
      }

      const healthy = await findFirstHealthyFallback(candidates);
      if (healthy) {
        const prev = getRemoteApiUrl();
        ephemeralFailoverUrl = healthy;
        notifyIfChanged(prev);
        return getRemoteApiUrl() !== prev;
      }

      return false;
    } catch {
      return false;
    } finally {
      inflightFailover = null;
    }
  })();

  return inflightFailover;
}

/**
 * Initialize remote server config on app startup: hydrate cache immediately,
 * refresh latest JSON in the background, and refresh when returning to foreground.
 */
export function initRemoteServerConfig(): void {
  if (!isRemoteServerConfigEnabled() || !getConfiguredRemoteConfigUrl()) return;

  void hydrateRemoteServerConfig().then(() =>
    refreshRemoteServerConfig({ force: true }),
  );

  if (!appStateBound) {
    appStateBound = true;
    AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshRemoteServerConfig();
      }
    });
  }
}
