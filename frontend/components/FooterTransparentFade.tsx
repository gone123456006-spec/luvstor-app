import React from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useAccessibility } from '../contexts/AccessibilityContext';

type FooterTransparentFadeProps = {
  /** Light-mode RGB triplet matching the page background (default: '242, 242, 247' = #F2F2F7) */
  lightRgb?: string;
  /** Dark-mode RGB triplet matching the page background (default: '15, 15, 15' = #0F0F0F) */
  darkRgb?: string;
  /** Extra height extending smoothly above the footer container */
  topExtend?: number;
  /** Explicit fixed height (omit to fill parent + topExtend) */
  height?: number;
  style?: StyleProp<ViewStyle>;
};

export default function FooterTransparentFade({
  lightRgb = '242, 242, 247',
  darkRgb = '15, 15, 15',
  topExtend = 20,
  height,
  style,
}: FooterTransparentFadeProps) {
  const { isDark } = useAccessibility();
  const rgb = isDark ? darkRgb : lightRgb;

  return (
    <LinearGradient
      pointerEvents="none"
      colors={[
        `rgba(${rgb}, 0)`,
        `rgba(${rgb}, 0.2)`,
        `rgba(${rgb}, 0.5)`,
        `rgba(${rgb}, 0.78)`,
      ]}
      locations={[0, 0.32, 0.68, 1]}
      start={{ x: 0.5, y: 0 }}
      end={{ x: 0.5, y: 1 }}
      style={[
        height !== undefined
          ? [styles.bottomAnchored, { height }]
          : [styles.fillParent, { top: -topExtend }],
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  fillParent: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  bottomAnchored: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
