import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DEVICE_UI } from '../utils/deviceUi';
import { getTabBarClearance } from '../utils/navigation';
import { useStableBottomInset } from './useStableBottomInset';

/** Minimum accessible touch target size (dp/pt) per Material & HIG */
export const MIN_TOUCH_TARGET = 44;

/** Shared hitSlop for compact icons to ensure >= 44px tap area */
export const HIT_SLOP_8 = { top: 8, bottom: 8, left: 8, right: 8 } as const;

export function useResponsive() {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const stableBottom = useStableBottomInset();

  const shortSide = Math.min(width, height);
  const isLandscape = width > height;
  const isCompact = shortSide < 360;
  const isTablet = shortSide >= 600;
  const isFoldable =
    width >= 540 && width < 900 && Math.abs(width - height) < 260;

  const contentMaxWidth = width >= 900 ? 720 : width >= 600 ? 600 : width;
  const formMaxWidth = width >= 600 ? 520 : width;
  const horizontalInset = Math.max(insets.left, insets.right);
  const bottomInset = Math.max(
    stableBottom,
    Platform.OS === 'android' ? 12 : 10,
  );
  const tabBarClearance = getTabBarClearance(stableBottom);
  const fontScale = isCompact ? 0.94 : isTablet ? 1.08 : 1;
  const rf = (size: number) => Math.round(size * fontScale * 10) / 10;

  return {
    width,
    height,
    insets,
    stableBottom,
    isLandscape,
    isCompact,
    isTablet,
    isFoldable,
    contentMaxWidth,
    formMaxWidth,
    horizontalInset,
    bottomInset,
    tabBarClearance,
    fontScale,
    rf,
    deviceUi: DEVICE_UI,
    isApple: DEVICE_UI.isApple,
    isSamsung: DEVICE_UI.isSamsung,
    perfTier: DEVICE_UI.perfTier,
  };
}
