/**
 * Shared navigation transition presets — hardware-accelerated (opacity/transform via native stack).
 * Target: 260 ms ease-out slide, no white flashes, previous screen frozen until transition ends.
 */
import { Platform } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import { a11yState } from './a11yState';
import { DEVICE_UI } from './deviceUi';

export const SCREEN_BG = '#F2F2F7';

/** Floating pill bar height + gap (above system nav inset) */
export const TAB_BAR_CONTENT_HEIGHT = 70;

/** Extra gap so screen content sits clearly above the absolute tab bar */
export const TAB_BAR_CONTENT_GAP = 18;

/**
 * Previous hard-coded Explore padding floors.
 * Keep these as a minimum so low/zero safe-area insets cannot under-pad
 * content beneath the absolute tab bar (regression from 108 / 96).
 */
const TAB_BAR_CLEARANCE_FLOOR = Platform.OS === 'ios' ? 108 : 96;

/** Boot-time bottom inset — survives Modal inset flashes to 0 */
const BOOT_BOTTOM_INSET = initialWindowMetrics?.insets?.bottom ?? 0;

/**
 * Space under the tab icons: the live system-nav inset (3-button ≈48dp,
 * gesture ≈16–24dp, 0 when the nav bar sits outside the app), with a small
 * floor so labels never touch the screen edge.
 */
export function getTabBarBottomInset(
  safeBottom: number,
  extraAndroidNavSpace: boolean = a11yState.androidNavBarSpace,
): number {
  if (Platform.OS === 'android') {
    return extraAndroidNavSpace
      ? Math.max(safeBottom + 22, 54)
      : Math.max(safeBottom + 10, 20);
  }
  return Math.max(safeBottom, 10);
}

/** Full tab bar height for style.height */
export function getTabBarHeight(
  safeBottom: number,
  extraAndroidNavSpace: boolean = a11yState.androidNavBarSpace,
): number {
  return TAB_BAR_CONTENT_HEIGHT + getTabBarBottomInset(safeBottom, extraAndroidNavSpace);
}

/** Bottom padding for tab screens so content is not hidden under the tab bar */
export function getTabBarClearance(
  safeBottom: number,
  extraAndroidNavSpace: boolean = a11yState.androidNavBarSpace,
): number {
  const dynamic = getTabBarHeight(safeBottom, extraAndroidNavSpace) + TAB_BAR_CONTENT_GAP;
  return Math.max(dynamic, TAB_BAR_CLEARANCE_FLOOR);
}

/**
 * Bottom clearance below the chat message composer when the keyboard is closed.
 * Android-only: lifts the sender input comfortably above gesture/3-button
 * navigation bars across all OEMs, and honors the Android-only
 * `Navigation button space` toggle in Settings. iOS stays untouched.
 */
export function getChatComposerBottomInset(
  safeBottom: number,
  extraAndroidNavSpace: boolean = a11yState.androidNavBarSpace,
): number {
  if (Platform.OS === 'android') {
    return extraAndroidNavSpace
      ? Math.max(safeBottom + 22, 54)
      : Math.max(safeBottom + 10, 20);
  }
  return Math.max(safeBottom, 4);
}

/**
 * Bottom padding for action sheets / alerts so Cancel and actions clear
 * the Android 3-button nav (≈48dp) or iOS home indicator.
 * Floors low/zero insets (common inside translucent Modals).
 */
export function getSheetBottomPadding(
  safeBottom: number,
  extraAndroidNavSpace: boolean = a11yState.androidNavBarSpace,
): number {
  if (Platform.OS === 'android') {
    const base = Math.max(safeBottom, BOOT_BOTTOM_INSET, 48);
    return base + (extraAndroidNavSpace ? 28 : 18);
  }
  return Math.max(safeBottom, BOOT_BOTTOM_INSET, 20) + 12;
}

/** Primary push navigation (chat, settings, profile sub-screens) */
export const stackScreenOptions = {
  headerShown: false,
  // Native push per platform & tier (iOS slide + parallax, Android OEM slide / fade_from_bottom on lite)
  animation: (DEVICE_UI.isApple
    ? 'default'
    : DEVICE_UI.isLite
      ? 'fade_from_bottom'
      : 'slide_from_right') as 'default' | 'fade_from_bottom' | 'slide_from_right',
  animationDuration: DEVICE_UI.navAnimationDuration,
  gestureEnabled: true,
  // iOS: edge swipe-back like system apps (full-screen swipe forces simple_push)
  fullScreenGestureEnabled: false,
  freezeOnBlur: true,
  contentStyle: { backgroundColor: SCREEN_BG },
};

/** Soft cross-fade (auth completion, tab root entry) */
export const fadeScreenOptions = {
  ...stackScreenOptions,
  animation: 'fade' as const,
  animationDuration: 220,
};

/** Instant swap (redirect gates, replace navigation) */
export const instantScreenOptions = {
  ...stackScreenOptions,
  animation: 'none' as const,
  animationDuration: 0,
};

/** Modal-style sheets */
export const modalScreenOptions = {
  ...stackScreenOptions,
  presentation: 'modal' as const,
  animation: (Platform.OS === 'ios' ? 'default' : 'slide_from_bottom') as
    | 'default'
    | 'slide_from_bottom',
  animationDuration: 280,
};

/** Multi-step wizard (delete account flow) */
export const wizardScreenOptions = {
  ...stackScreenOptions,
  animation: 'fade' as const,
  animationDuration: 240,
};

/** Bottom tabs — keep screens alive on high/balanced devices; lazy + freeze on lite Android */
export const tabScreenOptions = {
  headerShown: false,
  lazy: DEVICE_UI.lazyTabs,
  freezeOnBlur: DEVICE_UI.freezeInactiveTabs,
  tabBarHideOnKeyboard: false,
  sceneStyle: { backgroundColor: SCREEN_BG },
};
