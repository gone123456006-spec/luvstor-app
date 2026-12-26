import React, { useEffect, useRef } from 'react';
import {
  Animated,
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
import * as Haptics from '../utils/haptics';
import { resolveMediaUrl } from '../utils/media';

const WHATSAPP_GREEN = '#25D366';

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
  const { isDark } = useAccessibility();

  const isCompact = width < 360;
  const isWide = width >= 600;
  const sideMargin = isCompact ? 10 : 16;
  const availW = Math.max(240, width - insets.left - insets.right);
  const pillWidth = Math.min(availW - sideMargin * 2, 460);
  const pillHeight = isCompact ? 60 : isWide ? 66 : 64;
  const innerPad = isCompact ? 4 : 5;
  const iconSize = isCompact ? 22 : isWide ? 26 : 25;
  const avatarSize = isCompact ? 24 : isWide ? 28 : 27;
  const labelSize = isCompact ? 10 : isWide ? 11.5 : 11;
  const bottomOffset = Math.max(stableBottom, Platform.OS === 'android' ? 12 : 10);

  const tabCount = Math.max(1, state.routes.length);
  const tabWidth = (pillWidth - innerPad * 2) / tabCount;
  const capsuleHeight = pillHeight - innerPad * 2;

  const slideX = useRef(new Animated.Value(state.index * tabWidth)).current;
  const prevTabWidthRef = useRef(tabWidth);

  useEffect(() => {
    const target = state.index * tabWidth;
    if (Math.abs(prevTabWidthRef.current - tabWidth) > 0.5) {
      // Snap immediately on screen rotation / resize so the capsule never drifts
      prevTabWidthRef.current = tabWidth;
      slideX.setValue(target);
      return;
    }
    Animated.spring(slideX, {
      toValue: target,
      useNativeDriver: true,
      damping: 22,
      stiffness: 260,
      mass: 0.8,
    }).start();
  }, [state.index, tabWidth, slideX]);

  const activeRouteName = state.routes[state.index]?.name ?? 'index';
  const isExplore = activeRouteName === 'explore';

  const activeTint = isExplore ? '#F8F0FF' : isDark ? '#F1F1F1' : '#111111';
  const inactiveTint = isExplore
    ? 'rgba(248, 240, 255, 0.78)'
    : isDark
      ? '#AAAAAA'
      : '#111111';
  const capsuleBg = isExplore
    ? 'rgba(226, 200, 255, 0.22)'
    : isDark
      ? 'rgba(255,255,255,0.12)'
      : 'rgba(0,0,0,0.075)';
  const pillSurface = isExplore
    ? Platform.OS === 'ios'
      ? 'rgba(226, 200, 255, 0.14)'
      : 'rgba(72, 10, 56, 0.56)'
    : isDark
      ? Platform.OS === 'ios'
        ? 'rgba(33,33,33,0.82)'
        : 'rgba(33,33,33,0.96)'
      : Platform.OS === 'ios'
        ? 'rgba(255,255,255,0.78)'
        : 'rgba(255,255,255,0.94)';
  const pillBorder = isExplore
    ? 'rgba(226, 200, 255, 0.24)'
    : isDark
      ? 'rgba(255,255,255,0.1)'
      : 'rgba(0,0,0,0.07)';
  const dotCutout = isExplore ? '#3B042C' : isDark ? '#212121' : '#FFFFFF';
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
    Math.max(stableBottom, 12) + (height < 480 ? 68 : width >= 600 ? 104 : 92);

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { paddingBottom: bottomOffset }]}
    >
      <LinearGradient
        pointerEvents="none"
        colors={[
          `rgba(${fadeRgb}, 0)`,
          `rgba(${fadeRgb}, 0.2)`,
          `rgba(${fadeRgb}, 0.5)`,
          `rgba(${fadeRgb}, 0.78)`,
        ]}
        locations={[0, 0.32, 0.68, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={[styles.footerFade, { height: fadeHeight }]}
      />
      <View
        style={[
          styles.shadowShell,
          {
            width: pillWidth,
            height: pillHeight,
            borderRadius: pillHeight / 2,
            shadowOpacity: isDark ? 0.38 : 0.14,
          },
        ]}
      >
        <View
          style={[
            styles.glassClip,
            {
              borderRadius: pillHeight / 2,
              borderColor: pillBorder,
              backgroundColor: pillSurface,
            },
          ]}
        >
          {Platform.OS === 'ios' ? (
            <BlurView
              intensity={isExplore ? 42 : isDark ? 65 : 82}
              tint={isExplore || isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          {Platform.OS === 'ios' ? (
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: pillSurface }]}
            />
          ) : null}

          <Animated.View
            pointerEvents="none"
            style={[
              styles.activeCapsule,
              {
                left: innerPad,
                top: innerPad,
                width: tabWidth,
                height: capsuleHeight,
                borderRadius: capsuleHeight / 2,
                backgroundColor: capsuleBg,
                transform: [{ translateX: slideX }],
              },
            ]}
          />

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
                  android_ripple={{
                    color: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)',
                    borderless: false,
                  }}
                  style={styles.tabItem}
                >
                  <View style={styles.iconWrap}>
                    {isProfile && resolvedAvatar ? (
                      <View style={{ width: avatarSize, height: avatarSize }}>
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
                        <View
                          style={[
                            styles.avatarOnlineDot,
                            { borderColor: dotCutout },
                          ]}
                        />
                      </View>
                    ) : (
                      <Ionicons
                        name={iconForRoute(route.name, focused)}
                        size={iconSize}
                        color={tint}
                      />
                    )}

                    {isChat && unreadCount > 0 ? (
                      <View style={styles.unreadBadge}>
                        <Text
                          maxFontSizeMultiplier={1.2}
                          style={styles.unreadBadgeText}
                        >
                          {unreadCount > 99 ? '99+' : String(unreadCount)}
                        </Text>
                      </View>
                    ) : null}
                  </View>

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
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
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
  shadowShell: {
    shadowColor: '#000',
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  glassClip: {
    flex: 1,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  activeCapsule: {
    position: 'absolute',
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
    overflow: 'hidden',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 30,
    minHeight: 28,
  },
  avatarOnlineDot: {
    position: 'absolute',
    top: -1,
    right: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: WHATSAPP_GREEN,
    borderWidth: 1.5,
  },
  unreadBadge: {
    position: 'absolute',
    top: -4,
    right: -12,
    minWidth: 19,
    height: 19,
    borderRadius: 9.5,
    paddingHorizontal: 5,
    backgroundColor: WHATSAPP_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 13,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null),
  },
  label: {
    marginTop: 2,
    lineHeight: 13,
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null),
  },
});
