import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    clearLegacyGlobalStorage,
    migrateAllGlobalsForAccount,
    purgeAccountChatDiskCaches,
} from './accountStorage';
import {
    apiLogout,
    apiRequest,
    AUTH_USER_KEY,
} from './api';
import { durableMediaPathFromUrl } from './media';
import { clearAuthToken, readAuthToken, writeAuthToken } from './tokenStore';
import { normalizeEmail } from './normalizeEmail';
import { withTimeout } from './withTimeout';

export { normalizeEmail };

/** Keep only durable server media refs (Mongo `/api/media/...`, legacy `/uploads/...`, or https). */
function coerceDurableMedia(raw?: string | null): string | null {
  const p = String(raw || '').trim();
  if (!p || p.startsWith('file://') || p.startsWith('content://')) return null;
  const durable = durableMediaPathFromUrl(p);
  if (durable) return durable;
  if (/^https?:\/\//i.test(p)) return p;
  return null;
}

export type StoredProfile = {
  photo?: string | null;
  /** Banner cover — independent from DP and posts */
  coverPhoto?: string | null;
  photos?: string[];
  name?: string;
  age?: string | number | null;
  gender?: string;
  /** Who this user wants to see in Nearby: Man | Woman | Other | All */
  showMe?: string;
  height?: string | number | null;
  religion?: string;
  maritalStatus?: string;
  languages?: string[];
  education?: string;
  profession?: string;
  city?: string;
  distance?: string | number;
  tagline?: string;
  bio?: string;
  interests?: string[];
  relationshipGoal?: string;
  userId?: string;
  /** Unique public ID — format ABCD1234 */
  publicId?: string;
  photoVerification?: {
    status?: string;
    photoVerified?: boolean;
    reviewNote?: string;
  } | null;
};

export type AuthUser = {
  id: string;
  email: string;
  name?: string;
  profileComplete?: boolean;
};

const LEGACY_PROFILE_KEY = 'user_profile';
export const ACTIVE_ACCOUNT_EMAIL_KEY = 'active_account_email';

export function profileStorageKey(email: string): string {
  return `user_profile:${normalizeEmail(email)}`;
}

export function isLocalProfileComplete(profile: StoredProfile | null | undefined): boolean {
  if (!profile) return false;
  const name = String(profile.name || '').trim();
  const gender = String(profile.gender || '').trim();
  const photo = String(profile.photo || '').trim();
  const age = Number(profile.age);
  const ageOk = Number.isFinite(age) && age >= 18;
  const bio = String(profile.bio || '').trim();
  const interests = Array.isArray(profile.interests)
    ? profile.interests.filter((i) => String(i || '').trim())
    : [];
  const goal = String(profile.relationshipGoal || '').trim();
  return Boolean(
    name && ageOk && gender && photo && bio && interests.length > 0 && goal,
  );
}

/**
 * Profile Setup was finished at some point (same rule as backend
 * hasCompletedProfileSetup). Gender + age only come from Profile Setup.
 */
export function hasFinishedProfileSetup(profile: StoredProfile | null | undefined): boolean {
  if (!profile) return false;
  const name = String(profile.name || '').trim();
  const gender = String(profile.gender || '').trim();
  const age = Number(profile.age);
  if (name && gender && Number.isFinite(age) && age >= 18) return true;
  return isLocalProfileComplete(profile);
}

/** Server /me → has this account finished Profile Setup? Backend flag wins. */
export function isServerProfileComplete(me: Record<string, unknown> | null | undefined): boolean {
  if (!me) return false;
  if (me.profileCompleted === true || me.profileComplete === true) return true;
  return hasFinishedProfileSetup(userToLocalProfile(me));
}

/** Remember the backend's profileCompleted on the stored session user. */
export async function markAuthUserProfileComplete(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(AUTH_USER_KEY);
    if (!raw) return;
    const user = JSON.parse(raw) as AuthUser;
    if (user.profileComplete === true) return;
    await AsyncStorage.setItem(
      AUTH_USER_KEY,
      JSON.stringify({ ...user, profileComplete: true }),
    );
  } catch {
    /* best-effort */
  }
}

export async function getAuthToken(): Promise<string | null> {
  return readAuthToken();
}

export async function getCurrentAuthUser(): Promise<AuthUser | null> {
  try {
    const raw = await AsyncStorage.getItem(AUTH_USER_KEY);
    if (!raw) return null;
    const user = JSON.parse(raw) as AuthUser & { _id?: string };
    if (!user?.email) return null;
    user.email = normalizeEmail(user.email);
    const normalizedId = String(user.id || user._id || '').trim();
    if (!normalizedId) return null;
    user.id = normalizedId;

    const token = await getAuthToken();
    if (!token) {
      return null;
    }

    return user;
  } catch (err) {
    console.warn('[Auth] Error loading current user:', err);
    return null;
  }
}

/**
 * If JWT still carries a legacy installation UUID but this phone now has a
 * stable hardware id, rewrite the server binding so reinstall won't look new.
 */
export async function syncDeviceSessionIfNeeded(token?: string | null): Promise<void> {
  try {
    const authToken = token || (await getAuthToken());
    if (!authToken) return;
    const { apiSyncDevice, saveAuthSession } = await import('./api');
    const result = await apiSyncDevice(authToken);
    if (result?.token) {
      const rawUser = await AsyncStorage.getItem(AUTH_USER_KEY);
      const user = rawUser ? JSON.parse(rawUser) : result.user;
      await saveAuthSession(result.token, user || result.user);
    }
  } catch (err) {
    // Non-fatal — next launch / login still works; worst case one transfer for legacy UUID
    console.warn('[Auth] device sync skipped:', (err as Error)?.message || err);
  }
}

export async function getLocalProfile(email?: string): Promise<StoredProfile | null> {
  const resolvedEmail = email
    ? normalizeEmail(email)
    : (await getCurrentAuthUser())?.email;

  if (!resolvedEmail) return null;

  try {
    const key = profileStorageKey(resolvedEmail);
    let raw = await AsyncStorage.getItem(key);

    if (!raw) {
      const legacy = await AsyncStorage.getItem(LEGACY_PROFILE_KEY);
      if (legacy) {
        const authUser = await getCurrentAuthUser();
        if (authUser?.email === resolvedEmail) {
          raw = legacy;
          await AsyncStorage.setItem(key, legacy);
          await AsyncStorage.removeItem(LEGACY_PROFILE_KEY);
        }
      }
    }

    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function saveLocalProfile(
  email: string,
  profile: StoredProfile
): Promise<void> {
  const key = profileStorageKey(email);
  // Never persist device URIs or host-bound absolutes — they break after
  // logout / uninstall / device transfer.
  const safe: StoredProfile = {
    ...profile,
    photo: coerceDurableMedia(profile.photo),
    coverPhoto: coerceDurableMedia(profile.coverPhoto),
    photos: Array.isArray(profile.photos)
      ? profile.photos.map((p) => coerceDurableMedia(p) || '').filter(Boolean)
      : [],
  };
  await AsyncStorage.setItem(key, JSON.stringify(safe));
  await AsyncStorage.removeItem(LEGACY_PROFILE_KEY);
}

export function userToLocalProfile(user: Record<string, unknown>): StoredProfile {
  const publicId = String(user.publicId || '');
  return {
    name: (user.name as string) || '',
    age: user.age != null ? String(user.age) : '',
    gender: (user.gender as string) || '',
    showMe: (user.showMe as string) || '',
    bio: (user.bio as string) || '',
    interests: (user.interests as string[]) || [],
    relationshipGoal: (user.relationshipGoal as string) || '',
    photo: coerceDurableMedia(user.photo as string),
    coverPhoto: coerceDurableMedia(user.coverPhoto as string),
    photos: Array.isArray(user.photos)
      ? (user.photos as string[])
          .map((p) => coerceDurableMedia(p) || '')
          .filter(Boolean)
      : [],
    height: user.height != null ? String(user.height) : '',
    religion: (user.religion as string) || '',
    maritalStatus: (user.maritalStatus as string) || '',
    languages: Array.isArray(user.languages) ? (user.languages as string[]) : [],
    education: (user.education as string) || '',
    profession: (user.profession as string) || '',
    userId: String(user.id || user._id || ''),
    // Only keep valid ABCD1234 — never store Mongo ObjectId here
    publicId: /^[A-Z]{4}[0-9]{4}$/.test(publicId) ? publicId : '',
    photoVerification: (user.photoVerification as StoredProfile['photoVerification']) || null,
  };
}

/** True when value is the unique public display ID (ABCD1234). */
export function isValidPublicId(value?: string | null): boolean {
  return /^[A-Z]{4}[0-9]{4}$/.test(String(value || '').trim().toUpperCase());
}

export async function syncProfileToServer(
  token: string,
  profile: StoredProfile
): Promise<Record<string, unknown>> {
  let photoUrl = String(profile.photo || '').trim();

  const isDeviceUri =
    photoUrl.startsWith('file://') ||
    photoUrl.startsWith('content://') ||
    photoUrl.startsWith('ph://') ||
    photoUrl.startsWith('assets-library://');
  const isAlreadyOnServer =
    !!durableMediaPathFromUrl(photoUrl) || /^https?:\/\//i.test(photoUrl);

  // Upload local device photos only — never try to read `/uploads/...` as a file
  if (isDeviceUri) {
    try {
      const { uploadImageDurable } = await import('./uploadMedia');
      const durable = await withTimeout(
        uploadImageDurable(photoUrl, token),
        20_000,
        null,
      );
      photoUrl = durable || '';
    } catch (e) {
      console.warn('Could not upload profile photo — not saving device URI to server', e);
      photoUrl = '';
    }
  } else if (!isAlreadyOnServer) {
    // Garbage / relative non-uploads — omit
    photoUrl = '';
  } else if (/^https?:\/\//i.test(photoUrl)) {
    // Prefer relative path when it's our media host
    const durable = durableMediaPathFromUrl(photoUrl);
    if (durable) photoUrl = durable;
  }

  const body: Record<string, unknown> = {
    name: profile.name?.trim(),
    bio: profile.bio || profile.tagline || '',
    gender: profile.gender || '',
    showMe: profile.showMe || '',
    interests: profile.interests || [],
    relationshipGoal: profile.relationshipGoal || '',
  };
  if (profile.religion !== undefined) {
    body.religion = String(profile.religion || '').trim();
  }
  if (profile.maritalStatus !== undefined) {
    body.maritalStatus = String(profile.maritalStatus || '').trim();
  }
  if (Array.isArray(profile.languages)) {
    body.languages = profile.languages
      .filter((l) => typeof l === 'string' && l.trim())
      .map((l) => String(l).trim())
      .slice(0, 12);
  }
  if (profile.education !== undefined) {
    body.education = String(profile.education || '').trim();
  }
  if (profile.profession !== undefined) {
    body.profession = String(profile.profession || '').trim();
  }
  // Only send photo when we have a durable server URL — never file://, never wipe on failed upload
  if (durableMediaPathFromUrl(photoUrl) || /^https?:\/\//i.test(photoUrl)) {
    body.photo = durableMediaPathFromUrl(photoUrl) || photoUrl;
  }
  if (profile.age) body.age = parseInt(String(profile.age), 10);
  if (profile.height) body.height = parseInt(String(profile.height), 10);
  if (profile.distance) body.distance = parseInt(String(profile.distance), 10);

  return apiRequest('/api/users/me', token, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

/** Fetch current user from API and save as THIS account's local profile only */
export async function hydrateAccountFromServer(
  token: string,
  email: string
): Promise<AuthUser & Record<string, unknown>> {
  const me = (await apiRequest('/api/users/me', token)) as Record<string, unknown>;
  const accountEmail = normalizeEmail(email);
  await saveLocalProfile(accountEmail, userToLocalProfile(me));
  return {
    id: String(me._id || me.id || ''),
    email: accountEmail,
    ...me,
    name: (me.name as string) || '',
    profileComplete: isServerProfileComplete(me),
  };
}

async function clearAllInMemoryUserCaches(): Promise<void> {
  try {
    const { clearAllThreadMemoryCache } = await import('./threadCache');
    clearAllThreadMemoryCache();
    const { clearChatListCache } = await import('./chatListCache');
    clearChatListCache();
    const { clearPeerProfileMemory } = await import('./peerProfile');
    clearPeerProfileMemory();
    const { clearProfileCache } = await import('./profileCache');
    clearProfileCache();
    const { resetE2EEMemoryCache } = await import('./e2ee/sessionManager');
    resetE2EEMemoryCache();
    const { resetOutboxMemoryCache } = await import('./messageOutbox');
    resetOutboxMemoryCache();
  } catch {
    /* ignore */
  }
}

/**
 * Before saving a new session: clear shared global cache so prior account data
 * cannot leak. Per-account archives (user_profile:email, etc.) are kept.
 */
export async function prepareAccountSwitch(newEmail: string): Promise<string | null> {
  const previous = await getCurrentAuthUser();
  const prevEmail = previous?.email ? normalizeEmail(previous.email) : null;
  const nextEmail = normalizeEmail(newEmail);

  await clearAllInMemoryUserCaches();
  await clearLegacyGlobalStorage();

  if (prevEmail && prevEmail !== nextEmail) {
    // Switched Gmail on same device — old account's scoped data stays on disk
    // but must not remain in memory / global keys (already cleared above)
  }

  return prevEmail;
}

export async function completeAccountLogin(
  token: string,
  user: AuthUser
): Promise<AuthUser> {
  const email = normalizeEmail(user.email);
  await prepareAccountSwitch(email);

  await writeAuthToken(token);
  await AsyncStorage.multiSet([
    [AUTH_USER_KEY, JSON.stringify({ ...user, email })],
    [ACTIVE_ACCOUNT_EMAIL_KEY, email],
  ]);

  await migrateAllGlobalsForAccount(email);

  // Ensure server binding uses hardware device id (survives reinstall)
  await syncDeviceSessionIfNeeded(token);

  try {
    const hydrated = await hydrateAccountFromServer(
      (await getAuthToken()) || token,
      email,
    );
    if (hydrated.profileComplete) await markAuthUserProfileComplete();
    return {
      id: hydrated.id || user.id,
      email,
      name: hydrated.name as string,
      profileComplete: hydrated.profileComplete,
    };
  } catch (err) {
    console.warn('[Auth] Could not hydrate profile from server, using OTP response:', err);
    return {
      id: user.id,
      email,
      name: user.name || '',
      profileComplete:
        typeof user.profileComplete === 'boolean' ? user.profileComplete : undefined,
    };
  }
}

export type ProfileSetupState = 'complete' | 'incomplete' | 'unknown' | 'signed-out';

/** A sleeping Render instance can take ~30-50 s to answer the first request. */
const PROFILE_CHECK_RETRY_TIMEOUT_MS = 30_000;

/**
 * Has this account finished Profile Setup?
 * `incomplete` only when the server itself says so — a timeout, 5xx or offline
 * phone is `unknown`, never "new user". Treating errors as incomplete is what
 * sent existing users back to Create profile after reinstall or a cold server.
 */
export async function checkProfileSetup(user: AuthUser): Promise<ProfileSetupState> {
  if (user.profileComplete) return 'complete';

  // `false` is the server's answer at login (kept until setup marks it true),
  // so a leftover cached profile — e.g. from a deleted account re-registered
  // with the same email — must not override it.
  const email = normalizeEmail(user.email);
  if (user.profileComplete !== false) {
    const local = await getLocalProfile(email);
    if (hasFinishedProfileSetup(local)) return 'complete';
  }

  const token = await getAuthToken();
  if (!token) return 'unknown';

  for (const timeoutMs of [undefined, PROFILE_CHECK_RETRY_TIMEOUT_MS]) {
    try {
      const me = (await apiRequest('/api/users/me', token, {}, timeoutMs)) as Record<
        string,
        unknown
      >;
      if (isServerProfileComplete(me)) {
        await saveLocalProfile(email, userToLocalProfile(me));
        await markAuthUserProfileComplete();
        return 'complete';
      }
      return 'incomplete';
    } catch (err) {
      const { status, code } = err as { status?: number; code?: string };
      if (code === 'INVALID_TOKEN') return 'signed-out';
      // Other 4xx won't change on retry (DEVICE_MISMATCH signs out via api.ts)
      if (Number(status) >= 400 && Number(status) < 500) return 'unknown';
    }
  }
  return 'unknown';
}

export async function resolvePostLoginRoute(
  user: AuthUser,
): Promise<'/(tabs)' | '/create-profile'> {
  const state = await checkProfileSetup(user);
  // `unknown` goes to tabs: its gate shows a retry screen until the server answers
  return state === 'incomplete' ? '/create-profile' : '/(tabs)';
}

/**
 * Route straight after sign-in. `completeAccountLogin` returns the server's
 * own profileComplete (from /me or the login response), so no extra request.
 */
export async function routeAfterSignIn(
  user: AuthUser,
): Promise<'/(tabs)' | '/create-profile'> {
  if (typeof user.profileComplete === 'boolean') {
    return user.profileComplete ? '/(tabs)' : '/create-profile';
  }
  return resolvePostLoginRoute(user);
}

/** Logout: notify server (clears device lock) + clear all local session data */
export async function logout(): Promise<void> {
  let currentEmail: string | null = null;
  let currentUserId: string | null = null;
  try {
    const rawUser = await AsyncStorage.getItem(AUTH_USER_KEY);
    if (rawUser) {
      const parsed = JSON.parse(rawUser) as Partial<AuthUser> & { _id?: string };
      currentEmail = parsed?.email ? normalizeEmail(parsed.email) : null;
      currentUserId = parsed?.id || parsed?._id ? String(parsed.id || parsed._id) : null;
    }
  } catch {
    /* ignore */
  }
  try {
    const token = await readAuthToken();
    if (token) {
      // Unregister FCM while the JWT is still valid (server logout also clears device tokens)
      try {
        const { unregisterToken } = await import('./push');
        await unregisterToken(token);
      } catch {
        /* best-effort */
      }
      try {
        await apiLogout(token);
      } catch (err) {
        console.warn('[Auth] Could not notify server of logout:', err);
      }
    }
  } finally {
    await clearAllInMemoryUserCaches();
    try {
      const { signOutGoogle } = await import('../hooks/useGoogleAuth');
      await signOutGoogle();
    } catch {
      /* Google module may be absent in this binary */
    }
    await clearAuthToken();
    await AsyncStorage.multiRemove([AUTH_USER_KEY, ACTIVE_ACCOUNT_EMAIL_KEY]);
    try {
      const { clearOutboxForUser } = await import('./messageOutbox');
      await clearOutboxForUser(currentUserId);
    } catch {
      /* ignore */
    }
    await purgeAccountChatDiskCaches(currentEmail);
    await clearLegacyGlobalStorage();
  }
}

/** @deprecated use logout() */
export async function clearAuthSession(): Promise<void> {
  await logout();
}
