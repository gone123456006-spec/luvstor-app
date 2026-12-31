/**
 * Live remote feature flags controlled from the Admin Panel (`GET /api/config/features`).
 *
 * Cached in AsyncStorage so toggles persist cleanly offline and update automatically
 * on startup, foreground resume, and when opening Settings.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { fetchWithTimeout, getApiBase } from './api';

export interface AppFeatures {
  instaFeedUnlocked: boolean;
}

const STORAGE_KEY = 'luvstor_app_features_v1';
const DEFAULT_FEATURES: AppFeatures = { instaFeedUnlocked: false };
const MIN_REFRESH_INTERVAL_MS = 30_000;
const FETCH_TIMEOUT_MS = 6_000;

let currentFeatures: AppFeatures = { ...DEFAULT_FEATURES };
let hydrated = false;
let hydrationPromise: Promise<void> | null = null;
let inflightRefresh: Promise<AppFeatures> | null = null;
let lastFetchedAt = 0;
let appStateBound = false;

const listeners = new Set<(features: AppFeatures) => void>();

function notify(): void {
  const snapshot = { ...currentFeatures };
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      /* keep other listeners healthy */
    }
  });
}

export function getAppFeatures(): AppFeatures {
  return currentFeatures;
}

export function subscribeAppFeatures(
  listener: (features: AppFeatures) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hydrateAppFeatures(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AppFeatures>;
        const next: AppFeatures = {
          instaFeedUnlocked: parsed?.instaFeedUnlocked === true,
        };
        if (next.instaFeedUnlocked !== currentFeatures.instaFeedUnlocked) {
          currentFeatures = next;
          notify();
        }
      }
    } catch {
      /* keep defaults */
    } finally {
      hydrated = true;
      hydrationPromise = null;
    }
  })();

  return hydrationPromise;
}

export async function refreshAppFeatures(
  force = false,
): Promise<AppFeatures> {
  if (!force && Date.now() - lastFetchedAt < MIN_REFRESH_INTERVAL_MS) {
    return currentFeatures;
  }
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    try {
      const res = await fetchWithTimeout(
        `${getApiBase()}/api/config/features`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
        },
        FETCH_TIMEOUT_MS,
      );
      if (!res.ok) return currentFeatures;

      const json = (await res.json()) as { instaFeedUnlocked?: unknown };
      const next: AppFeatures = {
        instaFeedUnlocked: json?.instaFeedUnlocked === true,
      };
      lastFetchedAt = Date.now();

      const changed =
        next.instaFeedUnlocked !== currentFeatures.instaFeedUnlocked;
      currentFeatures = next;
      try {
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* ignore storage write errors */
      }
      if (changed) notify();
    } catch {
      /* keep current cached value on offline/timeout */
    } finally {
      inflightRefresh = null;
    }
    return currentFeatures;
  })();

  return inflightRefresh;
}

export function initAppFeatures(): void {
  void hydrateAppFeatures().then(() => refreshAppFeatures(true));

  if (!appStateBound) {
    appStateBound = true;
    AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshAppFeatures(false);
      }
    });
  }
}

export function useAppFeatures(): AppFeatures {
  const [features, setFeatures] = useState<AppFeatures>(currentFeatures);

  useEffect(() => {
    setFeatures(currentFeatures);
    const unsub = subscribeAppFeatures(setFeatures);
    void hydrateAppFeatures();
    return unsub;
  }, []);

  return features;
}
