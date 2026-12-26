import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { apiRequest } from './api';
import { mediaIdentity, resolveMediaUrl } from './media';
import { resolveShowMe } from './showMe';
import { isLiveSubscriptionBadge } from './subscriptions';
import { userFacingMessage } from './userFacingError';

/**
 * Profiles per discovery batch. The backend runs its 7-day fresh rotation over
 * one batch at a time, so the same size is used for the first load and for
 * every appended page.
 */
export const NEARBY_BATCH_SIZE = 25;
/** Append page size for infinite scroll */
export const NEARBY_PAGE_SIZE = NEARBY_BATCH_SIZE;
/**
 * Cap on the ids sent back as "already shown this session". Mirrors the server
 * limit and keeps the request URL under the HTTP header size limit on very long
 * scroll sessions. The most recent ids are the ones that matter, so keep those.
 */
export const NEARBY_MAX_EXCLUDE = 300;

export interface NearbyUser {
  id: string;
  publicId?: string;
  name: string;
  age: number;
  bio: string;
  photo: string;
  photos?: string[];
  coverPhoto?: string;
  gender: string;
  interests: string[];
  height?: number | null;
  relationshipGoal?: string;
  showMe?: string;
  isOnline: boolean;
  lastSeen?: Date;
  distance?: number;
  distanceKm?: string;
  friendshipStatus?: string;
  areFriends?: boolean;
  iLiked?: boolean;
  theyLiked?: boolean;
  source?: 'nearby' | 'random' | 'for_you';
  subscriptionBadge?: string | null;
  subscriptionExpiresAt?: string | null;
  photoVerified?: boolean;
  matchScore?: number;
  matchReasons?: string[];
  nearbyLowPriority?: boolean;
  nearbyLane?: 'incoming' | 'fresh' | 'friends' | 'passed' | 'waiting';
  /** True for the 50 additional Discover users until ₹49/week Discover Plus is verified */
  discoverPremiumLocked?: boolean;
}

export type NearbyLane = NonNullable<NearbyUser['nearbyLane']>;

const LANE_ORDER: Record<NearbyLane, number> = {
  incoming: 0,
  fresh: 1,
  passed: 2,
  waiting: 3,
  friends: 4,
};

export function nearbyLaneForUser(
  user: NearbyUser,
  rel?: {
    status?: string;
    iLiked?: boolean;
    theyLiked?: boolean;
    areFriends?: boolean;
  } | null,
): NearbyLane {
  const friends = rel ? !!rel.areFriends : !!user.areFriends;
  const iLiked = rel ? !!rel.iLiked : !!user.iLiked;
  const theyLiked = rel ? !!rel.theyLiked : !!user.theyLiked;
  const status = rel?.status || user.friendshipStatus || 'stranger';
  if (friends || status === 'friends' || status === 'mutual_match') return 'friends';
  if (theyLiked && !iLiked) return 'incoming';
  if (iLiked) return 'waiting';
  if (status === 'declined' || !!user.nearbyLowPriority) return 'passed';
  return 'fresh';
}

function sortMetres(u: NearbyUser): number {
  const metres = Number(u.distance);
  if (Number.isFinite(metres) && metres >= 0) return metres;
  const km = Number(String(u.distanceKm || '').replace(/\s*km$/i, ''));
  if (Number.isFinite(km) && km >= 0) return km * 1000;
  return Number.POSITIVE_INFINITY;
}

/** Nearby first; closest km at the top; liked then friends sink. */
export function sortNearbyByLane<T extends NearbyUser>(
  users: T[],
  relById?: Record<string, { status?: string; iLiked?: boolean; theyLiked?: boolean; areFriends?: boolean }>,
): T[] {
  return users
    .map((user, index) => ({ user, index }))
    .sort((a, b) => {
      // Standard Discover users (1–50) always stay ahead of the 50 additional locked users
      const pa = a.user.discoverPremiumLocked ? 1 : 0;
      const pb = b.user.discoverPremiumLocked ? 1 : 0;
      if (pa !== pb) return pa - pb;
      const ra = a.user.source === 'random' ? 1 : 0;
      const rb = b.user.source === 'random' ? 1 : 0;
      if (ra !== rb) return ra - rb;
      const laneA =
        LANE_ORDER[nearbyLaneForUser(a.user, relById?.[a.user.id])] ??
        LANE_ORDER.fresh;
      const laneB =
        LANE_ORDER[nearbyLaneForUser(b.user, relById?.[b.user.id])] ??
        LANE_ORDER.fresh;
      if (laneA !== laneB) return laneA - laneB;
      const da = sortMetres(a.user);
      const db = sortMetres(b.user);
      if (da !== db) return da - db;
      return a.index - b.index;
    })
    .map((row) => row.user);
}

/** Nearby list shows 1–100 km only (in-radius profiles). */
export const NEARBY_DISTANCE_MIN_KM = 0.1;
export const NEARBY_DISTANCE_MAX_KM = 100;
export const NEARBY_RANGE_LABEL = `${NEARBY_DISTANCE_MIN_KM}–${NEARBY_DISTANCE_MAX_KM} km`;

/** True when this card belongs in the Nearby tab (1–100 km). */
export function isNearbySectionUser(u: NearbyUser): boolean {
  if (u.source === 'random' || u.source === 'for_you') return false;
  const km = parseDistanceKm(u);
  if (km == null) return true;
  return km <= NEARBY_DISTANCE_MAX_KM;
}

export function filterNearbySection<T extends NearbyUser>(users: T[]): T[] {
  return (users || []).filter(isNearbySectionUser);
}

function parseDistanceKm(u: any): number | undefined {
  const rawKm = u?.distanceKm;
  if (rawKm != null && String(rawKm).trim() !== '' && String(rawKm).trim() !== '?') {
    const cleaned = String(rawKm).replace(/\s*km$/i, '').trim();
    const n = Number(cleaned);
    if (Number.isFinite(n) && n >= 0) {
      // Metres accidentally labeled as km (Nearby is 1–100; Earth max ~20015).
      return n > 20_015 ? n / 1000 : n;
    }
  }
  const metres = Number(u?.distance);
  if (Number.isFinite(metres) && metres >= 0) {
    return metres / 1000;
  }
  return undefined;
}

/**
 * Display the API's actual km. No default/fallback 1 km.
 * Hide when missing, invalid, or outside the 100 km Nearby cap.
 */
export function nearbyKmLabel(raw: unknown): string | undefined {
  if (raw == null) return undefined;
  const cleaned = String(raw).replace(/\s*km$/i, '').trim();
  if (!cleaned || cleaned === '?' ) return undefined;
  const km = Number(cleaned);
  if (!Number.isFinite(km) || km < 0) return undefined;
  if (km > NEARBY_DISTANCE_MAX_KM) return undefined;
  if (km < 1) {
    const tenths = Math.round(km * 10) / 10;
    return (tenths < 0.1 ? 0.1 : tenths).toFixed(1);
  }
  if (Math.abs(km - Math.round(km)) < 0.05) return String(Math.round(km));
  return km.toFixed(1);
}

function formatDistanceKm(u: any): string | undefined {
  if (u?.source !== 'nearby') return undefined;
  if (u?.distanceKm == null || String(u.distanceKm).trim() === '') return undefined;
  return nearbyKmLabel(u.distanceKm);
}

/** Nearby 1–25 only. Discovery / random rows never get a km label. */
export function nearbyListKm(user: {
  source?: NearbyUser['source'];
  distanceKm?: string | null;
}): string | undefined {
  if (!user || user.source !== 'nearby') return undefined;
  return nearbyKmLabel(user.distanceKm);
}

export function mapNearbyUser(u: any): NearbyUser {
  const rawBadge = u.subscriptionBadge || u.subscription?.badge || null;
  const rawExpiresAt =
    u.subscriptionExpiresAt || u.subscription?.expiresAt || null;
  const live = isLiveSubscriptionBadge(rawBadge, rawExpiresAt);
  const source: NearbyUser['source'] =
    u.source === 'for_you'
      ? 'for_you'
      : u.source === 'random'
        ? 'random'
        : 'nearby';
  const distanceKm = formatDistanceKm({ ...u, source });

  const dpPhoto = String(u.photo || '').trim();
  const dpIdentity = dpPhoto ? mediaIdentity(dpPhoto) || dpPhoto : '';

  return {
    id: String(u.id || u._id),
    publicId: u.publicId || '',
    name: u.name || 'Unknown',
    age: u.age || 0,
    bio: u.bio || '',
    photo: dpPhoto,
    coverPhoto: u.coverPhoto || '',
    photos: Array.isArray(u.photos)
      ? u.photos
          .map((p: string) => String(p || '').trim())
          .filter((p: string) => {
            if (!p) return false;
            if (!dpIdentity) return true;
            const pid = mediaIdentity(p) || p;
            return pid !== dpIdentity;
          })
      : [],
    gender: u.gender || '',
    interests: u.interests || [],
    height: u.height ?? null,
    relationshipGoal: u.relationshipGoal || '',
    showMe: u.showMe || '',
    isOnline: !!u.isOnline,
    distance:
      source === 'nearby' &&
      u.distance != null &&
      Number.isFinite(Number(u.distance))
        ? Number(u.distance)
        : undefined,
    distanceKm,
    friendshipStatus: u.friendshipStatus || 'stranger',
    areFriends: !!u.areFriends,
    iLiked: !!u.iLiked,
    theyLiked: !!u.theyLiked,
    nearbyLowPriority: !!u.nearbyLowPriority,
    nearbyLane: u.nearbyLane,
    source,
    subscriptionBadge: live ? rawBadge : null,
    subscriptionExpiresAt: live ? rawExpiresAt : null,
    photoVerified: !!u.photoVerified,
    matchScore: Number(u.matchScore) || undefined,
    matchReasons: Array.isArray(u.matchReasons) ? u.matchReasons : undefined,
    discoverPremiumLocked: !!u.discoverPremiumLocked,
  };
}

function normalizeNearbyResponse(data: any): {
  users: NearbyUser[];
  hasMore: boolean;
} {
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.users)
      ? data.users
      : [];
  const users = list.map(mapNearbyUser);
  const hasMore =
    typeof data?.hasMore === 'boolean' ? data.hasMore : users.length > 0;
  return { users, hasMore };
}

let locInflight: Promise<{ error?: string }> | null = null;
let lastLocOkAt = 0;

/** Upload GPS once — never block the Nearby list on a fix. */
export async function uploadMyLocation(
  token: string,
  options: { preferCached?: boolean; timeoutMs?: number } = {},
): Promise<{ error?: string }> {
  if (locInflight) return locInflight;
  const preferCached = !!options.preferCached;
  if (preferCached && lastLocOkAt && Date.now() - lastLocOkAt < 45_000) {
    return {};
  }
  const timeoutMs = options.timeoutMs ?? (preferCached ? 5000 : 12000);
  locInflight = uploadMyLocationNow(token, preferCached, timeoutMs).finally(() => {
    locInflight = null;
  });
  return locInflight;
}

async function uploadMyLocationNow(
  token: string,
  preferCached: boolean,
  timeoutMs: number,
): Promise<{ error?: string }> {
  try {
    const services = await Location.hasServicesEnabledAsync();
    if (!services) {
      return {
        error: 'Turn on Location / GPS on your phone, then tap Retry.',
      };
    }

    // Only read the permission: the OS dialog is shown from explicit taps
    // (Enable Location screen / Nearby prompt), never from background feed loads.
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') {
      return {
        error: 'Location permission denied. Enable it in Settings, then tap Retry.',
      };
    }

    let latitude: number | null = null;
    let longitude: number | null = null;

    // WhatsApp-fast path: use last-known immediately on pull-to-refresh
    const last = await Location.getLastKnownPositionAsync({
      maxAge: 1000 * 60 * 30,
      requiredAccuracy: preferCached ? 5000 : 1000,
    });
    if (last) {
      latitude = last.coords.latitude;
      longitude = last.coords.longitude;
    }

    if (!preferCached || latitude == null || longitude == null) {
      try {
        const position = await Promise.race([
          Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Location timeout')), timeoutMs),
          ),
        ]);
        latitude = position.coords.latitude;
        longitude = position.coords.longitude;
      } catch {
        /* keep last-known if we already have it */
      }
    }

    if (
      latitude == null ||
      longitude == null ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      (latitude === 0 && longitude === 0)
    ) {
      return {
        error: 'Could not read your GPS. Move outdoors, enable Location, then tap Retry.',
      };
    }

    await apiRequest('/api/users/location', token, {
      method: 'PUT',
      body: JSON.stringify({ latitude, longitude }),
    });
    lastLocOkAt = Date.now();

    if (preferCached && last) {
      void (async () => {
        try {
          const fresh = await Promise.race([
            Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Location timeout')), 4000),
            ),
          ]);
          await apiRequest('/api/users/location', token, {
            method: 'PUT',
            body: JSON.stringify({
              latitude: fresh.coords.latitude,
              longitude: fresh.coords.longitude,
            }),
          });
          lastLocOkAt = Date.now();
        } catch {
          /* keep last-known; Nearby already painted */
        }
      })();
    }

    return {};
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (/permission|denied/i.test(msg)) {
      return {
        error: 'Location permission denied. Enable it in Settings, then tap Retry.',
      };
    }
    return { error: msg || 'Could not update location.' };
  }
}

export type SavedDiscoveryPrefs = {
  gender: string;
  radiusKm: number | null;
  activeWithinMinutes: number;
};

/**
 * The Discover filters the server last saw this user browsing with.
 *
 * The backend records them on every Discover request, so filters survive an app
 * restart or a reinstall without the app having to store anything itself.
 * Returns null whenever they cannot be read — callers just keep their defaults.
 */
export async function fetchSavedDiscoveryPrefs(
  token: string,
): Promise<SavedDiscoveryPrefs | null> {
  try {
    const me = await apiRequest('/api/users/me', token);
    const saved = me?.discoveryPrefs;
    if (!saved && !me?.gender && !me?.showMe) return null;
    const radiusKm = Number(saved?.radiusKm);
    return {
      gender: resolveShowMe(
        String(me?.gender || ''),
        String(me?.showMe || ''),
        String(saved?.gender || ''),
      ),
      radiusKm: Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm : null,
      activeWithinMinutes: Number(saved?.activeWithinMinutes) || 0,
    };
  } catch {
    return null;
  }
}

export type NearbyFetchOptions = {
  radiusKm?: number;
  gender?: string;
  activeWithinMinutes?: number;
  /** 'initial' = first batch of a session; 'more' = append page */
  mode?: 'initial' | 'more';
  limit?: number;
  /** Already displayed user IDs — never returned again in this session */
  excludeIds?: string[];
  /**
   * Set false for screens that only read the feed (they must not mark profiles
   * as seen and burn the viewer's daily freshness).
   */
  trackImpressions?: boolean;
};

/** Fetch nearby feed (no GPS — location must be uploaded separately). */
export async function fetchNearbyUsersPage(
  token: string,
  options: NearbyFetchOptions = {},
): Promise<{ users: NearbyUser[]; hasMore: boolean; error?: string }> {
  try {
    const radiusKm = options.radiusKm ?? 50;
    const gender = options.gender ?? 'all';
    const activeWithinMinutes = options.activeWithinMinutes ?? 0;
    const mode = options.mode ?? 'more';
    const radiusMetres = Math.round(radiusKm * 1000);

    const params = new URLSearchParams({
      radius: String(radiusMetres),
      mode,
      limit: String(options.limit ?? NEARBY_BATCH_SIZE),
    });

    if (options.trackImpressions === false) {
      params.set('track', '0');
    }

    if (gender) {
      params.set('gender', gender);
    }
    if (activeWithinMinutes > 0) {
      params.set('activeWithin', String(activeWithinMinutes));
    }
    if (options.excludeIds?.length) {
      params.set(
        'exclude',
        options.excludeIds.slice(-NEARBY_MAX_EXCLUDE).join(','),
      );
    }

    const data = await apiRequest(
      `/api/users/nearby?${params.toString()}`,
      token,
    );

    return normalizeNearbyResponse(data);
  } catch (err: any) {
    return {
      users: [],
      hasMore: false,
      error: userFacingMessage(err, "Couldn't load people nearby. Try again."),
    };
  }
}

/** Upload GPS when possible, then fetch the feed (uses saved location if GPS fails). */
export async function loadNearbyFeed(
  token: string,
  options: NearbyFetchOptions & {
    preferCachedLocation?: boolean;
    /** WhatsApp-style pull refresh: fetch feed immediately, GPS in parallel */
    refreshFast?: boolean;
  } = {},
): Promise<{
  users: NearbyUser[];
  hasMore: boolean;
  error?: string;
  locationWarning?: string;
  /** True only when the backend answered (including a genuine 0-user list). */
  ok: boolean;
}> {
  const { preferCachedLocation, refreshFast = true, ...fetchOptions } = options;

  // Never block the feed on GPS. Server last-known location is enough to
  // rank Nearby; a short cached/current fix runs in parallel.
  const locPromise = uploadMyLocation(token, {
    preferCached: refreshFast || !!preferCachedLocation,
    timeoutMs: refreshFast || preferCachedLocation ? 3500 : 12000,
  });

  const feed = await fetchNearbyUsersPage(token, fetchOptions);

  if (!feed.error) {
    void locPromise;
    return {
      users: feed.users,
      hasMore: feed.hasMore,
      ok: true,
    };
  }

  if (/location/i.test(feed.error || '')) {
    const loc = await Promise.race([
      locPromise,
      new Promise<{ error?: string }>((resolve) =>
        setTimeout(() => resolve({ error: 'Location timeout' }), 4000),
      ),
    ]);
    const retry = await fetchNearbyUsersPage(token, fetchOptions);
    if (!retry.error) {
      return {
        users: retry.users,
        hasMore: retry.hasMore,
        locationWarning: loc.error,
        ok: true,
      };
    }
    return {
      users: retry.users,
      hasMore: retry.hasMore,
      error: retry.error || loc.error || feed.error,
      locationWarning: loc.error,
      ok: false,
    };
  }

  void locPromise;
  return {
    users: feed.users,
    hasMore: feed.hasMore,
    error: feed.error,
    ok: false,
  };
}

export async function fetchNearbyUsers(
  token: string,
  radiusKm: number = 50,
  gender: string = 'all',
  activeWithinMinutes: number = 0,
): Promise<{ users: NearbyUser[]; hasMore: boolean; error?: string }> {
  try {
    return loadNearbyFeed(token, {
      radiusKm,
      gender,
      activeWithinMinutes,
      mode: 'initial',
    });
  } catch (err: any) {
    return {
      users: [],
      hasMore: false,
      error: userFacingMessage(err, "Couldn't load people nearby. Try again."),
    };
  }
}

/**
 * Search for a user by their public ID (ABCD1234 format)
 */
export async function searchUserByPublicId(
  token: string,
  publicId: string,
): Promise<{ user: NearbyUser | null; error: string | null }> {
  try {
    const cleanId = publicId.toUpperCase().trim();

    if (!/^[A-Z]{4}[0-9]{4}$/.test(cleanId)) {
      return {
        user: null,
        error: 'Invalid ID format. Expected: ABCD1234',
      };
    }

    const data: any = await apiRequest(
      `/api/users/search-by-id?publicId=${cleanId}`,
      token,
    );

    if (!data || data.error) {
      return {
        user: null,
        error: userFacingMessage(data?.error, "We couldn't find that profile."),
      };
    }

    return { user: mapNearbyUser(data), error: null };
  } catch (err: any) {
    return {
      user: null,
      error: userFacingMessage(err, "Couldn't find that person."),
    };
  }
}

const PROFILE_CACHE_PREFIX = 'luvstor.peerProfileFull.';
const PROFILE_CACHE_MAX = 200;
const profileMemory = new Map<string, NearbyUser>();

function rememberFullProfile(user: NearbyUser) {
  const id = String(user.id || '');
  if (!id) return;
  profileMemory.delete(id);
  profileMemory.set(id, user);
  if (profileMemory.size > PROFILE_CACHE_MAX) {
    const oldest = profileMemory.keys().next().value;
    if (oldest) profileMemory.delete(oldest);
  }
  AsyncStorage.setItem(PROFILE_CACHE_PREFIX + id, JSON.stringify(user)).catch(() => {});
  prefetchProfileMedia(user);
}

function prefetchProfileMedia(user: Partial<NearbyUser>) {
  const uris = [user.photo, user.coverPhoto, ...(user.photos || [])]
    .map((u) => resolveMediaUrl(u || ''))
    .filter((u): u is string => !!u);
  for (const uri of uris) Image.prefetch(uri, 'memory-disk').catch(() => {});
}

/** Last profile seen for this user (this session) — for instant display. */
export function getCachedUserProfile(userId: string): NearbyUser | null {
  return profileMemory.get(String(userId || '')) || null;
}

async function readCachedUserProfile(userId: string): Promise<NearbyUser | null> {
  const id = String(userId || '');
  const hit = profileMemory.get(id);
  if (hit) return hit;
  try {
    const raw = await AsyncStorage.getItem(PROFILE_CACHE_PREFIX + id);
    if (!raw) return null;
    const rawUser = JSON.parse(raw) as NearbyUser;
    if (!rawUser?.id) return null;
    const dpKey = rawUser.photo
      ? mediaIdentity(rawUser.photo) || rawUser.photo
      : '';
    const user: NearbyUser = {
      ...rawUser,
      photos: Array.isArray(rawUser.photos)
        ? rawUser.photos.filter((p) => {
            if (!p) return false;
            if (!dpKey) return true;
            return (mediaIdentity(p) || p) !== dpKey;
          })
        : [],
    };
    profileMemory.set(id, user);
    return user;
  } catch {
    return null;
  }
}

/** Save profile photos to disk ahead of time so they show instantly / offline. */
export function prefetchAvatars(photos: (string | null | undefined)[], limit = 40) {
  let n = 0;
  for (const raw of photos) {
    if (n >= limit) break;
    const uri = resolveMediaUrl(raw || '');
    if (!uri) continue;
    n += 1;
    Image.prefetch(uri, 'memory-disk').catch(() => {});
  }
}

/**
 * Fetch another user's public profile (includes background photos gallery).
 * Offline / server error → last saved copy, so profiles still open.
 */
export async function fetchUserProfile(
  token: string,
  userId: string,
): Promise<{ user: NearbyUser | null; error: string | null }> {
  try {
    const data: any = await apiRequest(`/api/users/profile/${userId}`, token);

    if (!data || data.error) {
      return {
        user: null,
        error: userFacingMessage(data?.error, "We couldn't find that profile."),
      };
    }

    const user: NearbyUser = {
      ...mapNearbyUser({ ...data, id: data.id || data._id || userId }),
      lastSeen: data.lastSeen,
    };
    rememberFullProfile(user);

    return { user, error: null };
  } catch (err: any) {
    const cached = await readCachedUserProfile(userId);
    if (cached) return { user: cached, error: null };
    return {
      user: null,
      error: userFacingMessage(err, "Couldn't load this profile. Try again."),
    };
  }
}
