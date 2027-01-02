/**
 * AuthContext manages persistent user sessions across app restarts.
 *
 * **Persistent Login Behavior:**
 * - User session is stored in AsyncStorage (auth_token + auth_user)
 * - On app start: AuthContext loads stored session automatically
 * - Session persists across: app close/reopen, device restart, page refresh
 * - User only logs out when: explicitly tapping Logout button
 * - Session is cleared only on: manual logout, device mismatch, or server revocation
 *
 * **Device-Locked Sessions:**
 * - Each JWT contains a deviceId tied to the physical device (Android ID / iOS IDFV)
 * - Only the bound device can use the session
 * - Another device login forces transfer via OTP
 * - Logout on original device clears the lock (same-device re-login has no transfer prompt)
 * - Reinstall on the same phone keeps the same deviceId — no false transfer prompt
 */

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SplashScreen from 'expo-splash-screen';
import type { AuthUser } from '../utils/auth';
import {
  ACTIVE_ACCOUNT_EMAIL_KEY,
  completeAccountLogin,
  getCurrentAuthUser,
  logout,
  syncDeviceSessionIfNeeded,
} from '../utils/auth';
import { AUTH_USER_KEY, setOnSessionInvalid } from '../utils/api';
import { clearAuthToken, readAuthToken } from '../utils/tokenStore';
import {
  clearLegacyGlobalStorage,
  purgeAccountChatDiskCaches,
} from '../utils/accountStorage';
import { hydrateNearbyFeedCache } from '../utils/nearbyFeedCache';
import { withTimeout } from '../utils/withTimeout';

const STARTUP_STEP_TIMEOUT_MS = 5000;

type AuthContextValue = {
  sessionVersion: number;
  user: AuthUser | null;
  refreshSession: () => Promise<void>;
  loginWithToken: (token: string, user: AuthUser) => Promise<AuthUser>;
  markSessionProfileComplete: () => void;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function clearLocalSessionOnly() {
  let currentEmail: string | null = null;
  try {
    const rawUser = await AsyncStorage.getItem(AUTH_USER_KEY);
    if (rawUser) {
      const parsed = JSON.parse(rawUser) as Partial<AuthUser>;
      currentEmail = parsed?.email ? String(parsed.email).trim().toLowerCase() : null;
    }
  } catch {
    /* ignore */
  }
  try {
    const { clearAllThreadMemoryCache } = await import('../utils/threadCache');
    clearAllThreadMemoryCache();
    const { clearChatListCache } = await import('../utils/chatListCache');
    clearChatListCache();
    const { clearPeerProfileMemory } = await import('../utils/peerProfile');
    clearPeerProfileMemory();
    const { clearProfileCache } = await import('../utils/profileCache');
    clearProfileCache();
  } catch {
    /* ignore */
  }
  await clearAuthToken();
  await AsyncStorage.multiRemove([AUTH_USER_KEY, ACTIVE_ACCOUNT_EMAIL_KEY]);
  await purgeAccountChatDiskCaches(currentEmail);
  await clearLegacyGlobalStorage();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [sessionVersion, setSessionVersion] = useState(0);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  const bump = useCallback(() => {
    setSessionVersion((v) => v + 1);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      // Immediately reflect any stored session before slower background syncs.
      const immediate = await getCurrentAuthUser();
      setUser(immediate);

      // The splash stays up until this finishes — never let a slow network or
      // storage call keep the app from opening.
      await withTimeout(syncDeviceSessionIfNeeded(), STARTUP_STEP_TIMEOUT_MS, undefined);
      const current = await getCurrentAuthUser();
      if (current?.email) {
        await withTimeout(
          hydrateNearbyFeedCache(current.email),
          STARTUP_STEP_TIMEOUT_MS,
          [],
        );
      }
      setUser(current);
    } catch (err) {
      console.warn('[Auth] Error loading session:', err);
      const tokenStillPresent = await readAuthToken().catch(() => null);
      if (!tokenStillPresent) {
        setUser(null);
      }
    } finally {
      bump();
      setIsInitialized(true);
    }
  }, [bump]);

  React.useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  React.useEffect(() => {
    if (isInitialized) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [isInitialized]);

  const loginWithToken = useCallback(
    async (token: string, authUser: AuthUser) => {
      const hydrated = await completeAccountLogin(token, authUser);
      if (hydrated?.email) {
        await hydrateNearbyFeedCache(hydrated.email);
      }
      setUser(hydrated);
      bump();
      return hydrated;
    },
    [bump]
  );

  const markSessionProfileComplete = useCallback(() => {
    setUser((prev) => (prev ? { ...prev, profileComplete: true } : prev));
    bump();
  }, [bump]);

  const signOut = useCallback(async () => {
    await logout();
    setUser(null);
    bump();
  }, [bump]);

  // When another device took over or server revoked this device, clear local session
  React.useEffect(() => {
    setOnSessionInvalid((_code, failedToken) => {
      void (async () => {
        if (failedToken) {
          const activeToken = await readAuthToken().catch(() => null);
          if (activeToken && activeToken !== failedToken) return;
        }
        await clearLocalSessionOnly();
        setUser(null);
        bump();
      })();
    });
    return () => setOnSessionInvalid(null);
  }, [bump]);

  const value = useMemo(
    () => ({
      sessionVersion,
      user,
      refreshSession,
      loginWithToken,
      markSessionProfileComplete,
      signOut,
    }),
    [
      sessionVersion,
      user,
      refreshSession,
      loginWithToken,
      markSessionProfileComplete,
      signOut,
    ]
  );

  if (!isInitialized) {
    return null;
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
