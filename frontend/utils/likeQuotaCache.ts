import { fetchWithTimeout, getApiBase } from './api';

export type LikeQuota = {
  unlimited: boolean;
  limit: number | null;
  used: number | null;
  remaining: number | null;
  resetAt: string | null;
};

let cachedQuota: LikeQuota | null = null;
let inflightRefresh: Promise<LikeQuota | null> | null = null;

export function getCachedLikeQuota(): LikeQuota | null {
  if (!cachedQuota) return null;
  // Auto-clear expired 24h window so UI never stays stale past reset time
  if (
    !cachedQuota.unlimited &&
    cachedQuota.resetAt &&
    !Number.isNaN(new Date(cachedQuota.resetAt).getTime()) &&
    Date.now() >= new Date(cachedQuota.resetAt).getTime()
  ) {
    cachedQuota = {
      ...cachedQuota,
      used: 0,
      remaining: cachedQuota.limit ?? 10,
      resetAt: null,
    };
  }
  return cachedQuota;
}

export function setCachedLikeQuota(quota: Partial<LikeQuota> | null | undefined) {
  if (!quota) return;
  cachedQuota = {
    unlimited: !!quota.unlimited,
    limit: quota.limit ?? (quota.unlimited ? null : 10),
    used: quota.used ?? (quota.unlimited ? null : 0),
    remaining: quota.remaining ?? (quota.unlimited ? null : 10),
    resetAt: quota.resetAt ?? null,
  };
}

export function markDailyLikeLimitReached(data?: {
  limit?: number;
  used?: number;
  resetAt?: string | null;
}) {
  cachedQuota = {
    unlimited: false,
    limit: data?.limit ?? 10,
    used: data?.used ?? data?.limit ?? 10,
    remaining: 0,
    resetAt: data?.resetAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  };
}

export function clearCachedLikeQuota() {
  cachedQuota = null;
}

/** True when the client knows the free daily like limit is currently exhausted. */
export function isDailyLikeLimitReachedLocally(): boolean {
  const q = getCachedLikeQuota();
  if (!q || q.unlimited) return false;
  return typeof q.remaining === 'number' && q.remaining <= 0;
}

export async function refreshLikeQuota(token: string): Promise<LikeQuota | null> {
  if (!token) return null;
  if (inflightRefresh) return inflightRefresh;
  inflightRefresh = (async () => {
    try {
      const res = await fetchWithTimeout(`${getApiBase()}/api/friends/like-quota`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return cachedQuota;
      const data = await res.json();
      setCachedLikeQuota(data);
      return cachedQuota;
    } catch {
      return cachedQuota;
    } finally {
      inflightRefresh = null;
    }
  })();
  return inflightRefresh;
}
