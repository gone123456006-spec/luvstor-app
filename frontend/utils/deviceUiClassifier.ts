/**
 * Pure device-family & hardware-tier classifier (no React Native imports, directly testable in Node).
 * Adapts visual language (Apple iOS Liquid Glass / Samsung One UI / Material 3) and
 * performance budgets (blur, shadows, transitions, list batching, tab laziness) to each device.
 */

export type PlatformFamily = 'ios' | 'samsung' | 'pixel' | 'android_oem' | 'web';
export type PerfTier = 'high' | 'balanced' | 'lite';

export type ListPreset = {
  initialNumToRender: number;
  maxToRenderPerBatch: number;
  updateCellsBatchingPeriod: number;
  windowSize: number;
};

export type DeviceUiProfile = {
  platformFamily: PlatformFamily;
  perfTier: PerfTier;
  isApple: boolean;
  isSamsung: boolean;
  isAndroid: boolean;
  isLite: boolean;
  /** Real-time blur (native UIVisualEffectView on iOS only; off on Android to avoid scroll lag) */
  useNativeBlur: boolean;
  /** Extra translucent glass sheen gradient layer */
  enableGlassSheen: boolean;
  /** Drop shadows / elevation passes (false on lite Android, which uses hairline borders) */
  enableShadows: boolean;
  /** Platform-idiomatic corner radii */
  cardRadius: number;
  sheetRadius: number;
  pillRadius: number;
  /** Android ripple vs iOS opacity feedback */
  useRipple: boolean;
  /** iOS elastic bounce vs Android native stretch overscroll */
  useBounceOverscroll: boolean;
  /** Image fade-in duration (0 on balanced/lite Android for zero scroll fade jank) */
  imageTransitionMs: number;
  /** Stack transition duration (ms) */
  navAnimationDuration: number;
  /** Only mount heavy tabs lazily on low-RAM Android (< 4.5GB) */
  lazyTabs: boolean;
  /** Freeze blurred tabs on low-RAM Android to reduce memory & JS work */
  freezeInactiveTabs: boolean;
  /** Hardware-tier tuned FlatList virtualization presets */
  listPresets: {
    chat: ListPreset;
    chatList: ListPreset;
    feed: ListPreset;
  };
};

export type DeviceClassifyInput = {
  os: string;
  brand?: string | null;
  manufacturer?: string | null;
  modelName?: string | null;
  totalMemoryBytes?: number | null;
  deviceYearClass?: number | null;
};

const LIST_PRESETS_BY_TIER: Record<PerfTier, DeviceUiProfile['listPresets']> = {
  high: {
    chat: {
      initialNumToRender: 14,
      maxToRenderPerBatch: 8,
      updateCellsBatchingPeriod: 32,
      windowSize: 9,
    },
    chatList: {
      initialNumToRender: 14,
      maxToRenderPerBatch: 8,
      updateCellsBatchingPeriod: 32,
      windowSize: 9,
    },
    feed: {
      initialNumToRender: 8,
      maxToRenderPerBatch: 8,
      updateCellsBatchingPeriod: 32,
      windowSize: 9,
    },
  },
  balanced: {
    chat: {
      initialNumToRender: 12,
      maxToRenderPerBatch: 6,
      updateCellsBatchingPeriod: 32,
      windowSize: 7,
    },
    chatList: {
      initialNumToRender: 12,
      maxToRenderPerBatch: 6,
      updateCellsBatchingPeriod: 32,
      windowSize: 7,
    },
    feed: {
      initialNumToRender: 6,
      maxToRenderPerBatch: 6,
      updateCellsBatchingPeriod: 32,
      windowSize: 7,
    },
  },
  lite: {
    chat: {
      initialNumToRender: 10,
      maxToRenderPerBatch: 4,
      updateCellsBatchingPeriod: 40,
      windowSize: 5,
    },
    chatList: {
      initialNumToRender: 10,
      maxToRenderPerBatch: 4,
      updateCellsBatchingPeriod: 40,
      windowSize: 5,
    },
    feed: {
      initialNumToRender: 4,
      maxToRenderPerBatch: 4,
      updateCellsBatchingPeriod: 40,
      windowSize: 5,
    },
  },
};

export function classifyDeviceProfile(input: DeviceClassifyInput): DeviceUiProfile {
  const os = String(input?.os || '').toLowerCase();
  const vendor = `${input?.brand || ''} ${input?.manufacturer || ''}`;
  const year =
    typeof input?.deviceYearClass === 'number' && Number.isFinite(input.deviceYearClass)
      ? input.deviceYearClass
      : null;
  const ramGb =
    typeof input?.totalMemoryBytes === 'number' && Number.isFinite(input.totalMemoryBytes) && input.totalMemoryBytes > 0
      ? input.totalMemoryBytes / 1024 ** 3
      : null;

  let platformFamily: PlatformFamily = 'web';
  let perfTier: PerfTier = 'high';

  if (os === 'ios') {
    platformFamily = 'ios';
    perfTier = year !== null && year < 2019 ? 'balanced' : 'high';
  } else if (os === 'android') {
    if (/samsung/i.test(vendor)) {
      platformFamily = 'samsung';
    } else if (/google/i.test(vendor)) {
      platformFamily = 'pixel';
    } else {
      platformFamily = 'android_oem';
    }

    if ((ramGb !== null && ramGb < 4.5) || (year !== null && year < 2020)) {
      perfTier = 'lite';
    } else if ((ramGb !== null && ramGb >= 7.5) || (year !== null && year >= 2023)) {
      perfTier = 'high';
    } else {
      perfTier = 'balanced';
    }
  } else {
    platformFamily = 'web';
    perfTier = 'high';
  }

  const isApple = platformFamily === 'ios';
  const isSamsung = platformFamily === 'samsung';
  const isAndroid = os === 'android';
  const isLite = perfTier === 'lite';

  return {
    platformFamily,
    perfTier,
    isApple,
    isSamsung,
    isAndroid,
    isLite,
    useNativeBlur: isApple,
    enableGlassSheen: isApple || !isLite,
    enableShadows: !isLite,
    cardRadius: isSamsung ? 24 : 20,
    sheetRadius: isApple || isSamsung ? 28 : 24,
    pillRadius: 999,
    useRipple: isAndroid,
    useBounceOverscroll: isApple,
    imageTransitionMs: isApple ? 120 : perfTier === 'high' ? 80 : 0,
    navAnimationDuration: isApple ? 260 : isLite ? 160 : 220,
    lazyTabs: isAndroid && isLite,
    freezeInactiveTabs: isAndroid && isLite,
    listPresets: LIST_PRESETS_BY_TIER[perfTier],
  };
}
