import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAccessibility } from '../contexts/AccessibilityContext';
import { useStableBottomInset } from '../hooks/useStableBottomInset';
import { DEVICE_UI, adaptivePressRipple } from '../utils/deviceUi';
import * as Haptics from '../utils/haptics';
import { resolveMediaUrl } from '../utils/media';
import { getTabBarBottomInset } from '../utils/navigation';
import {
  getTabBarCollapsed,
  setTabBarCollapsed,
  subscribeTabBarCollapsed,
} from '../utils/tabBarScroll';

const APP_PURPLE_LIGHT = '#6750A4';
const APP_PURPLE_DARK = '#8B6CE8';
const APP_PURPLE_EXPLORE = '#9473EC';

type FloatingTabBarProps = BottomTabBarProps & {
  unreadCount: number;
  profilePhoto?: string | null;
  profileName?: string | null;
  profileGender?: string | null;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

function iconForRoute(routeName: string, focused: boolean): IconName {
  switch (routeName) {
    case 'index':
      return focused ? 'flame' : 'flame-outline';
    case 'chat':
      return focused ? 'chatbubbles' : 'chatbubbles-outline';
    case 'explore':
      return focused ? 'compass' : 'compass-outline';
    case 'token':
      return focused ? 'diamond' : 'diamond-outline';
    case 'profile':
    default:
      return focused ? 'person' : 'person-outline';
  }
}

export default function FloatingTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  unreadCount,
  profilePhoto,
}: FloatingTabBarProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const stableBottom = useStableBottomInset();
  const { isDark, reduceMotion, prefs } = useAccessibility();
  const [collapsed, setCollapsed] = useState(() => getTabBarCollapsed());

  useEffect(() => subscribeTabBarCollapsed(setCollapsed), []);

  // Always expand when switching tabs so labels are immediately clear
  useEffect(() => {
    setTabBarCollapsed(false);
  }, [state.index]);

  const isCompact = width < 360;
  const isWide = width >= 600;
  const sideMargin = isCompact ? 10 : 14;
  const availW = Math.max(240, width - insets.left - insets.right);
  const fullPillWidth = Math.min(availW - sideMargin * 2, 480);
  const fullPillHeight = isCompact ? 62 : isWide ? 68 : 66;
  const compactScale = isCompact ? 0.84 : 0.86;
  const compactShiftY = isCompact ? 4 : 5;
  const innerPad = 4;
  const iconSize = isCompact ? 24 : isWide ? 28 : 27;
  const avatarSize = isCompact ? 26 : isWide ? 31 : 29;
  const labelSize = isCompact ? 10.5 : isWide ? 12.5 : 11.5;
  const bottomOffset = getTabBarBottomInset(stableBottom, prefs.androidNavBarSpace);

  const tabCount = Math.max(1, state.routes.length);
  const slotWidth = Math.max(0, (fullPillWidth - innerPad * 2) / tabCount);
  const compactAnim = useRef(new Animated.Value(collapsed ? 1 : 0)).current;
  const slideX = useRef(new Animated.Value(state.index * slotWidth)).current;

  useEffect(() => {
    if (reduceMotion) {
      compactAnim.setValue(collapsed ? 1 : 0);
      return;
    }
    Animated.timing(compactAnim, {
      toValue: collapsed ? 1 : 0,
      duration: DEVICE_UI.isLite ? 140 : 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [collapsed, reduceMotion, compactAnim]);

  useEffect(() => {
    const targetX = state.index * slotWidth;
    if (reduceMotion) {
      slideX.setValue(targetX);
      return;
    }
    if (DEVICE_UI.isLite) {
      Animated.timing(slideX, {
        toValue: targetX,
        duration: 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
      return;
    }
    Animated.spring(slideX, {
      toValue: targetX,
      useNativeDriver: true,
      damping: 24,
      stiffness: 280,
      mass: 0.75,
    }).start();
  }, [state.index, slotWidth, reduceMotion, slideX]);

  const shellScale = compactAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, compactScale],
  });
  const shellTranslateY = compactAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, compactShiftY],
  });
  const labelOpacity = compactAnim.interpolate({
    inputRange: [0, 0.45, 1],
    outputRange: [1, 0, 0],
  });
  const fadeOpacity = compactAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.5],
  });

  const activeRouteName = state.routes[state.index]?.name ?? 'index';
  const isExplore = activeRouteName === 'explore';

  const activeTint = isExplore ? '#F8F0FF' : isDark ? '#FFFFFF' : '#111111';
  const inactiveTint = isExplore
    ? 'rgba(248, 240, 255, 0.85)'
    : isDark
      ? '#F2F2F7'
      : '#111111';
  const capsuleBg = isExplore
    ? 'rgba(226, 200, 255, 0.22)'
    : isDark
      ? 'rgba(255, 255, 255, 0.14)'
      : 'rgba(0, 0, 0, 0.075)';
  const pillSurface = isExplore
    ? DEVICE_UI.useNativeBlur
      ? 'rgba(226, 200, 255, 0.12)'
      : 'rgba(64, 10, 50, 0.88)'
    : DEVICE_UI.useNativeBlur
      ? isDark
        ? collapsed
          ? 'rgba(24,24,28,0.48)'
          : 'rgba(24,24,28,0.62)'
        : collapsed
          ? 'rgba(255,255,255,0.44)'
          : 'rgba(255,255,255,0.62)'
      : isDark
        ? collapsed
          ? 'rgba(28, 28, 32, 0.90)'
          : 'rgba(28, 28, 32, 0.95)'
        : collapsed
          ? 'rgba(255, 255, 255, 0.90)'
          : 'rgba(255, 255, 255, 0.95)';
  const pillBorder = isExplore
    ? 'rgba(255,255,255,0.34)'
    : isDark
      ? DEVICE_UI.useNativeBlur
        ? 'rgba(255,255,255,0.18)'
        : 'rgba(255,255,255,0.14)'
      : DEVICE_UI.useNativeBlur
        ? 'rgba(255,255,255,0.88)'
        : 'rgba(0,0,0,0.06)';
  const shellElevationStyle = DEVICE_UI.isApple
    ? {
        shadowColor: '#000',
        shadowOpacity: isDark ? 0.38 : collapsed ? 0.2 : 0.14,
        shadowRadius: 18,
        shadowOffset: { width: 0, height: 6 },
      }
    : { elevation: DEVICE_UI.isLite ? 2 : 5, shadowColor: '#000' };
  const baseRipple = adaptivePressRipple(isDark);
  const tabRipple = baseRipple
    ? { ...baseRipple, borderless: true, radius: 30 }
    : undefined;
  const glassSheenColors: [string, string, string, string] = isExplore
    ? [
        'rgba(255,255,255,0.28)',
        'rgba(255,255,255,0.06)',
        'rgba(255,255,255,0)',
        'rgba(255,255,255,0.12)',
      ]
    : isDark
      ? [
          'rgba(255,255,255,0.20)',
          'rgba(255,255,255,0.04)',
          'rgba(255,255,255,0)',
          'rgba(255,255,255,0.10)',
        ]
      : DEVICE_UI.useNativeBlur
        ? [
            'rgba(255,255,255,0.72)',
            'rgba(255,255,255,0.22)',
            'rgba(255,255,255,0.08)',
            'rgba(255,255,255,0.45)',
          ]
        : [
            'rgba(255,255,255,0.96)',
            'rgba(255,255,255,0.35)',
            'rgba(255,255,255,0.18)',
            'rgba(255,255,255,0.70)',
          ];
  const dotCutout = isExplore ? '#3B042C' : isDark ? '#212121' : '#FFFFFF';
  const badgeBg = isExplore
    ? APP_PURPLE_EXPLORE
    : isDark
      ? APP_PURPLE_DARK
      : APP_PURPLE_LIGHT;
  const resolvedAvatar = profilePhoto ? resolveMediaUrl(profilePhoto) || profilePhoto : '';

  const fadeRgb = isExplore
    ? '59, 4, 44'
    : isDark
      ? activeRouteName === 'token'
        ? '33, 33, 33'
        : '15, 15, 15'
      : activeRouteName === 'token'
        ? '255, 255, 255'
        : activeRouteName === 'profile'
          ? '242, 242, 247'
          : '245, 245, 247';
  const fadeHeight =
    bottomOffset + (height < 480 ? 68 : width >= 600 ? 104 : 92);

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { paddingBottom: bottomOffset }]}
    >
      <Animated.View
        pointerEvents="none"
        style={[styles.footerFade, { height: fadeHeight, opacity: fadeOpacity }]}
      >
        <LinearGradient
          colors={[
            `rgba(${fadeRgb}, 0)`,
            `rgba(${fadeRgb}, 0.2)`,
            `rgba(${fadeRgb}, 0.5)`,
            `rgba(${fadeRgb}, 0.78)`,
          ]}
          locations={[0, 0.32, 0.68, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <Animated.View
        style={[
          styles.shadowShell,
          shellElevationStyle,
          {
            width: fullPillWidth,
            height: fullPillHeight,
            borderRadius: fullPillHeight / 2,
            transform: [{ scale: shellScale }, { translateY: shellTranslateY }],
          },
        ]}
      >
        <View
          style={[
            styles.glassClip,
            {
              borderRadius: fullPillHeight / 2,
              borderColor: pillBorder,
              backgroundColor: pillSurface,
            },
          ]}
        >
          {DEVICE_UI.useNativeBlur ? (
            <BlurView
              intensity={isExplore ? 48 : 64}
              tint={isExplore || isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          {DEVICE_UI.useNativeBlur ? (
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: pillSurface }]}
            />
          ) : null}
          {DEVICE_UI.enableGlassSheen || !DEVICE_UI.isLite ? (
            <LinearGradient
              pointerEvents="none"
              colors={glassSheenColors}
              locations={[0, 0.28, 0.62, 1]}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          ) : null}

          <View
            pointerEvents="none"
            style={[
              styles.capsuleTrack,
              {
                left: innerPad,
                right: innerPad,
                top: innerPad,
                bottom: innerPad,
              },
            ]}
          >
            <Animated.View
              style={[
                styles.activeCapsule,
                {
                  width: slotWidth,
                  backgroundColor: capsuleBg,
                  transform: [{ translateX: slideX }],
                },
              ]}
            />
          </View>

          <View style={[styles.row, { padding: innerPad }]}>
            {state.routes.map((route, index) => {
              const focused = state.index === index;
              const { options } = descriptors[route.key];
              const label =
                typeof options.tabBarLabel === 'string'
                  ? options.tabBarLabel
                  : options.title !== undefined
                    ? options.title
                    : route.name;

              const onPress = () => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                const event = emitter.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!focused && !event.defaultPrevented) {
                  navigateToTab(route.key);
                }
              };

              const onLongPress = () => {
                emitter.emit({
                  type: 'tabLongPress',
                  target: route.key,
                });
              };

              const isChat = route.name === 'chat';
              const isProfile = route.name === 'profile';
              const tint = focused ? activeTint : inactiveTint;

              return (
                <Pressable
                  key={route.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: focused }}
                  accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
                  onPress={onPress}
                  onLongPress={onLongPress}
                  android_ripple={tabRipple}
                  style={styles.tabItem}
                >
                  <View style={styles.iconWrap}>
                    {isProfile && resolvedAvatar ? (
                      <Image
                        source={{ uri: resolvedAvatar }}
                        style={{
                          width: avatarSize,
                          height: avatarSize,
                          borderRadius: avatarSize / 2,
                        }}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                      />
                    ) : (
                      <Ionicons
                        name={iconForRoute(route.name, focused)}
                        size={iconSize}
                        color={tint}
                      />
                    )}

                    {isChat && unreadCount > 0 ? (
                      collapsed ? (
                        <View
                          style={[
                            styles.unreadDot,
                            { borderColor: dotCutout, backgroundColor: badgeBg },
                          ]}
                        />
                      ) : (
                        <View
                          style={[
                            styles.unreadBadge,
                            { backgroundColor: badgeBg },
                          ]}
                        >
                          <Text
                            maxFontSizeMultiplier={1.2}
                            style={styles.unreadBadgeText}
                          >
                            {unreadCount > 99 ? '99+' : String(unreadCount)}
                          </Text>
                        </View>
                      )
                    ) : null}
                  </View>

                  <Animated.View
                    style={{
                      opacity: labelOpacity,
                      height: 16,
                      marginTop: 2.5,
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      maxFontSizeMultiplier={1.2}
                      style={[
                        styles.label,
                        {
                          fontSize: labelSize,
                          fontWeight: focused ? '600' : '500',
                          color: tint,
                        },
                      ]}
                    >
                      {label}
                    </Text>
                  </Animated.View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    zIndex: 50,
  },
  footerFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  shadowShell: {},
  glassClip: {
    flex: 1,
    overflow: 'hidden',
    borderWidth: 1,
  },
  capsuleTrack: {
    position: 'absolute',
  },
  activeCapsule: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 999,
  },
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabItem: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 28,
    overflow: 'visible',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 28,
    minHeight: 26,
    marginTop: 1,
    overflow: 'visible',
  },
  unreadDot: {
    position: 'absolute',
    bottom: 1,
    right: -1,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
  },
  unreadBadge: {
    position: 'absolute',
    top: -2,
    right: -8,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 12,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null),
  },
  label: {
    lineHeight: 14,
    letterSpacing: -0.15,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null),
  },
});
