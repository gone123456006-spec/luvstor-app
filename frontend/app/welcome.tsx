import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  useFonts,
} from "@expo-google-fonts/inter";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Path,
  RadialGradient,
  Rect,
  Stop,
  LinearGradient as SvgLinearGradient,
} from "react-native-svg";
import DeviceTransferModal from "../components/DeviceTransferModal";
import {
  getGoogleAuthConfigHint,
  isGoogleAuthConfigured,
} from "../config/googleAuth";
import { useAccessibility } from "../contexts/AccessibilityContext";
import { useAuth } from "../contexts/AuthContext";
import { mapGoogleSignInError, useGoogleAuth } from "../hooks/useGoogleAuth";
import { useResponsive } from "../hooks/useResponsive";
import { ApiError, apiGoogleLogin, warmUpServer } from "../utils/api";
import { routeAfterSignIn } from "../utils/auth";
import { consumePendingProfileId } from "../utils/pendingProfileLink";
import { normalizePublicId } from "../utils/profileLinks";
import { claimPendingReferralInBackground } from "../utils/referrals";

const LUVSTOR_LOGO = require("../assets/images/luvstoer logo.png");
const LOGO_ASPECT_RATIO = 438 / 115;

type HatKind =
  | "none"
  | "santa"
  | "beret"
  | "helmet"
  | "straw"
  | "party"
  | "chef"
  | "pirate"
  | "crown"
  | "sailor"
  | "cap";

type MascotSpec = {
  /** Primary pastel metallic stop */
  c1: string;
  /** Secondary highlight stop */
  c2: string;
  /** Outer glass rim / stroke */
  edge: string;
  /** Hollow translucent glass outline vs. filled metallic clay */
  hollow?: boolean;
  /** Optional playful mini hat matching the reference */
  hat?: HatKind;
  /** Tilt in degrees */
  rotate: number;
  /** Scale relative to base iconSize */
  scale: number;
  /** Row-level opacity multiplier */
  opacity?: number;
};

/**
 * Staggered 6-row grid mirroring the reference welcome screen composition:
 * playful glossy pastel mascots with hats, varied tilts/scales, fading smoothly
 * into pure white at the bottom.
 */
const GRID_ROWS: MascotSpec[][] = [
  // Row 0 (partially cropped behind status bar like reference)
  [
    { c1: "#E5C1A8", c2: "#FFF4EB", edge: "#C99679", hollow: true, rotate: -10, scale: 1.02 },
    { c1: "#DFA18B", c2: "#F8D9CE", edge: "#B9755F", rotate: 9, scale: 0.94 },
    { c1: "#C7D6C2", c2: "#F2F7EE", edge: "#8EA487", hat: "beret", rotate: -6, scale: 0.98 },
    { c1: "#F4C2DC", c2: "#FFF0F7", edge: "#E49EC4", hollow: true, rotate: 12, scale: 1.08 },
    { c1: "#D8D6DF", c2: "#F7F6FA", edge: "#A4A0B1", hollow: true, rotate: -14, scale: 0.96 },
  ],
  // Row 1
  [
    { c1: "#BDD8CA", c2: "#EFF9F3", edge: "#80AA96", hollow: true, hat: "santa", rotate: -5, scale: 1.08 },
    { c1: "#95ADA6", c2: "#D8E5E1", edge: "#647E77", hat: "beret", rotate: -12, scale: 0.86 },
    { c1: "#F8CCE2", c2: "#FFF3F9", edge: "#EB9EC6", hollow: true, hat: "helmet", rotate: 6, scale: 0.96 },
    { c1: "#C7A698", c2: "#F2E3DB", edge: "#977365", hollow: true, rotate: -9, scale: 1.04 },
    { c1: "#F4D0E2", c2: "#FFF5FA", edge: "#E6A9C8", hollow: true, hat: "straw", rotate: 10, scale: 0.95 },
    { c1: "#B6B8BE", c2: "#ECEEF1", edge: "#858891", hollow: true, rotate: -16, scale: 0.84 },
  ],
  // Row 2
  [
    { c1: "#F2CBB4", c2: "#FFF5EE", edge: "#DFA182", hollow: true, rotate: -7, scale: 0.92 },
    { c1: "#B6D2E4", c2: "#EDF6FC", edge: "#7DA3BD", hollow: true, rotate: 13, scale: 1.04 },
    { c1: "#9BB3AD", c2: "#DCEAE6", edge: "#67807A", hat: "party", rotate: -10, scale: 0.94 },
    { c1: "#DFBF9A", c2: "#FAF0E1", edge: "#B08962", rotate: 8, scale: 1.0 },
    { c1: "#ECC6A8", c2: "#FFF3E8", edge: "#D19B73", hollow: true, rotate: -11, scale: 0.95 },
  ],
  // Row 3
  [
    { c1: "#D3C4DA", c2: "#F5EFF8", edge: "#A38FAF", rotate: -4, scale: 0.94 },
    { c1: "#C7B8D6", c2: "#F6F1FB", edge: "#9B86B1", hollow: true, hat: "chef", rotate: 4, scale: 1.04 },
    { c1: "#CAD494", c2: "#F7FAE3", edge: "#96A358", hat: "pirate", rotate: -9, scale: 1.06 },
    { c1: "#B5CEDC", c2: "#EDF7FC", edge: "#7EA2B8", hollow: true, hat: "crown", rotate: 6, scale: 1.06 },
    { c1: "#DFC0AE", c2: "#FAF0E9", edge: "#BA8E77", hollow: true, hat: "sailor", rotate: -5, scale: 1.04 },
    { c1: "#B6CEC2", c2: "#EFF7F2", edge: "#84A393", hollow: true, rotate: 9, scale: 0.92 },
  ],
  // Row 4 (softening slightly)
  [
    { c1: "#E4C5AD", c2: "#FBF1E8", edge: "#C79A7B", hollow: true, rotate: -12, scale: 0.9, opacity: 0.88 },
    { c1: "#DEC4A6", c2: "#FAF2E8", edge: "#B9936D", hat: "santa", rotate: 5, scale: 0.96, opacity: 0.9 },
    { c1: "#C8BFD7", c2: "#F3EFF8", edge: "#9B8EB1", hollow: true, rotate: -7, scale: 1.04, opacity: 0.88 },
    { c1: "#D8C6B6", c2: "#F8F2EC", edge: "#B79B84", hollow: true, hat: "sailor", rotate: 10, scale: 0.84, opacity: 0.85 },
    { c1: "#EAD4BE", c2: "#FDF6EE", edge: "#CFA887", hollow: true, rotate: -11, scale: 0.94, opacity: 0.84 },
    { c1: "#C6CBD6", c2: "#F1F3F8", edge: "#959CB0", hat: "cap", rotate: 4, scale: 1.06, opacity: 0.9 },
  ],
  // Row 5 (fades into pure white bottom section)
  [
    { c1: "#C7D6E6", c2: "#F2F7FC", edge: "#9FB2C7", rotate: -6, scale: 1.02, opacity: 0.56 },
    { c1: "#E2DCE8", c2: "#F9F7FB", edge: "#C6BBD0", hollow: true, rotate: 9, scale: 0.96, opacity: 0.5 },
    { c1: "#CFE0D9", c2: "#F3F9F6", edge: "#A3BCB2", hollow: true, rotate: -8, scale: 1.04, opacity: 0.48 },
    { c1: "#D8D6DF", c2: "#F8F7FA", edge: "#B7B3C3", hollow: true, rotate: 7, scale: 0.96, opacity: 0.44 },
    { c1: "#C6D5CD", c2: "#F2F7F4", edge: "#9EB2A7", hat: "crown", rotate: -4, scale: 0.9, opacity: 0.46 },
  ],
];

/**
 * Playful rounded puffy heart-mascot silhouette (Luvstor brand feel with
 * the same friendly chubby proportions as the reference icons).
 */
const HEART_PATH =
  "M50 86 C47 86 18 66 15 44 C12.5 26 26 16 38 19 C44.5 20.5 48.2 26 50 30.5 C51.8 26 55.5 20.5 62 19 C74 16 87.5 26 85 44 C82 66 53 86 50 86 Z";

function MiniHat({ hat }: { hat?: HatKind }) {
  if (!hat || hat === "none") return null;
  switch (hat) {
    case "santa":
      return (
        <G transform="translate(30, -2) rotate(-10, 20, 14)">
          <Path d="M6 21 C8 6 24 1 35 12 C29 14 25 18 24 21 Z" fill="#E95D5D" />
          <Circle cx="36" cy="13" r="4.2" fill="#FFFFFF" stroke="#E2E5EB" strokeWidth="0.8" />
          <Rect x="3" y="18.5" width="25" height="6.2" rx="3.1" fill="#FFFFFF" stroke="#E2E5EB" strokeWidth="0.8" />
        </G>
      );
    case "beret":
      return (
        <G transform="translate(26, 2) rotate(-12, 20, 12)">
          <Ellipse cx="20" cy="16" rx="14" ry="7.2" fill="#5D646B" />
          <Ellipse cx="18" cy="13.5" rx="9" ry="3.2" fill="#7B848C" opacity={0.5} />
          <Rect x="18.6" y="6.5" width="2.8" height="4.5" rx="1.4" fill="#464C52" />
        </G>
      );
    case "helmet":
      return (
        <G transform="translate(28, -1)">
          <Path d="M8 21 C8 9 14 5 22 5 C30 5 36 9 36 21 Z" fill="#F9CF48" />
          <Rect x="19.5" y="4.5" width="5" height="10" rx="2" fill="#E8B82E" />
          <Rect x="5" y="19" width="34" height="4.4" rx="2.2" fill="#F2BF32" />
          <Ellipse cx="16" cy="12" rx="4.5" ry="2.2" fill="#FFF3B8" opacity={0.65} />
        </G>
      );
    case "straw":
      return (
        <G transform="translate(26, 1) rotate(5, 24, 14)">
          <Ellipse cx="24" cy="20" rx="18" ry="4.5" fill="#EBD08A" stroke="#CEAE61" strokeWidth="1" />
          <Path d="M13 19 C13 10 17 7 24 7 C31 7 35 10 35 19 Z" fill="#F2DA9B" stroke="#CEAE61" strokeWidth="0.9" />
          <Rect x="13" y="15.5" width="22" height="3.2" rx="1.4" fill="#D5866E" />
        </G>
      );
    case "party":
      return (
        <G transform="translate(29, -4) rotate(-8, 18, 16)">
          <Path d="M18 2 L29 24 L7 24 Z" fill="#9E94DE" />
          <Path d="M13 12 L23 12 L25 16 L11 16 Z" fill="#F7C7DA" />
          <Path d="M10 19 L26 19 L27.5 22.5 L8.5 22.5 Z" fill="#9CE0CE" />
          <Circle cx="18" cy="2.5" r="3.4" fill="#F8D65E" />
        </G>
      );
    case "chef":
      return (
        <G transform="translate(25, -4)">
          <Circle cx="15" cy="12" r="8.5" fill="#FFFFFF" stroke="#DCDFE6" strokeWidth="1" />
          <Circle cx="25" cy="9" r="9.5" fill="#FFFFFF" stroke="#DCDFE6" strokeWidth="1" />
          <Circle cx="35" cy="12" r="8.5" fill="#FFFFFF" stroke="#DCDFE6" strokeWidth="1" />
          <Rect x="12" y="15" width="26" height="10" rx="2.5" fill="#FFFFFF" stroke="#DCDFE6" strokeWidth="1" />
        </G>
      );
    case "pirate":
      return (
        <G transform="translate(23, 0) rotate(-10, 26, 16)">
          <Path d="M4 22 C8 12 18 7 26 8 C34 7 44 12 48 22 C38 19 14 19 4 22 Z" fill="#3E3C42" />
          <Path d="M4 22 C16 17 36 17 48 22" stroke="#E5B95B" strokeWidth="1.4" fill="none" />
          <Circle cx="26" cy="14.5" r="3.2" fill="#FFFFFF" />
          <Rect x="24" y="16.5" width="4" height="2" rx="0.8" fill="#FFFFFF" />
        </G>
      );
    case "crown":
      return (
        <G transform="translate(29, -2) rotate(4, 20, 14)">
          <Path d="M6 21 L9 8 L16 15 L21 5 L26 15 L33 8 L36 21 Z" fill="#F6C952" stroke="#D9A62E" strokeWidth="1" />
          <Circle cx="9" cy="7.5" r="2.2" fill="#FFE88A" />
          <Circle cx="21" cy="4.5" r="2.5" fill="#FFE88A" />
          <Circle cx="33" cy="7.5" r="2.2" fill="#FFE88A" />
          <Rect x="6" y="19" width="30" height="4" rx="2" fill="#E3B132" />
        </G>
      );
    case "sailor":
      return (
        <G transform="translate(27, 2)">
          <Ellipse cx="23" cy="17.5" rx="14.5" ry="6" fill="#FFFFFF" stroke="#CFD6DF" strokeWidth="1" />
          <Path d="M12 17 C12 10 34 10 34 17 Z" fill="#FFFFFF" stroke="#CFD6DF" strokeWidth="1" />
          <Rect x="10.5" y="17.5" width="25" height="3.2" rx="1.6" fill="#829CC2" />
          <Circle cx="23" cy="11.5" r="2.2" fill="#829CC2" />
        </G>
      );
    case "cap":
      return (
        <G transform="translate(26, 2) rotate(-5, 22, 16)">
          <Path d="M10 19 C10 9 34 9 34 19 Z" fill="#6F94D4" />
          <Path d="M10 17.5 Q22 14.5 34 17.5 L40 20.5 Q28 22 10 20 Z" fill="#5277B8" />
          <Circle cx="22" cy="9.5" r="2" fill="#5277B8" />
        </G>
      );
    default:
      return null;
  }
}

const GlossyMascot = React.memo(function GlossyMascot({
  spec,
  size,
  uid,
}: {
  spec: MascotSpec;
  size: number;
  uid: string;
}) {
  const fillId = `mfill-${uid}`;
  const specId = `mspec-${uid}`;
  const rimId = `mrim-${uid}`;
  const boxSize = Math.round(size * spec.scale);

  return (
    <View
      style={{
        width: boxSize,
        height: boxSize,
        opacity: spec.opacity ?? 1,
        transform: [{ rotate: `${spec.rotate}deg` }],
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Svg width={boxSize} height={boxSize} viewBox="-6 -10 112 112">
        <Defs>
          <SvgLinearGradient id={fillId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={spec.c2} />
            <Stop offset="52%" stopColor={spec.c1} />
            <Stop offset="100%" stopColor={spec.edge} />
          </SvgLinearGradient>
          <SvgLinearGradient id={rimId} x1="15%" y1="0%" x2="85%" y2="100%">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
            <Stop offset="45%" stopColor={spec.c1} stopOpacity="0.95" />
            <Stop offset="100%" stopColor={spec.edge} stopOpacity="0.95" />
          </SvgLinearGradient>
          <RadialGradient id={specId} cx="34%" cy="28%" rx="40%" ry="34%">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
            <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </RadialGradient>
        </Defs>

        {spec.hollow ? (
          <G>
            {/* Outer soft glossy glass ring */}
            <Path
              d={HEART_PATH}
              fill="rgba(255,255,255,0.68)"
              stroke={spec.edge}
              strokeWidth={11}
              strokeLinejoin="round"
            />
            <Path
              d={HEART_PATH}
              fill="none"
              stroke={`url(#${rimId})`}
              strokeWidth={7.5}
              strokeLinejoin="round"
            />
            {/* Inner specular highlight arc */}
            <Path
              d="M27 36 C25 27 33 22 39 24.5"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={2.6}
              strokeLinecap="round"
              opacity={0.85}
            />
          </G>
        ) : (
          <G>
            {/* Filled clay/pearl 3D mascot */}
            <Path
              d={HEART_PATH}
              fill={`url(#${fillId})`}
              stroke={spec.edge}
              strokeWidth={2.6}
              strokeLinejoin="round"
            />
            {/* Specular sheen */}
            <Path d={HEART_PATH} fill={`url(#${specId})`} />
            {/* Crisp pill highlight on upper left lobe */}
            <Path
              d="M26 36 C24 27 32 22 38 24.5"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={3.2}
              strokeLinecap="round"
              opacity={0.85}
            />
          </G>
        )}

        <MiniHat hat={spec.hat} />
      </Svg>
    </View>
  );
});

const WelcomeIconGrid = React.memo(function WelcomeIconGrid({
  width,
  height,
  isCompact,
  isLandscape,
  isTablet,
  isDark,
}: {
  width: number;
  height: number;
  isCompact: boolean;
  isLandscape: boolean;
  isTablet: boolean;
  isDark: boolean;
}) {
  const rows = useMemo(() => {
    if (isLandscape || height < 620) return GRID_ROWS.slice(1, 5);
    return GRID_ROWS;
  }, [isLandscape, height]);

  const iconSize = useMemo(() => {
    const base = Math.round(
      Math.max(40, Math.min(isTablet ? 74 : 62, width * (isTablet ? 0.09 : 0.162))),
    );
    if (isLandscape) return Math.round(Math.min(base, height * 0.16));
    if (isCompact) return Math.round(base * 0.92);
    return base;
  }, [width, height, isCompact, isLandscape, isTablet]);

  const rowGap = isLandscape ? 8 : isCompact ? 12 : Math.max(14, Math.round(height * 0.022));
  const colGap = isTablet ? 28 : isCompact ? 12 : Math.max(14, Math.round(width * 0.036));

  return (
    <View style={styles.gridWrap} pointerEvents="none">
      <View
        style={[
          styles.gridInner,
          {
            gap: rowGap,
            paddingTop: isLandscape ? 2 : 0,
            marginTop: isLandscape ? -Math.round(iconSize * 0.1) : -Math.round(iconSize * 0.32),
          },
        ]}
      >
        {rows.map((row, rowIdx) => {
          const staggerOffset =
            rowIdx % 2 === 1
              ? -Math.round(iconSize * 0.28)
              : Math.round(iconSize * 0.18);
          return (
            <View
              key={`wrow-${rowIdx}`}
              style={[
                styles.gridRow,
                {
                  gap: colGap,
                  transform: [{ translateX: staggerOffset }],
                },
              ]}
            >
              {row.map((spec, colIdx) => (
                <GlossyMascot
                  key={`wm-${rowIdx}-${colIdx}`}
                  uid={`${rowIdx}-${colIdx}`}
                  spec={spec}
                  size={iconSize}
                />
              ))}
            </View>
          );
        })}
      </View>

      {/* Smooth bottom mist fading lower rows into the CTA canvas */}
      <LinearGradient
        colors={
          isDark
            ? [
                "rgba(15,15,15,0)",
                "rgba(15,15,15,0.48)",
                "rgba(15,15,15,0.92)",
                "#0F0F0F",
              ]
            : [
                "rgba(255,255,255,0)",
                "rgba(255,255,255,0.48)",
                "rgba(255,255,255,0.90)",
                "#FFFFFF",
              ]
        }
        locations={[0, 0.36, 0.72, 1]}
        style={styles.bottomMist}
      />
    </View>
  );
});

export default function WelcomeScreen() {
  const router = useRouter();
  const { isDark } = useAccessibility();
  const params = useLocalSearchParams<{ redirect?: string }>();
  const { loginWithToken } = useAuth();
  const { signIn, ready, requiresDevBuild } = useGoogleAuth();
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });
  const [googleLoading, setGoogleLoading] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [error, setError] = useState("");
  const [deviceConflict, setDeviceConflict] = useState(false);
  const [pendingIdToken, setPendingIdToken] = useState<string | null>(null);
  const busy = googleLoading || transferring;

  const { width, height, insets, bottomInset, isLandscape, isCompact, isTablet } =
    useResponsive();

  useEffect(() => {
    warmUpServer();
  }, []);

  const finishLogin = async (token: string, user: any) => {
    const accountEmail = String(user.email || "")
      .trim()
      .toLowerCase();
    const hydratedUser = await loginWithToken(token, {
      id: user.id,
      email: accountEmail,
      name: user.name,
      profileComplete: user.profileComplete,
    });

    claimPendingReferralInBackground(token);

    // Prefer deep-link / share redirect → pending profile → normal post-login
    const redirectRaw = Array.isArray(params.redirect)
      ? params.redirect[0]
      : params.redirect;
    const redirectMatch = String(redirectRaw || "").match(
      /(?:^|\/)u\/([A-Za-z]{4}\d{4})\b/i,
    );
    const fromRedirect = normalizePublicId(redirectMatch?.[1] || null);
    const pendingId = fromRedirect || (await consumePendingProfileId());
    if (pendingId) {
      router.replace(`/u/${pendingId}` as any);
      return;
    }

    const nextRoute = await routeAfterSignIn(hydratedUser);
    router.replace(nextRoute as any);
  };

  const handleGoogleSignIn = async (forceTransfer = false) => {
    if (!isGoogleAuthConfigured()) {
      setError(getGoogleAuthConfigHint());
      return;
    }

    setError("");
    if (!forceTransfer) setDeviceConflict(false);
    setGoogleLoading(true);
    warmUpServer();

    try {
      let idToken = pendingIdToken;
      if (!idToken || !forceTransfer) {
        idToken = await signIn();
        setPendingIdToken(idToken);
      }

      const result = await apiGoogleLogin(idToken, { forceTransfer });
      setPendingIdToken(null);
      setDeviceConflict(false);
      await finishLogin(result.token, result.user);
    } catch (err: any) {
      const mapped = mapGoogleSignInError(err);
      if (err instanceof ApiError && err.code === "DEVICE_IN_USE") {
        setDeviceConflict(true);
        setError(err.message);
      } else if (
        err?.message === "Sign-in cancelled" ||
        mapped === "Sign-in cancelled"
      ) {
        setError("");
      } else {
        setDeviceConflict(false);
        setPendingIdToken(null);
        setError(mapped);
      }
    } finally {
      setGoogleLoading(false);
      setTransferring(false);
    }
  };

  const handleTransferDevice = async () => {
    setTransferring(true);
    await handleGoogleSignIn(true);
  };

  const horizontalPad = Math.max(
    insets.left,
    insets.right,
    isTablet ? 40 : isCompact ? 20 : 28,
  );
  const footerBottom =
    Math.max(bottomInset, insets.bottom, 16) +
    (Platform.OS === "android" ? 12 : 6);

  const titleSize = isLandscape ? 32 : isCompact ? 34 : isTablet ? 44 : 40;
  const logoHeight = Math.round(titleSize * 0.92);
  const logoWidth = Math.round(logoHeight * LOGO_ASPECT_RATIO);
  const logoGap = isCompact || isLandscape ? 7 : 9;
  const logoNudgeY = -Math.round(titleSize * 0.03);
  const subSize = isCompact ? 15 : isTablet ? 18 : 16.5;
  const btnHeight = isCompact || isLandscape ? 52 : 56;
  const semiboldFont = fontsLoaded
    ? { fontFamily: "Inter_600SemiBold" }
    : { fontWeight: "600" as const };
  const regularFont = fontsLoaded
    ? { fontFamily: "Inter_400Regular" }
    : { fontWeight: "400" as const };

  return (
    <>
      <View
        style={[
          styles.container,
          isDark && { backgroundColor: "#0F0F0F" },
        ]}
      >
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      <WelcomeIconGrid
        width={width}
        height={height}
        isCompact={isCompact}
        isLandscape={isLandscape}
        isTablet={isTablet}
        isDark={isDark}
      />

      <View
        style={[
          styles.footer,
          isDark && { backgroundColor: "#0F0F0F" },
          {
            paddingLeft: horizontalPad,
            paddingRight: horizontalPad,
            paddingBottom: footerBottom,
            paddingTop: isLandscape ? 6 : 12,
          },
        ]}
      >
        <View style={styles.footerInner}>
          <View
            style={[styles.headlineRow, { gap: logoGap }]}
            accessible
            accessibilityRole="header"
            accessibilityLabel="Hi, I’m Luvstor"
          >
            <Text
              style={[
                styles.headline,
                semiboldFont,
                isDark && { color: "#FFFFFF" },
                {
                  fontSize: titleSize,
                  lineHeight: Math.round(titleSize * 1.14),
                },
              ]}
            >
              Hi, I’m
            </Text>
            <Image
              source={LUVSTOR_LOGO}
              contentFit="contain"
              style={{
                width: logoWidth,
                height: logoHeight,
                tintColor: isDark ? "#FFFFFF" : "#000000",
                transform: [{ translateY: logoNudgeY }],
              }}
            />
          </View>

          <Text
            style={[
              styles.subhead,
              regularFont,
              isDark && { color: "#9AA0A6" },
              {
                fontSize: subSize,
                lineHeight: Math.round(subSize * 1.38),
                marginBottom: isLandscape ? 18 : isCompact ? 24 : 30,
              },
            ]}
          >
            Meet nearby & spark real connections
          </Text>

          {error && !deviceConflict ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : null}

          <Pressable
            onPress={() => router.push("/login")}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Get started"
            android_ripple={{ color: "rgba(11,11,15,0.10)", borderless: false }}
            style={({ pressed }) => [
              styles.primaryBtn,
              { minHeight: btnHeight },
              busy && styles.btnDisabled,
              pressed && Platform.OS === "ios" && styles.primaryBtnPressed,
            ]}
          >
            <Text style={[styles.primaryBtnText, semiboldFont]}>Get started</Text>
          </Pressable>

          <TouchableOpacity
            style={[
              styles.secondaryBtn,
              { marginTop: isLandscape ? 8 : isCompact ? 10 : 14 },
              (busy || (!ready && !requiresDevBuild) || deviceConflict) &&
                styles.btnDisabled,
            ]}
            activeOpacity={0.65}
            disabled={busy || (!ready && !requiresDevBuild) || deviceConflict}
            onPress={() => handleGoogleSignIn(false)}
            accessibilityRole="button"
            accessibilityLabel="Sign in"
          >
            {googleLoading && !transferring ? (
              <ActivityIndicator
                color={isDark ? "#FFFFFF" : "#000000"}
                size="small"
              />
            ) : (
              <Text
                style={[
                  styles.secondaryBtnText,
                  semiboldFont,
                  isDark && { color: "#FFFFFF" },
                ]}
              >
                Sign in
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </View>

    <DeviceTransferModal
      visible={deviceConflict}
      alertText={error || "Already logged in on another device"}
      message="This Google account is active on another device. Transfer it to this phone?"
      buttonText="Transfer to This Device"
      loading={transferring}
      disabled={googleLoading && !transferring}
      onTransfer={handleTransferDevice}
      onDismiss={() => {
        setDeviceConflict(false);
        setError("");
        setPendingIdToken(null);
      }}
    />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  gridWrap: {
    flex: 1,
    width: "100%",
    overflow: "hidden",
    justifyContent: "flex-start",
    alignItems: "center",
  },
  gridInner: {
    alignItems: "center",
    justifyContent: "flex-start",
    width: "130%",
  },
  gridRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  bottomMist: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: "44%",
  },
  footer: {
    width: "100%",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "flex-end",
  },
  footerInner: {
    width: "100%",
    maxWidth: 440,
    alignItems: "center",
  },
  headlineRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "100%",
  },
  headline: {
    color: "#000000",
    letterSpacing: -1.4,
    textAlign: "center",
    ...Platform.select({
      android: { includeFontPadding: false },
      default: {},
    }),
  },
  subhead: {
    color: "#666666",
    letterSpacing: -0.25,
    textAlign: "center",
    marginTop: 12,
    paddingHorizontal: 10,
  },
  errorText: {
    color: "#E53935",
    fontSize: 13,
    textAlign: "center",
    marginBottom: 12,
    paddingHorizontal: 8,
  },
  btnDisabled: {
    opacity: 0.55,
  },
  primaryBtn: {
    width: "100%",
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "#9EC5F8",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    paddingHorizontal: 24,
  },
  primaryBtnPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.985 }],
  },
  primaryBtnText: {
    color: "#16162A",
    fontSize: 17,
    letterSpacing: -0.2,
    ...Platform.select({
      android: { includeFontPadding: false },
      default: {},
    }),
  },
  secondaryBtn: {
    minHeight: 44,
    minWidth: 120,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  secondaryBtnText: {
    color: "#000000",
    fontSize: 16,
    letterSpacing: -0.2,
  },
});
