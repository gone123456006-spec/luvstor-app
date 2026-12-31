/**
 * Pure parser and validator for dynamic remote server configuration JSON.
 *
 * Zero React Native / Node imports and erasable TypeScript syntax only so it
 * can be imported directly by both Metro/RN and `node --test`.
 */

export interface RemoteServerConfig {
  apiUrl: string;
  mediaUrl: string;
  shareUrl: string;
  fallbackUrls: string[];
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
 * Returns `null` if the payload is malformed or missing a valid HTTPS `apiUrl`.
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
  const apiUrl = normalizeHttpsOrigin(record.apiUrl);
  if (!apiUrl) return null;

  const mediaUrl = normalizeHttpsOrigin(record.mediaUrl) ?? apiUrl;
  const shareUrl = normalizeHttpsOrigin(record.shareUrl) ?? apiUrl;

  const fallbackUrls: string[] = [];
  if (Array.isArray(record.fallbackUrls)) {
    for (const item of record.fallbackUrls) {
      if (fallbackUrls.length >= MAX_FALLBACK_URLS) break;
      const normalized = normalizeHttpsOrigin(item);
      if (!normalized || normalized === apiUrl) continue;
      if (!fallbackUrls.includes(normalized)) {
        fallbackUrls.push(normalized);
      }
    }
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
    ...(version !== undefined ? { version } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}
