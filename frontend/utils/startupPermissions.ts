/**
 * Requests Notification and Location permissions automatically when the app opens,
 * using only the native Android / iOS system dialogs (no custom UI popups).
 */
import * as Location from 'expo-location';
import { PermissionsAndroid, Platform } from 'react-native';
import { getAuthToken } from './auth';
import { uploadMyLocation } from './nearby';
import { ensureChannels, requestPermission } from './push';

export type StartupPermissionResult = {
  notifications: boolean;
  location: boolean;
};

let startupPromise: Promise<StartupPermissionResult> | null = null;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function requestStartupPermissions(): Promise<StartupPermissionResult> {
  if (startupPromise) return startupPromise;

  startupPromise = (async (): Promise<StartupPermissionResult> => {
    if (Platform.OS === 'web') {
      return { notifications: false, location: false };
    }

    // Let splash screen finish clearing so native dialogs display reliably
    await delay(400);

    let notifications = false;
    try {
      await ensureChannels();
      if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
        const already = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
        );
        if (already) {
          notifications = true;
        } else {
          // Pure native Android system dialog (no custom rationale UI)
          const res = await PermissionsAndroid.request(
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
          );
          notifications = res === PermissionsAndroid.RESULTS.GRANTED;
        }
      }
      const perm = await requestPermission();
      notifications = notifications || perm.granted;
    } catch {
      /* continue to location prompt even if notification prompt fails */
    }

    // Brief gap so Android/iOS cleanly finishes dismissing the first system dialog
    await delay(250);

    let location = false;
    try {
      const cur = await Location.getForegroundPermissionsAsync();
      if (cur.status === 'granted') {
        location = true;
      } else if (cur.canAskAgain !== false) {
        // Pure native Android / iOS default system location dialog
        const asked = await Location.requestForegroundPermissionsAsync();
        location = asked.status === 'granted';
      }
    } catch {
      /* best effort */
    }

    if (location) {
      try {
        const token = await getAuthToken();
        if (token) {
          void uploadMyLocation(token, { preferCached: true }).catch(() => {});
        }
      } catch {
        /* best effort */
      }
    }

    return { notifications, location };
  })();

  return startupPromise;
}
