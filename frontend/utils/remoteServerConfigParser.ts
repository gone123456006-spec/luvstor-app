/**
 * Pure parser and validator for dynamic remote server configuration JSON.
 *
 * Supports both:
 * 1) Single-primary format: `{ "apiUrl": "https://...", "fallbackUrls": [...] }`
 * 2) Multi-account slot format:
 *    `{ "active": "account1", "servers": { "account1": "https://...", "account2": "https://..." } }`
 *
 * Zero React Native / Node imports and erasable TypeScript syntax only so it
 * can be imported directly by both Metro/RN and `node --test`.
 */

export interface RemoteServerConfig {
  apiUrl: string;
  mediaUrl: string;
  shareUrl: string;
  fallbackUrls: string[];
  activeSlot?: string;
  servers?: Record<string, string>;
  version?: number;
  updatedAt?: string;
}

const MAX_FALLBACK_URLS = 5;
const MAX_UPDATED_AT_LEN = 64;

const BLOCKED_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '[::1]',
]);

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (!lower) return true;
  if (BLOCKED_HOSTS.has(lower)) return true;
  if (lower.endsWith('.local')) return true;
  return false;
}

/**
 * Validate and normalize an HTTPS origin URL.
 * Returns `https://host[:port]` with no trailing slash, path, query, or fragment.
 */
export function normalizeHttpsOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (isBlockedHostname(parsed.hostname)) return null;

  return parsed.origin;
}

/**
 * Parse a comma- or whitespace-separated env string (or array) of fallback HTTPS origins.
 * Deduplicates, strips paths, removes `excludeOrigin`, and caps at 5 items.
 */
export function parseFallbackUrlsEnv(
  raw: unknown,
  excludeOrigin?: string | null,
): string[] {
  const items: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\s,]+/)
      : [];

  const excluded = excludeOrigin ? normalizeHttpsOrigin(excludeOrigin) : null;
  const out: string[] = [];

  for (const item of items) {
    if (out.length >= MAX_FALLBACK_URLS) break;
    const normalized = normalizeHttpsOrigin(item);
    if (!normalized || normalized === excluded) continue;
    if (!out.includes(normalized)) {
      out.push(normalized);
    }
  }

  return out;
}

/**
 * Validate the remote JSON config URL itself (e.g., GitHub Gist raw URL).
 */
export function isValidRemoteConfigUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (isBlockedHostname(parsed.hostname)) return false;
  return true;
}

/**
 * Append a time-bucketed cache-busting query param (`_t`) so CDN-backed hosts
 * such as GitHub Gist raw URLs reflect edits quickly without bypassing caching
 * on every single request.
 */
export function buildCacheBustedConfigUrl(
  configUrl: string,
  nowMs: number = Date.now(),
  bucketMs: number = 30_000,
): string {
  const parsed = new URL(configUrl.trim());
  const safeBucket = bucketMs > 0 ? bucketMs : 30_000;
  parsed.searchParams.set('_t', String(Math.floor(nowMs / safeBucket)));
  return parsed.toString();
}

/**
 * Parse and sanitize a remote server config payload (object or JSON string).
 * Supports both single-primary (`apiUrl`) and named multi-account (`active` + `servers`) formats.
 * Returns `null` if the payload is malformed or has no valid HTTPS server URL.
 */
export function parseRemoteServerConfig(raw: unknown): RemoteServerConfig | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return null;
  }

  const record = obj as Record<string, unknown>;

  // Parse optional named servers map: { account1: "https://...", account2: "https://..." }
  const servers: Record<string, string> = {};
  const serverEntries: Array<[string, string]> = [];
  if (record.servers && typeof record.servers === 'object' && !Array.isArray(record.servers)) {
    for (const [rawKey, rawVal] of Object.entries(record.servers as Record<string, unknown>)) {
      const key = rawKey.trim();
      const origin = normalizeHttpsOrigin(rawVal);
      if (!key || !origin) continue;
      servers[key] = origin;
      serverEntries.push([key, origin]);
    }
  }

  // Resolve primary apiUrl and optional activeSlot
  const requestedSlot =
    typeof record.active === 'string' ? record.active.trim() : '';
  const explicitApiUrl = normalizeHttpsOrigin(record.apiUrl);

  let apiUrl: string | null = null;
  let activeSlot: string | undefined;

  if (requestedSlot && servers[requestedSlot]) {
    apiUrl = servers[requestedSlot];
    activeSlot = requestedSlot;
  } else if (explicitApiUrl) {
    apiUrl = explicitApiUrl;
    const matched = serverEntries.find(([, origin]) => origin === explicitApiUrl);
    if (matched) activeSlot = matched[0];
  } else if (serverEntries.length > 0) {
    activeSlot = serverEntries[0][0];
    apiUrl = serverEntries[0][1];
  }

  if (!apiUrl) return null;

  const mediaUrl = normalizeHttpsOrigin(record.mediaUrl) ?? apiUrl;
  const shareUrl = normalizeHttpsOrigin(record.shareUrl) ?? apiUrl;

  const fallbackUrls: string[] = [];
  const pushFallback = (origin: string | null) => {
    if (!origin || origin === apiUrl) return;
    if (fallbackUrls.length >= MAX_FALLBACK_URLS) return;
    if (!fallbackUrls.includes(origin)) {
      fallbackUrls.push(origin);
    }
  };

  if (Array.isArray(record.fallbackUrls)) {
    for (const item of record.fallbackUrls) {
      pushFallback(normalizeHttpsOrigin(item));
    }
  }
  for (const [, origin] of serverEntries) {
    pushFallback(origin);
  }

  const version =
    typeof record.version === 'number' &&
    Number.isFinite(record.version) &&
    record.version > 0
      ? record.version
      : undefined;

  const updatedAtRaw =
    typeof record.updatedAt === 'string' ? record.updatedAt.trim() : '';
  const updatedAt = updatedAtRaw
    ? updatedAtRaw.slice(0, MAX_UPDATED_AT_LEN)
    : undefined;

  return {
    apiUrl,
    mediaUrl,
    shareUrl,
    fallbackUrls,
    ...(activeSlot !== undefined ? { activeSlot } : {}),
    ...(serverEntries.length > 0 ? { servers } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}
