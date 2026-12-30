/**
 * Runtime device-adaptive UI helper (reads Platform & expo-device once at startup).
 * Provides idiomatic Apple iOS, Samsung One UI, Pixel/Material 3, and Lite Android helpers.
 */
import * as Device from 'expo-device';
import { Platform, StyleSheet, type ViewStyle } from 'react-native';
import {
  classifyDeviceProfile,
  type DeviceUiProfile,
} from './deviceUiClassifier';

function detectDeviceUi(): DeviceUiProfile {
  let brand: string | null = null;
  let manufacturer: string | null = null;
  let modelName: string | null = null;
  let totalMemoryBytes: number | null = null;
  let deviceYearClass: number | null = null;

  try {
    brand = Device.brand ?? null;
    manufacturer = Device.manufacturer ?? null;
    modelName = Device.modelName ?? null;
    totalMemoryBytes = Device.totalMemory ?? null;
    deviceYearClass = Device.deviceYearClass ?? null;
  } catch {
    /* Web / environments without native Device info fall back gracefully */
  }

  return classifyDeviceProfile({
    os: Platform.OS,
    brand,
    manufacturer,
    modelName,
    totalMemoryBytes,
    deviceYearClass,
  });
}

export const DEVICE_UI: DeviceUiProfile = detectDeviceUi();

export function adaptiveShadow(opts?: {
  elevation?: number;
  shadowOpacity?: number;
  shadowRadius?: number;
  shadowOffsetY?: number;
  borderColor?: string;
}): ViewStyle {
  if (DEVICE_UI.isApple) {
    return {
      shadowColor: '#000',
      shadowOpacity: opts?.shadowOpacity ?? 0.12,
      shadowRadius: opts?.shadowRadius ?? 10,
      shadowOffset: { width: 0, height: opts?.shadowOffsetY ?? 4 },
    };
  }
  if (DEVICE_UI.isLite) {
    return {
      elevation: 0,
      ...(opts?.borderColor
        ? { borderWidth: StyleSheet.hairlineWidth, borderColor: opts.borderColor }
        : null),
    };
  }
  return {
    elevation: opts?.elevation ?? 3,
  };
}

export function adaptiveListProps(kind: 'chat' | 'chatList' | 'feed') {
  return {
    ...DEVICE_UI.listPresets[kind],
    removeClippedSubviews: false,
    bounces: DEVICE_UI.useBounceOverscroll,
    overScrollMode: DEVICE_UI.isAndroid ? ('always' as const) : ('never' as const),
  };
}

export function adaptivePressRipple(isDark: boolean) {
  if (!DEVICE_UI.useRipple) return undefined;
  return {
    color: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)',
    borderless: false,
  };
}

export type { DeviceUiProfile, PerfTier, PlatformFamily } from './deviceUiClassifier';
