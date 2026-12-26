import { Ionicons } from "@expo/vector-icons";
import React, { useEffect, useRef } from "react";
import {
  Keyboard,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  initialWindowMetrics,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useAccessibility } from "../contexts/AccessibilityContext";
import { NAV_ICON } from "../utils/platformIcons";
import type { RecentSearchPerson } from "../utils/recentSearches";
import { tc, themedStyles } from "../utils/theme";
import MoodMascot from "./MoodMascot";
import WhatsAppAvatar from "./WhatsAppAvatar";

const OPEN_MS = 320;
const CLOSE_MS = 250;
const HANDOFF_FADE_MS = 80;
const PILL_H = 44;
const DEFAULT_BAR_H = 40;

/** Classic Material emphasized decelerate — fast lift, soft landing (exact original open feel) */
const OPEN_EASING = Easing.bezier(0.05, 0.7, 0.1, 1);
/** Smooth cubic settle — deterministic 250ms finish (no multi-second spring tail!) */
const CLOSE_EASING = Easing.bezier(0.22, 1, 0.36, 1);

export type SearchBarRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type Props = {
  visible: boolean;
  query: string;
  onChangeQuery: (q: string) => void;
  onClose: () => void;
  placeholder?: string;
  recent: RecentSearchPerson[];
  onSelectRecent: (person: RecentSearchPerson) => void;
  onClearAll: () => void;
  children?: React.ReactNode;
  autoFocus?: boolean;
  backgroundColor?: string;
  /** Window Y of the Discover/Chat search bar — pill lifts from here */
  fromY?: number;
  /** Exact measured rect of the underlying search pill for pixel-perfect handoff */
  fromRect?: SearchBarRect | null;
  /** Fired the exact frame the overlay Modal paints — safe to hide underlying bar */
  onOpened?: () => void;
  /** Fired right as the pill lands back at 0 — reveal underlying bar before Modal unmounts */
  onRevealBar?: () => void;
  /** Close animation finished & Modal unmounted — safe to reset search query */
  onClosed?: () => void;
  /** Unmount immediately without close glide (used when handing off to another screen/Modal so two Modals never overlap) */
  instantClose?: boolean;
  /** Optional in-tree overlay rendered inside this Modal (e.g. Discover Plus bottom sheet) */
  overlaySlot?: React.ReactNode;
  /** Optional back interceptor; return true if consumed by an inner sheet */
  onInterceptBack?: () => boolean;
};

/**
 * Tap search → bar lifts with the classic smooth open curve, and on close
 * glides deterministically back into the bar and dissolves seamlessly with zero delayed flip.
 */
export default function SearchModeOverlay({
  visible,
  query,
  onChangeQuery,
  onClose,
  placeholder = "Search",
  recent,
  onSelectRecent,
  onClearAll,
  children,
  autoFocus = true,
  backgroundColor = tc("#FFFFFF", "bg"),
  fromY,
  fromRect,
  onOpened,
  onRevealBar,
  onClosed,
  instantClose = false,
  overlaySlot,
  onInterceptBack,
}: Props) {
  const insets = useSafeAreaInsets();
  const { reduceMotion } = useAccessibility();
  const { width: winWidth } = useWindowDimensions();
  const inputRef = useRef<any>(null);
  const [mounted, setMounted] = React.useState(visible);
  const closingRef = useRef(false);
  const visibleRef = useRef(visible);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeRafRef = useRef<number | null>(null);

  const bootTop = initialWindowMetrics?.insets?.top ?? 0;
  const stableTop = Math.max(insets.top, bootTop);

  // Freeze which body pane is shown while closing so it never flips mid-fade
  const lastShowRecentRef = useRef(!query.trim());
  if (visible) {
    lastShowRecentRef.current = !query.trim();
  }
  const showRecent = visible ? !query.trim() : lastShowRecentRef.current;

  const progress = useSharedValue(visible ? 1 : 0);
  const pillOpacity = useSharedValue(1);
  const startTopSV = useSharedValue(
    fromRect && fromRect.y > 0
      ? fromRect.y
      : typeof fromY === "number" && fromY > 0
        ? fromY
        : stableTop + 78,
  );
  const startLeftSV = useSharedValue(
    fromRect && fromRect.width > 0 ? fromRect.x : insets.left + 16,
  );
  const startWidthSV = useSharedValue(
    fromRect && fromRect.width > 0
      ? fromRect.width
      : Math.max(120, winWidth - insets.left - insets.right - 32),
  );
  const startHeightSV = useSharedValue(
    fromRect && fromRect.height > 0 ? fromRect.height : DEFAULT_BAR_H,
  );
  const destTopSV = useSharedValue(stableTop + 6);

  const syncGeometry = () => {
    const padL = insets.left;
    const padR = insets.right;
    const availW = Math.max(160, winWidth - padL - padR);
    startTopSV.value =
      fromRect && fromRect.y > 0
        ? fromRect.y
        : typeof fromY === "number" && fromY > 0
          ? fromY
          : stableTop + 78;
    startLeftSV.value =
      fromRect && fromRect.width > 0 ? fromRect.x : padL + 16;
    startWidthSV.value =
      fromRect && fromRect.width > 0
        ? fromRect.width
        : Math.max(120, availW - 32);
    startHeightSV.value =
      fromRect && fromRect.height > 0 ? fromRect.height : DEFAULT_BAR_H;
    destTopSV.value = stableTop + 6;
  };

  useEffect(() => {
    if (!visible) return;
    const padL = insets.left;
    const padR = insets.right;
    const availW = Math.max(160, winWidth - padL - padR);
    if (!fromRect || fromRect.width <= 0) {
      startLeftSV.value = padL + 16;
      startWidthSV.value = Math.max(120, availW - 32);
    }
  }, [winWidth, insets.left, insets.right, visible, fromRect]);

  const unmountAfterDissolve = () => {
    if (visibleRef.current) return;
    if (closeFallbackRef.current) {
      clearTimeout(closeFallbackRef.current);
      closeFallbackRef.current = null;
    }
    setMounted(false);
    onClosed?.();
  };

  const finishClose = () => {
    if (visibleRef.current) return;
    // 1. Reveal the identical underlying search bar while our overlay pill still covers it
    onRevealBar?.();
    if (reduceMotion) {
      unmountAfterDissolve();
      return;
    }
    // 2. Once React commits the underlying bar at opacity=1, dissolve the overlay pill to 0
    // so unmounting the native Modal removes an already-invisible view (zero delayed flip!)
    closeRafRef.current = requestAnimationFrame(() => {
      if (visibleRef.current) return;
      pillOpacity.value = withTiming(
        0,
        { duration: HANDOFF_FADE_MS, easing: Easing.out(Easing.quad) },
        () => {
          runOnJS(unmountAfterDissolve)();
        },
      );
    });
  };

  const animateOpen = () => {
    if (closingRef.current || !visibleRef.current) return;
    onOpened?.();
    cancelAnimation(progress);
    cancelAnimation(pillOpacity);
    pillOpacity.value = 1;
    if (reduceMotion) {
      progress.value = 1;
      if (autoFocus) inputRef.current?.focus();
      return;
    }
    progress.value = withTiming(1, { duration: OPEN_MS, easing: OPEN_EASING });
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    // Classic keyboard timing — rises smoothly as the pill lands
    focusTimerRef.current = setTimeout(() => {
      if (autoFocus && !closingRef.current && visibleRef.current) {
        inputRef.current?.focus();
      }
    }, OPEN_MS - 80);
  };

  useEffect(() => {
    visibleRef.current = visible;
    if (closeRafRef.current !== null) {
      cancelAnimationFrame(closeRafRef.current);
      closeRafRef.current = null;
    }

    if (closeFallbackRef.current) {
      clearTimeout(closeFallbackRef.current);
      closeFallbackRef.current = null;
    }

    if (visible) {
      closingRef.current = false;
      syncGeometry();
      cancelAnimation(pillOpacity);
      pillOpacity.value = 1;
      if (mounted) {
        // Reopened mid-close: smoothly reverse from the pill's current position
        animateOpen();
      } else {
        cancelAnimation(progress);
        progress.value = 0;
        setMounted(true);
        // Fallback in case a platform skips Modal onShow
        const fallback = setTimeout(() => {
          if (progress.value === 0 && !closingRef.current && visibleRef.current) {
            animateOpen();
          }
        }, 120);
        return () => clearTimeout(fallback);
      }
      return;
    }

    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    if (mounted) {
      closingRef.current = true;
      inputRef.current?.blur();
      Keyboard.dismiss();
      cancelAnimation(progress);
      cancelAnimation(pillOpacity);
      if (reduceMotion || instantClose) {
        progress.value = 0;
        pillOpacity.value = 0;
        onRevealBar?.();
        unmountAfterDissolve();
        return;
      }
      // Guaranteed teardown safety net so an interrupted animation can never leave an invisible Modal mounted
      closeFallbackRef.current = setTimeout(() => {
        if (!visibleRef.current) {
          onRevealBar?.();
          unmountAfterDissolve();
        }
      }, CLOSE_MS + HANDOFF_FADE_MS + 90);
      progress.value = withTiming(
        0,
        { duration: CLOSE_MS, easing: CLOSE_EASING },
        () => {
          runOnJS(finishClose)();
        },
      );
    }
  }, [visible, instantClose]);

  useEffect(
    () => () => {
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      if (closeFallbackRef.current) clearTimeout(closeFallbackRef.current);
      if (closeRafRef.current !== null) cancelAnimationFrame(closeRafRef.current);
    },
    [],
  );

  const requestClose = () => {
    if (onInterceptBack?.()) return;
    if (closingRef.current) return;
    closingRef.current = true;
    inputRef.current?.blur();
    Keyboard.dismiss();
    onClose();
  };

  const pageStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  const pillStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const translateY = interpolate(
      p,
      [0, 1],
      [startTopSV.value - destTopSV.value, 0],
    );
    const sLeft = startLeftSV.value;
    const sWidth = startWidthSV.value;
    const sHeight = startHeightSV.value;
    const left = interpolate(p, [0, 1], [sLeft, sLeft + 36]);
    const width = interpolate(
      p,
      [0, 1],
      [sWidth, Math.max(120, sWidth - 36)],
    );
    const height = interpolate(p, [0, 1], [sHeight, PILL_H]);
    const borderRadius = height / 2;
    return {
      position: "absolute" as const,
      top: destTopSV.value,
      left,
      width,
      height,
      borderRadius,
      opacity: pillOpacity.value,
      zIndex: 20,
      shadowOpacity: interpolate(p, [0, 1], [0, 0.06]),
      elevation: Platform.OS === "android" ? interpolate(p, [0, 1], [0, 2]) : 0,
      transform: [{ translateY }],
    };
  });

  const backStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.25, 1], [0, 1], "clamp"),
    transform: [
      {
        translateX: interpolate(progress.value, [0.25, 1], [-10, 0], "clamp"),
      },
    ],
  }));

  const contentStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.2, 0.85], [0, 1], "clamp"),
    transform: [
      {
        translateY: interpolate(progress.value, [0.2, 1], [18, 0], "clamp"),
      },
    ],
  }));

  const backPosStyle = useAnimatedStyle(() => ({
    top: destTopSV.value,
    left: Math.max(4, startLeftSV.value - 12),
  }));

  if (!mounted) return null;

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      onRequestClose={requestClose}
      onShow={() => {
        if (!closingRef.current && visibleRef.current && progress.value === 0) {
          animateOpen();
        }
      }}
    >
      <View style={styles.modalRoot}>
        <Animated.View style={[styles.page, { backgroundColor }, pageStyle]}>
          {/* Reserve space for sliding search pill + back */}
          <View style={{ height: stableTop + 60 }} />

          <Animated.View
            style={[
              styles.body,
              { paddingLeft: insets.left, paddingRight: insets.right },
              contentStyle,
            ]}
          >
            {showRecent ? (
              <View style={styles.recentBlock}>
                <View style={styles.recentHeader}>
                  <Text style={styles.recentTitle}>Recent searches</Text>
                  {recent.length > 0 ? (
                    <TouchableOpacity
                      style={styles.clearAllPill}
                      onPress={onClearAll}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.clearAllText}>Clear all</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {recent.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.recentRow}
                    keyboardShouldPersistTaps="handled"
                  >
                    {recent.map((person) => (
                      <TouchableOpacity
                        key={person.id}
                        style={styles.personChip}
                        onPress={() => onSelectRecent(person)}
                        activeOpacity={0.75}
                      >
                        <WhatsAppAvatar
                          photo={person.photo || undefined}
                          name={person.name}
                          size={64}
                        />
                        <Text style={styles.personName} numberOfLines={2}>
                          {person.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                ) : (
                  <View style={styles.emptyWrap}>
                    <MoodMascot mood="search" size={116} />
                    <Text style={styles.emptyTitle}>No recent searches</Text>
                    <Text style={styles.emptyText}>
                      People you search will show up here
                    </Text>
                  </View>
                )}
              </View>
            ) : (
              <View style={styles.results}>{children}</View>
            )}
          </Animated.View>
        </Animated.View>

        <Animated.View
          style={[styles.backAbs, backPosStyle, backStyle]}
          pointerEvents="box-none"
        >
          <TouchableOpacity
            onPress={requestClose}
            hitSlop={10}
            style={styles.backBtn}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <Ionicons
              name={NAV_ICON.back}
              size={28}
              color={tc("#050505", "fg")}
            />
          </TouchableOpacity>
        </Animated.View>

        <Animated.View style={[styles.searchPill, pillStyle]}>
          <Ionicons
            name="search"
            size={18}
            color={tc("#65676B", "fg")}
            style={styles.searchIcon}
          />
          {visible ? (
            <>
              <TextInput
                ref={inputRef}
                style={styles.searchInput}
                placeholder={placeholder}
                placeholderTextColor={tc("#65676B", "fg")}
                value={query}
                onChangeText={onChangeQuery}
                returnKeyType="search"
                clearButtonMode="while-editing"
                autoCorrect={false}
                autoCapitalize="none"
              />
              {!!query ? (
                <TouchableOpacity
                  onPress={() => onChangeQuery("")}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                >
                  <Ionicons name="close-circle" size={20} color="#BBC0C4" />
                </TouchableOpacity>
              ) : null}
            </>
          ) : (
            <Text style={styles.searchPlaceholder} numberOfLines={1}>
              {placeholder}
            </Text>
          )}
        </Animated.View>
        {overlaySlot}
      </View>
    </Modal>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
    modalRoot: {
      flex: 1,
    },
    page: {
      ...StyleSheet.absoluteFill,
      flex: 1,
    },
    backAbs: {
      position: "absolute",
      zIndex: 30,
      height: PILL_H,
      justifyContent: "center",
    },
    backBtn: {
      width: 44,
      height: PILL_H,
      alignItems: "center",
      justifyContent: "center",
    },
    searchPill: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#E4E6EB",
      paddingHorizontal: 14,
      overflow: "hidden",
      shadowColor: "#000",
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
    },
    searchIcon: { marginRight: 10 },
    searchInput: {
      flex: 1,
      fontSize: 16,
      color: "#050505",
      paddingVertical: 0,
    },
    searchPlaceholder: {
      flex: 1,
      fontSize: 16,
      color: "#65676B",
    },
    body: {
      flex: 1,
    },
    recentBlock: {
      flex: 1,
      paddingTop: 4,
    },
    recentHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      marginBottom: 14,
      minHeight: 32,
    },
    recentTitle: {
      fontSize: 17,
      fontWeight: "700",
      color: "#050505",
    },
    clearAllPill: {
      backgroundColor: "#E4E6EB",
      minHeight: 36,
      justifyContent: "center",
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 18,
    },
    clearAllText: {
      fontSize: 13,
      fontWeight: "600",
      color: "#050505",
    },
    recentRow: {
      paddingHorizontal: 14,
      gap: 16,
      paddingBottom: 8,
    },
    personChip: {
      width: 76,
      alignItems: "center",
    },
    personName: {
      marginTop: 8,
      fontSize: 12,
      color: "#050505",
      textAlign: "center",
      lineHeight: 15,
    },
    emptyWrap: {
      paddingTop: 40,
      alignItems: "center",
      paddingHorizontal: 32,
      gap: 8,
    },
    emptyTitle: {
      fontSize: 16,
      fontWeight: "600",
      color: "#050505",
      marginTop: 8,
    },
    emptyText: {
      fontSize: 14,
      color: "#65676B",
      textAlign: "center",
    },
    results: {
      flex: 1,
    },
  }),
);
