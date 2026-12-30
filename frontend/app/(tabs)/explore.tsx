import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useFocusEffect } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { useAppAlert } from "../../components/AppAlert";
import {
  SETTINGS_UI,
  SettingsCard,
  SettingsFootnote,
  SettingsSectionHeader,
  SettingsSwitch,
} from "../../components/SettingsGroupedUI";
import { SmoothBottomSheet } from "../../components/SmoothPopup";
import PaymentTrustStrip from "../../components/PaymentTrustStrip";
import WhatsAppAvatar, {
  getDisplayName,
} from "../../components/WhatsAppAvatar";
import { useAccessibility } from "../../contexts/AccessibilityContext";
import { useAuth } from "../../contexts/AuthContext";
import { useCall } from "../../contexts/CallContext";
import {
  ExplorePrefs,
  useExplore,
} from "../../contexts/ExploreContext";
import { useSocket } from "../../contexts/SocketContext";
import { ensureSocketConnected } from "../../utils/ensureSocketConnected";
import { useStableBottomInset } from "../../hooks/useStableBottomInset";
import {
  getWebRTCUnavailableMessage,
  isWebRTCAvailable,
} from "../../services/webrtc";
import { getAuthToken } from "../../utils/auth";
import { resolveMediaUrl } from "../../utils/media";
import { getTabBarClearance } from "../../utils/navigation";
import { SHOW_ME_OPTIONS, type ShowMeValue } from "../../utils/showMe";
import {
  fetchSubscriptionStatus,
  formatExpiry,
  hasExplorePrefsAccess,
  initiateSubscriptionPurchase,
} from "../../utils/subscriptions";
import { btnBg, btnFg, tc, themedPalette, themedStyles } from "../../utils/theme";

const HERO_PLUM = "#3B042C";
const HERO_LAVENDER = "#E2C8FF";
const HERO_OUTER_STROKE = "rgba(226, 200, 255, 0.17)";
const HERO_INNER_STROKE = "rgba(59, 4, 44, 0.15)";
const OUTER_RING_SCALES = [1.14, 1.29, 1.45, 1.63, 1.84, 2.07, 2.33, 2.62];
const INNER_RING_SCALES = [0.86, 0.73, 0.6];

/**
 * 8 circular portraits around the 12-lobe scalloped medallion, matching the
 * exact 8 compass positions & vibrant solid circle colors from the reference UI.
 */
const HERO_AVATARS = [
  {
    angleDeg: -90, // 12:00 Top — vibrant orange
    bg: "#FF6B1A",
    source: require("../../assets/images/explore-boy.png"),
  },
  {
    angleDeg: -45, // 1:30 Top-Right — bright mint green
    bg: "#4CE88A",
    source: require("../../assets/images/premium-ad/p1.png"),
  },
  {
    angleDeg: 0, // 3:00 Right — coral red-orange
    bg: "#F24822",
    source: require("../../assets/images/explore-girl.png"),
  },
  {
    angleDeg: 45, // 4:30 Bottom-Right — sky blue
    bg: "#7EC4FF",
    source: require("../../assets/images/premium-ad/p5.png"),
  },
  {
    angleDeg: 90, // 6:00 Bottom — seafoam aqua teal
    bg: "#5CD6C0",
    source: require("../../assets/images/premium-ad/p9.png"),
  },
  {
    angleDeg: 135, // 7:30 Bottom-Left — warm tangerine orange
    bg: "#FF7426",
    source: require("../../assets/images/premium-ad/p16.png"),
  },
  {
    angleDeg: 180, // 9:00 Left — electric lime chartreuse
    bg: "#D9F016",
    source: require("../../assets/images/premium-ad/p10.png"),
  },
  {
    angleDeg: -135, // 10:30 Top-Left — vivid electric purple
    bg: "#A62BFF",
    source: require("../../assets/images/premium-ad/p17.png"),
  },
] as const;

/**
 * Smooth 12-lobe scalloped polar curve:
 * r(θ) = R * (1 - a * cos(12 * (θ + π/2)))
 * Places soft valleys at 12, 3, 6, 9 o'clock and soft crests at the 4 diagonals.
 */
function scallopRadiusAt(thetaRad: number, baseR: number, amp = 0.048): number {
  return baseR * (1 - amp * Math.cos(12 * (thetaRad + Math.PI / 2)));
}

function buildScallopPath(
  cx: number,
  cy: number,
  baseR: number,
  amp = 0.048,
  steps = 216,
): string {
  if (baseR <= 0) return "";
  const parts: string[] = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const r = scallopRadiusAt(theta, baseR, amp);
    const x = cx + r * Math.cos(theta);
    const y = cy + r * Math.sin(theta);
    parts.push(`${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

/** Luvstor Explore — iOS grouped inset-card palette */
const T = themedPalette({
  bg: "#F2F2F7",
  surface: "#FFFFFF",
  text: "#000000",
  secondary: "#8E8E93",
  muted: "#8E8E93",
  chevron: "#C7C7CC",
  border: "#E5E5EA",
  primary: "#6750A4",
  primarySoft: "#EFE8F8",
  rose: "#FF4B6E",
  roseSoft: "#FFE8EE",
  roseDeep: "#E8355A",
  online: "#34C759",
  danger: "#FF3B30",
});

function prefsSummary(prefs: ExplorePrefs) {
  if (prefs.showMe === "All") {
    return prefs.verifiedOnly ? "Verified only" : "Preferences";
  }
  const who =
    SHOW_ME_OPTIONS.find((o) => o.value === prefs.showMe)?.label || "Preferences";
  if (prefs.verifiedOnly) return `${who} · Verified`;
  return who;
}

export default function ExploreScreen() {
  const { socket } = useSocket();
  const call = useCall();
  const { showAlert } = useAppAlert();
  const {
    mode,
    status,
    cooldownSec,
    matchedPeer,
    prefs,
    setPrefs,
    joinVideo,
    joinVoice,
    skipWithCooldown,
    leaveQueue,
  } = useExplore();

  const [prefsOpen, setPrefsOpen] = useState(false);

  const findingNext = status === "searching" || status === "cooldown";
  const inExploreCall =
    !findingNext &&
    call.isExplore &&
    call.phase !== "idle" &&
    call.phase !== "ended";

  const startExplore = useCallback(
    (nextMode: "video" | "voice") => {
      void (async () => {
        const ready = await ensureSocketConnected(socket);
        if (!ready) {
          showAlert({
            title: "Not connected",
            message:
              "Could not reach the server. Check your internet, wait a moment if the app just opened, and try again.",
          });
          return;
        }
        if (!isWebRTCAvailable()) {
          showAlert({
            title: "Calls unavailable",
            message: getWebRTCUnavailableMessage(),
          });
          return;
        }
        if (
          call.phase !== "idle" &&
          call.phase !== "ended" &&
          !call.isExplore
        ) {
          showAlert({
            title: "Busy",
            message: "Finish your chat call before joining Explore.",
          });
          return;
        }
        if (call.isExplore && call.phase !== "idle" && call.phase !== "ended") {
          showAlert({
            title: "Busy",
            message: "You are already in an Explore call.",
          });
          return;
        }
        if (nextMode === "video") joinVideo();
        else joinVoice();
      })();
    },
    [
      call.isExplore,
      call.phase,
      joinVideo,
      joinVoice,
      showAlert,
      socket,
    ],
  );

  useFocusEffect(
    useCallback(() => {
      return () => {
        // Only leave the search queue — never tear down an active Explore call
        if (
          call.isExplore &&
          call.phase !== 'idle' &&
          call.phase !== 'ended'
        ) {
          return;
        }
        leaveQueue();
      };
    }, [call.isExplore, call.phase, leaveQueue]),
  );

  useEffect(() => {
    if (!socket) return;
    const onError = (payload: { error?: string }) => {
      showAlert({
        title: "Explore",
        message: payload?.error || "Could not join Explore",
      });
    };
    socket.on("explore:error", onError);
    return () => {
      socket.off("explore:error", onError);
    };
  }, [showAlert, socket]);

  if (inExploreCall) {
    return (
      <View style={styles.root}>
        <ExploreWaveBackdrop />
        <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
          <StatusBar barStyle="light-content" />
          <Header
            onPrefs={() => setPrefsOpen(true)}
            prefsLabel={prefsSummary(prefs)}
          />
          <LiveCallState
            name=""
            publicId={
              matchedPeer?.publicId || call.peer?.publicId || ''
            }
            photo={matchedPeer?.photo || call.peer?.photo || ''}
            gender={matchedPeer?.gender || call.peer?.gender}
          />
          <ExplorePrefsSheet
            visible={prefsOpen}
            initial={prefs}
            onClose={() => setPrefsOpen(false)}
            onSave={(next) => {
              setPrefs(next);
              setPrefsOpen(false);
            }}
          />
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {status === "idle" ? (
        <IdleHome
          onVideo={() => startExplore("video")}
          onVoice={() => startExplore("voice")}
        />
      ) : (
        <ExploreWaveBackdrop />
      )}
      <SafeAreaView
        style={styles.safe}
        edges={["top", "left", "right"]}
        pointerEvents="box-none"
      >
        <StatusBar barStyle="light-content" />
        <Header
          onPrefs={() => setPrefsOpen(true)}
          prefsLabel={prefsSummary(prefs)}
        />

        {status !== "idle" ? (
          <View style={styles.body}>
            {status === "searching" || status === "cooldown" ? (
              <SearchingState
                mode={mode}
                cooldownSec={status === "cooldown" ? cooldownSec : 0}
                onSkip={skipWithCooldown}
                onLeave={leaveQueue}
              />
            ) : null}

            {status === "matched" && matchedPeer ? (
              <MatchedState peer={matchedPeer} mode={mode} />
            ) : null}
          </View>
        ) : null}

        <ExplorePrefsSheet
          visible={prefsOpen}
          initial={prefs}
          onClose={() => setPrefsOpen(false)}
          onSave={(next) => {
            setPrefs(next);
            setPrefsOpen(false);
          }}
        />
      </SafeAreaView>
    </View>
  );
}

function TabPadded({
  style,
  children,
}: {
  style?: object | object[];
  children: React.ReactNode;
}) {
  const bottom = useStableBottomInset();
  return (
    <View style={[style, { paddingBottom: getTabBarClearance(bottom) }]}>
      {children}
    </View>
  );
}

function Header({
  onPrefs,
  prefsLabel,
}: {
  onPrefs: () => void;
  prefsLabel: string;
}) {
  const filtered = prefsLabel !== "Preferences";
  return (
    <View style={styles.header}>
      <Text style={styles.headerTitle}>Explore</Text>
      <TouchableOpacity
        onPress={onPrefs}
        activeOpacity={0.65}
        hitSlop={8}
        style={styles.headerIconBtn}
        accessibilityRole="button"
        accessibilityLabel={`Preferences: ${prefsLabel}`}
      >
        <Ionicons name="options-outline" size={23} color="#F7EEFF" />
        {filtered ? <View style={styles.headerDot} /> : null}
      </TouchableOpacity>
    </View>
  );
}

/** Subtle full-screen concentric 12-lobe plum waves used while searching / on call */
function ExploreWaveBackdrop() {
  const { width, height } = useWindowDimensions();
  const cx = width / 2;
  const cy = height * 0.46;
  const baseR = Math.min(width, height) * 0.34;
  const paths = useMemo(
    () =>
      [0.65, 0.82, 1.0, ...OUTER_RING_SCALES].map((s) =>
        buildScallopPath(cx, cy, baseR * s),
      ),
    [cx, cy, baseR],
  );
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width={width} height={height}>
        {paths.map((d, i) => (
          <Path
            key={`bg-wave-${i}`}
            d={d}
            fill="none"
            stroke={HERO_OUTER_STROKE}
            strokeWidth={1.15}
          />
        ))}
      </Svg>
    </View>
  );
}

function IdleHome({
  onVideo,
  onVoice,
}: {
  onVideo: () => void;
  onVoice: () => void;
}) {
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomInset = useStableBottomInset();
  const tabClearance = getTabBarClearance(bottomInset);
  const { reduceMotion } = useAccessibility();
  const [selectedMode, setSelectedMode] = useState<"video" | "voice">("video");
  const [stageLayout, setStageLayout] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });

  const floatAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) {
      floatAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration: 3200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 3200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [floatAnim, reduceMotion]);

  const stageW = stageLayout.w > 0 ? stageLayout.w : winW;
  const stageH = stageLayout.h > 0 ? stageLayout.h : winH;
  const topHeaderClearance = Math.max(insets.top, 12) + 52;
  const usableH = Math.max(240, stageH - topHeaderClearance - tabClearance);
  const isTablet = Math.min(winW, winH) >= 600;
  const isShort = usableH < 350;

  // Responsive hero diameter so the 12-lobe medallion + 8 orbiting avatars stay
  // centered and unclipped on compact phones, tall phones, tablets, foldables & landscape.
  const controlsReserve = isShort ? 58 : 82;
  const maxSpan = Math.min(
    stageW - insets.left - insets.right - (isTablet ? 56 : 20),
    usableH - controlsReserve,
    isTablet ? 470 : 386,
  );
  const heroSpan = Math.max(220, maxSpan);
  const medallionR = heroSpan * 0.382;
  const avatarSize = Math.max(40, Math.round(heroSpan * 0.162));
  const avatarRingPad = Math.max(3, Math.round(avatarSize * 0.068));

  // Exact center of the medallion between the transparent top header and bottom controls
  const cx = stageW / 2;
  const cy =
    topHeaderClearance +
    Math.max(
      heroSpan / 2 + 4,
      (usableH - controlsReserve) / 2 + (isShort ? 0 : 4),
    );

  const svgGeometry = useMemo(() => {
    const outer = OUTER_RING_SCALES.map((s) =>
      buildScallopPath(cx, cy, medallionR * s),
    );
    const main = buildScallopPath(cx, cy, medallionR);
    const inner = INNER_RING_SCALES.map((s) =>
      buildScallopPath(cx, cy, medallionR * s),
    );
    return { outer, main, inner };
  }, [cx, cy, medallionR]);

  const headlineSize =
    heroSpan < 270 ? 15.5 : heroSpan < 330 ? 18 : isTablet ? 24 : 20.5;
  const headlineLine = Math.round(headlineSize * 1.24);
  const ctaHeight = heroSpan < 270 ? 32 : isTablet ? 42 : 36;
  const ctaFontSize = heroSpan < 270 ? 11.5 : isTablet ? 14 : 12.5;

  const handleStart = () => {
    if (selectedMode === "video") onVideo();
    else onVoice();
  };

  return (
    <View
      style={styles.heroStage}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        const h = Math.round(e.nativeEvent.layout.height);
        if (
          w > 0 &&
          h > 0 &&
          (Math.abs(w - stageLayout.w) > 1 || Math.abs(h - stageLayout.h) > 1)
        ) {
          setStageLayout({ w, h });
        }
      }}
    >
      {/* Full-bleed concentric wave lines + central lavender 12-lobe scalloped medallion */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width={stageW} height={stageH}>
          {svgGeometry.outer.map((d, idx) => (
            <Path
              key={`outer-wave-${idx}`}
              d={d}
              fill="none"
              stroke={HERO_OUTER_STROKE}
              strokeWidth={1.15}
            />
          ))}
          <Path d={svgGeometry.main} fill={HERO_LAVENDER} />
          {svgGeometry.inner.map((d, idx) => (
            <Path
              key={`inner-wave-${idx}`}
              d={d}
              fill="none"
              stroke={HERO_INNER_STROKE}
              strokeWidth={1.1}
            />
          ))}
        </Svg>
      </View>

      {/* 8 vibrant colored circular portraits around the medallion perimeter */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {HERO_AVATARS.map((item, idx) => {
          const rad = (item.angleDeg * Math.PI) / 180;
          const orbitR = scallopRadiusAt(rad, medallionR);
          const ax = cx + orbitR * Math.cos(rad) - avatarSize / 2;
          const ay = cy + orbitR * Math.sin(rad) - avatarSize / 2;
          const innerSize = avatarSize - avatarRingPad * 2;
          const dir = idx % 2 === 0 ? 1 : -1;

          return (
            <Animated.View
              key={`hero-av-${idx}`}
              style={[
                styles.orbitAvatar,
                {
                  left: ax,
                  top: ay,
                  width: avatarSize,
                  height: avatarSize,
                  borderRadius: avatarSize / 2,
                  backgroundColor: item.bg,
                  padding: avatarRingPad,
                  transform: [
                    {
                      translateY: floatAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-2 * dir, 2 * dir],
                      }),
                    },
                  ],
                },
              ]}
            >
              <View
                style={{
                  width: innerSize,
                  height: innerSize,
                  borderRadius: innerSize / 2,
                  overflow: "hidden",
                  backgroundColor: item.bg,
                }}
              >
                <Image
                  source={item.source}
                  style={styles.orbitAvatarImg}
                  contentFit="cover"
                />
              </View>
            </Animated.View>
          );
        })}
      </View>

      {/* Center copy + dark plum capsule CTA button inside the lavender medallion */}
      <View
        pointerEvents="box-none"
        style={[
          styles.medallionCenterBox,
          {
            left: cx - medallionR * 0.72,
            top: cy - medallionR * 0.56,
            width: medallionR * 1.44,
            height: medallionR * 1.12,
          },
        ]}
      >
        <Text
          maxFontSizeMultiplier={1.15}
          style={[
            styles.medallionHeadline,
            {
              fontSize: headlineSize,
              lineHeight: headlineLine,
            },
          ]}
        >
          {"Meet someone new,\ntalk live instantly."}
        </Text>

        <TouchableOpacity
          activeOpacity={0.86}
          onPress={handleStart}
          accessibilityRole="button"
          accessibilityLabel={
            selectedMode === "video" ? "Start video call" : "Start voice call"
          }
          style={[
            styles.medallionCtaPill,
            {
              height: ctaHeight,
              borderRadius: ctaHeight / 2,
              paddingHorizontal: isTablet ? 24 : 18,
              marginTop: isShort ? 10 : 14,
            },
          ]}
        >
          <Text
            maxFontSizeMultiplier={1.15}
            style={[styles.medallionCtaText, { fontSize: ctaFontSize }]}
          >
            {selectedMode === "video" ? "Start video call" : "Start voice call"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Compact Video / Voice mode switcher anchored cleanly above the floating tab bar */}
      <View
        style={[
          styles.bottomModeDock,
          { bottom: tabClearance + (isShort ? 2 : 8) },
        ]}
      >
        <View style={styles.modeSegment}>
          <Pressable
            onPress={() => setSelectedMode("video")}
            accessibilityRole="tab"
            accessibilityState={{ selected: selectedMode === "video" }}
            style={[
              styles.modePillBtn,
              selectedMode === "video" && styles.modePillBtnActive,
            ]}
          >
            <Ionicons
              name="videocam"
              size={15}
              color={selectedMode === "video" ? HERO_PLUM : "#F5EAFF"}
            />
            <Text
              maxFontSizeMultiplier={1.2}
              style={[
                styles.modePillText,
                selectedMode === "video" && styles.modePillTextActive,
              ]}
            >
              Video
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setSelectedMode("voice")}
            accessibilityRole="tab"
            accessibilityState={{ selected: selectedMode === "voice" }}
            style={[
              styles.modePillBtn,
              selectedMode === "voice" && styles.modePillBtnActive,
            ]}
          >
            <Ionicons
              name="call"
              size={14}
              color={selectedMode === "voice" ? HERO_PLUM : "#F5EAFF"}
            />
            <Text
              maxFontSizeMultiplier={1.2}
              style={[
                styles.modePillText,
                selectedMode === "voice" && styles.modePillTextActive,
              ]}
            >
              Voice
            </Text>
          </Pressable>
        </View>

        <View style={styles.idleFootRow}>
          <Ionicons
            name="lock-closed"
            size={11}
            color="rgba(226, 200, 255, 0.72)"
          />
          <Text maxFontSizeMultiplier={1.2} style={styles.idleFoot}>
            Anonymous · Skip anytime
          </Text>
        </View>
      </View>
    </View>
  );
}

function ExplorePrefsSheet({
  visible,
  initial,
  onClose,
  onSave,
}: {
  visible: boolean;
  initial: ExplorePrefs;
  onClose: () => void;
  onSave: (next: ExplorePrefs) => void;
}) {
  const { user } = useAuth();
  const { showAlert } = useAppAlert();
  const bottomInset = useStableBottomInset();
  const [showMe, setShowMe] = useState<ShowMeValue>(initial.showMe);
  const [verifiedOnly, setVerifiedOnly] = useState(initial.verifiedOnly);
  const [hasExplorePrefs, setHasExplorePrefs] = useState(false);
  const [planName, setPlanName] = useState<string | null>(null);
  const [buying, setBuying] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const buyingRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const token = await getAuthToken();
      if (!token) {
        setHasExplorePrefs(false);
        return;
      }
      const status = await fetchSubscriptionStatus(token);
      setHasExplorePrefs(hasExplorePrefsAccess(status));
      setPlanName(status.isActive ? status.planName : null);
    } catch {
      setHasExplorePrefs(false);
      setPlanName(null);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setShowMe(initial.showMe);
    setVerifiedOnly(initial.verifiedOnly);
    void refreshStatus();
  }, [visible, initial, refreshStatus]);

  const onSubscribe = useCallback(async () => {
    // Prevent double-tap / re-entry (Modal + Razorpay/Alert stacks freeze the app)
    if (buyingRef.current) return;
    buyingRef.current = true;
    setBuying(true);

    // Close prefs sheet FIRST — nested Modal + Razorpay/Alert freezes RN UI
    onClose();
    await new Promise((r) => setTimeout(r, 400));

    try {
      const token = await getAuthToken();
      if (!token) {
        showAlert({
          title: "Sign in required",
          message: "Please log in to subscribe.",
        });
        return;
      }
      const result = await initiateSubscriptionPurchase(
        token,
        "explore",
        "monthly",
        user?.name || "User",
        user?.email || "",
      );
      if (result.success) {
        await refreshStatus();
        const until = result.subscription?.expiresAt
          ? formatExpiry(result.subscription.expiresAt)
          : "";
        showAlert({
          title: "Explore Plus active",
          message: until
            ? `₹99/month unlocked until ${until}. Choose who you want to meet.`
            : "₹99/month unlocked. Choose who you want to meet.",
        });
      } else if (result.error && result.error !== "Payment cancelled") {
        showAlert({
          title: "Couldn’t subscribe",
          message: result.error,
        });
      }
    } catch (e: any) {
      showAlert({
        title: "Couldn’t subscribe",
        message: e?.message || "Something went wrong. Try again.",
      });
    } finally {
      buyingRef.current = false;
      setBuying(false);
    }
  }, [onClose, refreshStatus, showAlert, user?.email, user?.name]);

  const locked = !hasExplorePrefs;

  return (
    <SmoothBottomSheet visible={visible} onClose={onClose}>
      <View
        style={[
          styles.sheet,
          { paddingBottom: Math.max(24, bottomInset + 16) },
        ]}
      >
        <View style={styles.sheetHandle} />
        <Text style={styles.sheetTitle}>Preferences</Text>
        <Text style={styles.sheetSub}>Who you want to meet on Explore</Text>

        {/* Explore Plus — ₹99 / month */}
        <SettingsCard
          style={[styles.subCard, hasExplorePrefs && styles.subCardActive]}
        >
          <View style={styles.subCardTop}>
            <View style={{ flex: 1 }}>
              <Text style={styles.subCardTitle}>Explore Plus</Text>
              <Text style={styles.subCardPrice}>₹99 / month</Text>
            </View>
            {hasExplorePrefs ? (
              <View style={styles.subActivePill}>
                <Text style={styles.subActivePillText}>
                  {planName || "Active"}
                </Text>
              </View>
            ) : (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={onSubscribe}
                disabled={buying || loadingStatus}
                style={styles.subBuyBtn}
              >
                {buying ? (
                  <ActivityIndicator size="small" color={btnFg()} />
                ) : (
                  <Text style={styles.subBuyBtnText}>Subscribe</Text>
                )}
              </TouchableOpacity>
            )}
          </View>
          {!hasExplorePrefs ? (
            <PaymentTrustStrip style={{ marginTop: 10 }} />
          ) : null}
        </SettingsCard>

        <SettingsSectionHeader title={locked ? "Show me · Plus" : "Show me"} />
        <SettingsCard style={styles.chipCard}>
          <View style={styles.chipRow}>
            {SHOW_ME_OPTIONS.filter((opt) => opt.value !== "All").map((opt) => {
              const on = showMe === opt.value;
              const disabled = locked;
              return (
                <TouchableOpacity
                  key={opt.value}
                  activeOpacity={0.8}
                  disabled={disabled || buying}
                  onPress={() => {
                    if (disabled || buying) return;
                    // Tap again to clear back to all genders (no "Everyone" chip)
                    setShowMe(on ? "All" : opt.value);
                  }}
                  style={[
                    styles.chip,
                    on && styles.chipOn,
                    disabled && styles.chipLocked,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      on && styles.chipTextOn,
                      disabled && styles.chipTextLocked,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </SettingsCard>

        <SettingsCard style={styles.toggleCard}>
          <View style={[styles.toggleRow, locked && { opacity: 0.55 }]}>
            <Text style={styles.toggleTitle}>Verified only</Text>
            <SettingsSwitch
              value={locked ? false : verifiedOnly}
              disabled={locked || buying || loadingStatus}
              onValueChange={(v) => {
                if (locked || buying) return;
                setVerifiedOnly(v);
              }}
              accessibilityLabel="Verified only"
            />
          </View>
        </SettingsCard>
        <SettingsFootnote style={styles.prefsFootnote}>
          {locked
            ? "Unlock with Explore Plus · ₹99/mo."
            : "Match with photo-verified profiles."}
        </SettingsFootnote>

        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() =>
            onSave({
              showMe: locked ? "All" : showMe,
              verifiedOnly: locked ? false : verifiedOnly,
            })
          }
          style={styles.saveBtn}
        >
          <Text style={styles.saveBtnText}>Save</Text>
        </TouchableOpacity>
      </View>
    </SmoothBottomSheet>
  );
}

function SearchingState({
  mode,
  cooldownSec = 0,
  onSkip,
  onLeave,
}: {
  mode: "video" | "voice";
  cooldownSec?: number;
  onSkip: () => void;
  onLeave: () => void;
}) {
  const [startedAt] = useState(() => Date.now());
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const iv = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(iv);
  }, [startedAt]);

  const cooling = cooldownSec > 0;
  const mm = Math.floor(elapsed / 60);
  const ss = String(elapsed % 60).padStart(2, "0");
  const modeLabel = mode === "video" ? "Video" : "Voice";

  return (
    <TabPadded style={styles.searchScreen}>
      <View style={styles.searchNote}>
        <Ionicons name="lock-closed" size={12} color="rgba(226, 200, 255, 0.75)" />
        <Text style={styles.searchNoteText}>
          Anonymous · only your ID is shown
        </Text>
      </View>

      <View style={styles.searchCenter}>
        <View style={styles.searchAvatar}>
          <Ionicons name="person" size={64} color={HERO_PLUM} />
        </View>
        <Text style={styles.searchTitle}>Finding someone</Text>
        <Text style={styles.searchStatus}>
          {cooling
            ? `Next match in ${cooldownSec}s`
            : `${modeLabel} · Searching ${mm}:${ss}`}
        </Text>
      </View>

      <View style={styles.searchActions}>
        <SearchAction
          icon="shuffle"
          label={cooling ? `${cooldownSec}s` : "Skip"}
          onPress={onSkip}
          disabled={cooling}
          primary
        />
        <SearchAction icon="close" label="Leave" onPress={onLeave} danger />
      </View>
    </TabPadded>
  );
}

function SearchAction({
  icon,
  label,
  onPress,
  disabled,
  danger,
  primary,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  primary?: boolean;
}) {
  const filled = danger || primary;
  return (
    <View style={styles.searchActionItem}>
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          styles.searchActionBtn,
          primary && styles.searchActionPrimary,
          danger && styles.searchActionDanger,
          disabled && { opacity: 0.45 },
        ]}
      >
        <Ionicons name={icon} size={26} color={filled ? "#FFFFFF" : T.text} />
      </TouchableOpacity>
      <Text style={styles.searchActionLabel}>{label}</Text>
    </View>
  );
}

function MatchedState({
  peer,
  mode,
}: {
  peer: {
    name: string;
    publicId: string;
    photo?: string;
    gender?: string;
  };
  mode: "video" | "voice";
}) {
  const id = String(peer.publicId || "").trim().toUpperCase();
  return (
    <TabPadded style={styles.callScreen}>
      <View style={styles.searchNote}>
        <Ionicons name="lock-closed" size={12} color="rgba(226, 200, 255, 0.75)" />
        <Text style={styles.searchNoteText}>Name hidden · ID only</Text>
      </View>
      <View style={styles.searchCenter}>
        <WhatsAppAvatar
          name={id || "Anonymous"}
          publicId={id}
          photo={peer.photo || ""}
          gender={peer.gender}
          size={128}
        />
        <Text style={styles.searchTitle}>{id || "Anonymous"}</Text>
        <Text style={styles.searchStatus}>
          Connecting {mode === "video" ? "video" : "voice"}…
        </Text>
      </View>
    </TabPadded>
  );
}

function LiveCallState({
  name,
  publicId,
  photo,
  gender,
}: {
  name?: string;
  publicId?: string;
  photo?: string;
  gender?: string;
}) {
  const uri = resolveMediaUrl(photo) || photo || "";
  const id = String(publicId || "").trim().toUpperCase();
  // Explore anonymity: DP + public ID only (ignore real name)
  const display = id || getDisplayName(name, publicId) || "Anonymous";

  return (
    <TabPadded style={styles.callScreen}>
      <View style={styles.searchNote}>
        <Ionicons name="lock-closed" size={12} color="rgba(226, 200, 255, 0.75)" />
        <Text style={styles.searchNoteText}>Name hidden · ID only</Text>
      </View>
      <View style={styles.searchCenter}>
        <WhatsAppAvatar
          name={display}
          publicId={id}
          photo={uri}
          gender={gender}
          size={128}
        />
        <Text style={styles.searchTitle}>{display}</Text>
        <View style={styles.onCallRow}>
          <View style={styles.onCallDot} />
          <Text style={[styles.searchStatus, { marginTop: 0 }]}>On call · controls are on the call screen</Text>
        </View>
      </View>
    </TabPadded>
  );
}

const styles = themedStyles(() =>
  StyleSheet.create({
  headerIconBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  headerDot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: HERO_LAVENDER,
  },
  optionCard: {
    backgroundColor: T.surface,
    borderRadius: 24,
    overflow: "hidden",
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 18,
  },
  optionIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: tc("#6750A4", "bg"),
    alignItems: "center",
    justifyContent: "center",
  },
  optionCopy: {
    flex: 1,
  },
  optionTitle: {
    fontSize: 16.5,
    fontWeight: "500",
    color: T.text,
  },
  optionSub: {
    marginTop: 2,
    fontSize: 13,
    color: T.muted,
  },
  optionDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: T.border,
    marginLeft: 74,
  },
  callScreen: {
    flex: 1,
    paddingHorizontal: 24,
  },
  onCallRow: {
    marginTop: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  onCallDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: T.online,
  },
  root: {
    flex: 1,
    backgroundColor: HERO_PLUM,
  },
  safe: {
    flex: 1,
    backgroundColor: "transparent",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 16,
    paddingRight: 8,
    paddingTop: 4,
    paddingBottom: 6,
    backgroundColor: "transparent",
    zIndex: 10,
  },
  headerTitle: {
    fontSize: 30,
    fontWeight: "700",
    color: "#F8F0FF",
    letterSpacing: -0.4,
  },
  body: {
    flex: 1,
  },
  heroStage: {
    ...StyleSheet.absoluteFill,
    overflow: "hidden",
  },
  orbitAvatar: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#14000E",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.34,
    shadowRadius: 8,
    elevation: 6,
  },
  orbitAvatarImg: {
    width: "100%",
    height: "100%",
  },
  medallionCenterBox: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  medallionHeadline: {
    color: HERO_PLUM,
    fontWeight: "800",
    textAlign: "center",
    letterSpacing: -0.5,
  },
  medallionCtaPill: {
    backgroundColor: HERO_PLUM,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#1E0116",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.24,
    shadowRadius: 6,
    elevation: 4,
  },
  medallionCtaText: {
    color: "#FFFFFF",
    fontWeight: "700",
    letterSpacing: -0.1,
  },
  bottomModeDock: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 8,
  },
  modeSegment: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(226, 200, 255, 0.14)",
    borderRadius: 999,
    padding: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(226, 200, 255, 0.24)",
    gap: 4,
  },
  modePillBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 18,
    borderRadius: 17,
  },
  modePillBtnActive: {
    backgroundColor: HERO_LAVENDER,
  },
  modePillText: {
    fontSize: 13.5,
    fontWeight: "600",
    color: "#F5EAFF",
  },
  modePillTextActive: {
    color: HERO_PLUM,
    fontWeight: "700",
  },
  idleFootRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingTop: 8,
  },
  idleFoot: {
    fontSize: 11.5,
    color: "rgba(226, 200, 255, 0.72)",
  },
  /* Prefs sheet — smooth in-tree sheet so footer tabs stay visible */
  sheet: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    backgroundColor: SETTINGS_UI.bg,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 10,
    paddingBottom: Platform.OS === "ios" ? 18 : 14,
    zIndex: 1,
    elevation: 8,
  },
  sheetHandle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: SETTINGS_UI.chevron,
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 22,
    fontWeight: "700",
    color: SETTINGS_UI.text,
    textAlign: "center",
    letterSpacing: -0.3,
  },
  sheetSub: {
    marginTop: 4,
    marginBottom: 16,
    fontSize: 14.5,
    color: SETTINGS_UI.secondary,
    textAlign: "center",
  },
  subCard: {
    padding: 16,
  },
  subCardActive: {
    borderWidth: 1.5,
    borderColor: tc("#6750A4", "line"),
  },
  subCardTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  subCardTitle: {
    fontSize: 17.5,
    fontWeight: "600",
    color: SETTINGS_UI.text,
  },
  subCardPrice: {
    marginTop: 2,
    fontSize: 15,
    fontWeight: "500",
    color: SETTINGS_UI.secondary,
  },
  subBuyBtn: {
    backgroundColor: btnBg(),
    paddingHorizontal: 16,
    minHeight: 38,
    justifyContent: "center",
    borderRadius: 19,
    minWidth: 96,
    alignItems: "center",
  },
  subBuyBtnText: {
    color: btnFg(),
    fontSize: 14.5,
    fontWeight: "700",
  },
  subActivePill: {
    backgroundColor: SETTINGS_UI.primarySoft,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
  },
  subActivePillText: {
    color: SETTINGS_UI.primary,
    fontSize: 12.5,
    fontWeight: "700",
  },
  chipCard: {
    padding: 12,
  },
  chipRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 8,
    width: "100%",
  },
  chip: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 16,
    backgroundColor: SETTINGS_UI.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  chipOn: {
    backgroundColor: btnBg(),
  },
  chipLocked: {
    opacity: 0.5,
  },
  chipText: {
    fontSize: 15,
    fontWeight: "600",
    color: SETTINGS_UI.text,
    textAlign: "center",
  },
  chipTextOn: {
    color: btnFg(),
  },
  chipTextLocked: {
    color: SETTINGS_UI.secondary,
  },
  toggleCard: {
    marginTop: 14,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    minHeight: 54,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  toggleTitle: {
    fontSize: 17.5,
    fontWeight: "400",
    color: SETTINGS_UI.text,
  },
  prefsFootnote: {
    marginBottom: 4,
  },
  saveBtn: {
    marginHorizontal: 16,
    marginTop: 14,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    borderRadius: 24,
    backgroundColor: btnBg(),
  },
  saveBtnText: {
    color: btnFg(),
    fontSize: 17,
    fontWeight: "700",
  },
  searchScreen: {
    flex: 1,
    paddingHorizontal: 24,
  },
  searchNote: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingTop: 4,
  },
  searchNoteText: {
    fontSize: 12,
    color: "rgba(226, 200, 255, 0.78)",
  },
  searchCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 40,
  },
  searchAvatar: {
    width: 124,
    height: 124,
    borderRadius: 62,
    backgroundColor: HERO_LAVENDER,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    borderWidth: 3,
    borderColor: "rgba(226, 200, 255, 0.35)",
  },
  searchTitle: {
    marginTop: 22,
    fontSize: 25,
    fontWeight: "700",
    color: "#F8F0FF",
    textAlign: "center",
  },
  searchStatus: {
    marginTop: 6,
    fontSize: 16,
    color: "rgba(226, 200, 255, 0.8)",
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  searchActions: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 56,
    paddingBottom: 12,
  },
  searchActionItem: {
    alignItems: "center",
    gap: 8,
  },
  searchActionBtn: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: HERO_LAVENDER,
    alignItems: "center",
    justifyContent: "center",
  },
  searchActionPrimary: {
    backgroundColor: "#8E44EC",
  },
  searchActionDanger: {
    backgroundColor: "#EA0038",
  },
  searchActionLabel: {
    fontSize: 13,
    color: "rgba(226, 200, 255, 0.85)",
  },
}),
);
