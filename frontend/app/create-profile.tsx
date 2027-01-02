import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  useFonts,
} from "@expo-google-fonts/inter";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import Svg, {
  Circle,
  Defs,
  G,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import FooterTransparentFade from "../components/FooterTransparentFade";
import { useAccessibility } from "../contexts/AccessibilityContext";
import { useAuth } from "../contexts/AuthContext";
import { useResponsive } from "../hooks/useResponsive";
import { apiRequest } from "../utils/api";
import {
  getAuthToken,
  getCurrentAuthUser,
  getLocalProfile,
  hasFinishedProfileSetup,
  isServerProfileComplete,
  markAuthUserProfileComplete,
  normalizeEmail,
  saveLocalProfile,
  syncProfileToServer,
  userToLocalProfile,
} from "../utils/auth";
import { checkBio, maskPhones } from "../utils/bioFilter";
import {
  followGenderChange,
  oppositeShowMe,
  SHOW_ME_OPTIONS,
  type ShowMeValue,
} from "../utils/showMe";
import { statusBarStyle, themedPalette, themedStyles, themeState } from "../utils/theme";
import { withTimeout } from "../utils/withTimeout";

const C = themedPalette({
  bg: "#F0F2F5",
  white: "#FFFFFF",
  text: "#1A1A2E",
  secondary: "#6B6B6B",
  border: "#E9E9EB",
  primary: "#7C3AED",
  primaryLight: "#EDE9FE",
  primaryDark: "#6D28D9",
  placeholder: "#9CA3AF",
});

type IoniconName = keyof typeof Ionicons.glyphMap;
type MciName = keyof typeof MaterialCommunityIcons.glyphMap;

const INTERESTS: { label: string; icon: IoniconName }[] = [
  { label: "Travel", icon: "airplane-outline" },
  { label: "Music", icon: "musical-notes-outline" },
  { label: "Fitness", icon: "barbell-outline" },
  { label: "Cooking", icon: "restaurant-outline" },
  { label: "Art", icon: "color-palette-outline" },
  { label: "Gaming", icon: "game-controller-outline" },
  { label: "Movies", icon: "film-outline" },
  { label: "Photography", icon: "camera-outline" },
  { label: "Reading", icon: "book-outline" },
  { label: "Dancing", icon: "sparkles-outline" },
  { label: "Nature", icon: "leaf-outline" },
  { label: "Coffee", icon: "cafe-outline" },
  { label: "Yoga", icon: "body-outline" },
  { label: "Sports", icon: "football-outline" },
  { label: "Pets", icon: "paw-outline" },
  { label: "Food", icon: "fast-food-outline" },
  { label: "Cycling", icon: "bicycle-outline" },
  { label: "Hiking", icon: "trail-sign-outline" },
  { label: "Cricket", icon: "baseball-outline" },
  { label: "Singing", icon: "mic-outline" },
  { label: "Fashion", icon: "shirt-outline" },
  { label: "Tech", icon: "laptop-outline" },
  { label: "Startups", icon: "rocket-outline" },
  { label: "Podcasts", icon: "headset-outline" },
  { label: "Writing", icon: "create-outline" },
  { label: "Road Trips", icon: "car-sport-outline" },
  { label: "Beaches", icon: "sunny-outline" },
  { label: "Nightlife", icon: "wine-outline" },
];

const RELATIONSHIP_GOALS: { label: string; icon: IoniconName }[] = [
  { label: "Long-term relationship", icon: "heart-outline" },
  { label: "Casual dating", icon: "wine-outline" },
  { label: "Friendship", icon: "people-outline" },
  { label: "Just vibes", icon: "happy-outline" },
  { label: "See where it goes", icon: "compass-outline" },
  { label: "Meaningful connection", icon: "heart-circle-outline" },
  { label: "Chat & chill", icon: "chatbubble-ellipses-outline" },
  { label: "Friends first", icon: "hand-left-outline" },
  { label: "Exploring", icon: "walk-outline" },
  { label: "Open to possibilities", icon: "star-outline" },
  // 6 additional options
  { label: "Life partner", icon: "diamond-outline" },
  { label: "Coffee & conversations", icon: "cafe-outline" },
  { label: "Weekend hangout", icon: "sparkles-outline" },
  { label: "Travel buddy", icon: "airplane-outline" },
  { label: "Late-night talks", icon: "moon-outline" },
  { label: "Activity partner", icon: "flash-outline" },
];

const GENDER_OPTIONS: {
  label: string;
  subtitle: string;
  icon: MciName;
  tint: string;
  badgeBg: string;
}[] = [
  {
    label: "Man",
    subtitle: "Identify as a man",
    icon: "gender-male",
    tint: "#2563EB",
    badgeBg: "#EFF6FF",
  },
  {
    label: "Woman",
    subtitle: "Identify as a woman",
    icon: "gender-female",
    tint: "#DB2777",
    badgeBg: "#FDF2F8",
  },
  {
    label: "Other",
    subtitle: "Non-binary or prefer to self-describe",
    icon: "gender-non-binary",
    tint: "#7C3AED",
    badgeBg: "#F5F3FF",
  },
];

const FINISHING_STEPS = [
  "Uploading your photo",
  "Saving your details",
  "Finding people nearby",
] as const;

const RELIGION_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Hindu", icon: "sparkles-outline" },
  { label: "Muslim", icon: "moon-outline" },
  { label: "Christian", icon: "heart-outline" },
  { label: "Sikh", icon: "ribbon-outline" },
  { label: "Buddhist", icon: "leaf-outline" },
  { label: "Jain", icon: "prism-outline" },
  { label: "Jewish", icon: "star-outline" },
  { label: "Spiritual", icon: "planet-outline" },
  { label: "Agnostic", icon: "compass-outline" },
  { label: "Atheist", icon: "bulb-outline" },
  { label: "Other", icon: "ellipsis-horizontal-circle-outline" },
  { label: "Prefer not to say", icon: "eye-off-outline" },
];

const MARITAL_STATUS_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Single", icon: "person-outline" },
  { label: "Divorced", icon: "heart-dislike-outline" },
  { label: "Separated", icon: "walk-outline" },
  { label: "Widowed", icon: "flower-outline" },
  { label: "In an open relationship", icon: "people-outline" },
  { label: "It’s complicated", icon: "compass-outline" },
  { label: "Prefer not to say", icon: "eye-off-outline" },
];

const LANGUAGE_OPTIONS: string[] = [
  "English",
  "Hindi",
  "Bengali",
  "Tamil",
  "Telugu",
  "Marathi",
  "Gujarati",
  "Kannada",
  "Malayalam",
  "Punjabi",
  "Urdu",
  "Odia",
  "Assamese",
  "Spanish",
  "French",
  "German",
  "Japanese",
  "Korean",
  "Arabic",
  "Other",
];

const EDUCATION_OPTIONS: { label: string; icon: IoniconName }[] = [
  { label: "High school", icon: "book-outline" },
  { label: "Diploma", icon: "ribbon-outline" },
  { label: "Undergraduate", icon: "school-outline" },
  { label: "Bachelor’s degree", icon: "school-outline" },
  { label: "Master’s degree", icon: "school-outline" },
  { label: "MBA", icon: "business-outline" },
  { label: "PhD / Doctorate", icon: "bulb-outline" },
  { label: "Medical / MD", icon: "medkit-outline" },
  { label: "Law / LLB", icon: "scale-outline" },
  { label: "Trade / Vocational", icon: "construct-outline" },
  { label: "Currently studying", icon: "pencil-outline" },
  { label: "Other", icon: "ellipsis-horizontal-circle-outline" },
];

const PROFESSION_SUGGESTIONS: { label: string; icon: IoniconName }[] = [
  { label: "Student", icon: "school-outline" },
  { label: "Software Engineer", icon: "code-slash-outline" },
  { label: "Designer", icon: "brush-outline" },
  { label: "Doctor", icon: "medkit-outline" },
  { label: "Entrepreneur", icon: "rocket-outline" },
  { label: "Marketing", icon: "megaphone-outline" },
  { label: "Finance", icon: "trending-up-outline" },
  { label: "Teacher", icon: "book-outline" },
  { label: "Content Creator", icon: "videocam-outline" },
  { label: "Artist", icon: "color-palette-outline" },
  { label: "Lawyer", icon: "scale-outline" },
  { label: "Business", icon: "business-outline" },
  { label: "Freelancer", icon: "laptop-outline" },
];

const STEP_IDS = [
  "photo",
  "name",
  "gender",
  "age",
  "height",
  "religion",
  "maritalStatus",
  "languages",
  "education",
  "profession",
  "goal",
  "showMe",
  "about",
  "interests",
] as const;

type StepId = (typeof STEP_IDS)[number];

const SKIPPABLE_STEPS: ReadonlySet<StepId> = new Set([
  "height",
  "religion",
  "maritalStatus",
  "languages",
  "education",
  "profession",
]);

const LAST_STEP_INDEX = STEP_IDS.length - 1;

const DEFAULT_ORB_COLORS: [string, string, string, string] = [
  "#F08A3C",
  "#F6C453",
  "#7AA095",
  "#DF6B57",
];

const PHOTO_SOURCES = [
  { id: "gallery" as const, label: "Gallery" },
  { id: "camera" as const, label: "Camera" },
  { id: "recrop" as const, label: "Re-crop" },
];

const MINI_HEART_PATH =
  "M50 86 C47 86 18 66 15 44 C12.5 26 26 16 38 19 C44.5 20.5 48.2 26 50 30.5 C51.8 26 55.5 20.5 62 19 C74 16 87.5 26 85 44 C82 66 53 86 50 86 Z";

type MiniMascotItem = {
  xPct: number;
  y: number;
  size: number;
  rotate: number;
  edge: string;
  fill: string;
  crown?: boolean;
  hat?: "cap" | "beret";
  opacity?: number;
};

const TOP_MASCOTS: MiniMascotItem[] = [
  { xPct: -2, y: 26, size: 42, rotate: -14, edge: "#2D2D32", fill: "#F3F4F6", crown: true, opacity: 0.92 },
  { xPct: 12, y: 46, size: 32, rotate: 12, edge: "#58726B", fill: "#E5EFEA", opacity: 0.72 },
  { xPct: 29, y: 12, size: 40, rotate: -8, edge: "#B8AED4", fill: "#F6F3FB", opacity: 0.88 },
  { xPct: 45, y: 42, size: 30, rotate: 14, edge: "#DB935C", fill: "#FFF4EA", opacity: 0.82 },
  { xPct: 58, y: 14, size: 36, rotate: -10, edge: "#BFA293", fill: "#FBF3EE", opacity: 0.82 },
  { xPct: 68, y: 46, size: 36, rotate: 8, edge: "#D5B17E", fill: "#FFF8EC", opacity: 0.84 },
  { xPct: 80, y: 26, size: 36, rotate: -12, edge: "#4F8A6B", fill: "#E8F5EE", hat: "beret", opacity: 0.78 },
  { xPct: 93, y: 36, size: 38, rotate: 14, edge: "#31425C", fill: "#EBF0F7", hat: "cap", opacity: 0.88 },
];

const OnboardingTopMascots = React.memo(function OnboardingTopMascots({
  width,
  topInset,
  compact,
}: {
  width: number;
  topInset: number;
  compact?: boolean;
}) {
  const height = topInset + (compact ? 82 : 96);
  return (
    <View
      pointerEvents="none"
      style={[s.topMascotsWrap, { height, width }]}
    >
      {TOP_MASCOTS.map((m, idx) => {
        const left = Math.round((m.xPct / 100) * width);
        const scaledSize = compact ? Math.round(m.size * 0.88) : m.size;
        return (
          <View
            key={idx}
            style={{
              position: "absolute",
              left,
              top: Math.max(0, topInset - 14) + (compact ? m.y * 0.85 : m.y),
              opacity: m.opacity ?? 0.85,
              transform: [{ rotate: `${m.rotate}deg` }],
            }}
          >
            <Svg width={scaledSize} height={scaledSize} viewBox="-6 -14 112 114">
              <Path
                d={MINI_HEART_PATH}
                fill={m.fill}
                stroke={m.edge}
                strokeWidth={9}
                strokeLinejoin="round"
              />
              <Path
                d="M27 36 C25 27 33 22 39 24.5"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={3.5}
                strokeLinecap="round"
                opacity={0.9}
              />
              {m.crown ? (
                <G transform="translate(26, -6) rotate(-8, 22, 14)">
                  <Path
                    d="M8 20 L11 8 L17 14 L22 5 L27 14 L33 8 L36 20 Z"
                    fill="#F6C952"
                    stroke="#D9A62E"
                    strokeWidth={1.6}
                  />
                </G>
              ) : null}
              {m.hat === "beret" ? (
                <Path
                  d="M28 16 C30 5 54 3 62 14 C56 18 34 19 28 16 Z"
                  fill="#4B665A"
                />
              ) : null}
              {m.hat === "cap" ? (
                <G transform="translate(25, -4)">
                  <Path d="M10 18 C10 8 34 8 34 18 Z" fill="#3C547A" />
                  <Path
                    d="M10 17 Q22 14 34 17 L40 20 Q28 22 10 20 Z"
                    fill="#263954"
                  />
                </G>
              ) : null}
            </Svg>
          </View>
        );
      })}
      <LinearGradient
        colors={
          themeState.dark
            ? ["rgba(15,15,15,0)", "rgba(15,15,15,0.72)", "#0F0F0F"]
            : ["rgba(255,255,255,0)", "rgba(255,255,255,0.68)", "#FFFFFF"]
        }
        locations={[0.42, 0.78, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});

const HeroBokehOrb = React.memo(function HeroBokehOrb({
  size,
  colors,
}: {
  size: number;
  colors: [string, string, string, string];
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 200 200">
      <Defs>
        <RadialGradient id="orbBase" cx="50%" cy="50%" r="55%">
          <Stop offset="0%" stopColor={colors[0]} />
          <Stop offset="65%" stopColor={colors[3]} />
          <Stop offset="100%" stopColor={colors[2]} />
        </RadialGradient>
        <RadialGradient id="orbWarm" cx="24%" cy="76%" r="52%">
          <Stop offset="0%" stopColor={colors[0]} stopOpacity="0.95" />
          <Stop offset="100%" stopColor={colors[0]} stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="orbGold" cx="78%" cy="30%" r="48%">
          <Stop offset="0%" stopColor={colors[1]} stopOpacity="0.92" />
          <Stop offset="100%" stopColor={colors[1]} stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="orbCool" cx="44%" cy="14%" r="46%">
          <Stop offset="0%" stopColor={colors[2]} stopOpacity="0.72" />
          <Stop offset="100%" stopColor={colors[2]} stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="orbAccent" cx="74%" cy="78%" r="42%">
          <Stop offset="0%" stopColor={colors[2]} stopOpacity="0.78" />
          <Stop offset="100%" stopColor={colors[2]} stopOpacity="0" />
        </RadialGradient>
      </Defs>

      <Circle cx="100" cy="100" r="100" fill="url(#orbBase)" />
      <Circle cx="100" cy="100" r="100" fill="url(#orbWarm)" />
      <Circle cx="100" cy="100" r="100" fill="url(#orbGold)" />
      <Circle cx="100" cy="100" r="100" fill="url(#orbCool)" />
      <Circle cx="100" cy="100" r="100" fill="url(#orbAccent)" />

      {/* Thick white outline emblem echoing the reference centerpiece */}
      <Path
        d="M100 144 C95 144 58 119 54 90 C50.5 67 68 54 83 58 C91.5 60.2 97 67 100 72.5 C103 67 108.5 60.2 117 58 C132 54 149.5 67 146 90 C142 119 105 144 100 144 Z"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="8"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <Circle
        cx="100"
        cy="95"
        r="11"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="6.5"
        opacity="0.92"
      />
    </Svg>
  );
});

const GlossySourceIcon = React.memo(function GlossySourceIcon({
  kind,
  size = 54,
}: {
  kind: "gallery" | "camera" | "recrop";
  size?: number;
}) {
  if (kind === "gallery") {
    return (
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Rect
          x="10"
          y="13"
          width="44"
          height="38"
          rx="11"
          fill="#FFF7ED"
          stroke="#E57A25"
          strokeWidth="3.5"
        />
        <Circle cx="23" cy="26" r="4.2" fill="#F59E0B" />
        <Path
          d="M15 44 L27 31 L36 40 L43 33 L50 44 Z"
          fill="#F08A3C"
          stroke="#E57A25"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  if (kind === "camera") {
    return (
      <Svg width={size} height={size} viewBox="0 0 64 64">
        <Defs>
          <RadialGradient id="camGloss" cx="35%" cy="28%" r="72%">
            <Stop offset="0%" stopColor="#FFE0F2" />
            <Stop offset="52%" stopColor="#F472B6" />
            <Stop offset="100%" stopColor="#C0267D" />
          </RadialGradient>
        </Defs>
        <Path
          d="M23 14 H41 L44.5 20 H50 A8 8 0 0 1 58 28 V44 A8 8 0 0 1 50 52 H14 A8 8 0 0 1 6 44 V28 A8 8 0 0 1 14 20 H19.5 Z"
          fill="url(#camGloss)"
          stroke="#BE185D"
          strokeWidth="1.5"
        />
        <Circle cx="32" cy="36" r="10.5" fill="#FFFFFF" opacity="0.92" />
        <Circle cx="32" cy="36" r="6.5" fill="#DB2777" />
        <Circle cx="29.5" cy="33.5" r="2.2" fill="#FFFFFF" opacity="0.9" />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <RadialGradient id="cropGloss" cx="35%" cy="26%" r="72%">
          <Stop offset="0%" stopColor="#FCA5A5" />
          <Stop offset="50%" stopColor="#BE123C" />
          <Stop offset="100%" stopColor="#881337" />
        </RadialGradient>
      </Defs>
      <Rect
        x="11"
        y="11"
        width="42"
        height="42"
        rx="12"
        fill="url(#cropGloss)"
      />
      <Path
        d="M21 17 V39 H47 M17 21 H43 V47"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx="22" cy="19" r="2.8" fill="#FFE4E6" opacity="0.7" />
    </Svg>
  );
});

/** Reference double-rim soft-filled input (matches uploaded Image 2) */
function ReferenceInputBox({
  focused,
  filled,
  error,
  multiline,
  children,
}: {
  focused: boolean;
  filled: boolean;
  error?: boolean;
  multiline?: boolean;
  children: React.ReactNode;
}) {
  const { isDark } = useAccessibility();
  const outerBorderColor = error
    ? "#E53935"
    : focused || filled
      ? isDark
        ? "#D1D5DB"
        : "#4A4A4F"
      : isDark
        ? "#6B7280"
        : "#B8BCC4";
  return (
    <View
      style={[
        s.qInputOuter,
        {
          borderColor: outerBorderColor,
          backgroundColor: isDark ? "#0F0F0F" : "#FFFFFF",
        },
      ]}
    >
      <View
        style={[
          s.qInputInner,
          multiline && s.qInputInnerMultiline,
          isDark && { backgroundColor: "#262629" },
        ]}
      >
        {children}
      </View>
    </View>
  );
}

/** Cool Caddy-style saving / loading & completion screen */
const SetupFinishingScreen = React.memo(function SetupFinishingScreen({
  isDone,
  photo,
  firstName,
  width,
  topInset,
  bottomPad,
  horizontalPad,
  isCompact,
  isTablet,
  labelFont,
  mediumFont,
  regularFont,
  onContinue,
}: {
  isDone: boolean;
  photo: string | null;
  firstName: string;
  width: number;
  topInset: number;
  bottomPad: number;
  horizontalPad: number;
  isCompact: boolean;
  isTablet: boolean;
  labelFont: object;
  mediumFont: object;
  regularFont: object;
  onContinue: () => void;
}) {
  const spin = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(1)).current;
  const badgeScale = useRef(new Animated.Value(0)).current;
  const cardLift = useRef(new Animated.Value(14)).current;
  const cardFade = useRef(new Animated.Value(0)).current;
  const loopSpinRef = useRef<Animated.CompositeAnimation | null>(null);
  const loopPulseRef = useRef<Animated.CompositeAnimation | null>(null);
  const [stageIdx, setStageIdx] = useState(0);

  useEffect(() => {
    const loopSpin = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 2400,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    const loopPulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.04,
          duration: 950,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 950,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loopSpinRef.current = loopSpin;
    loopPulseRef.current = loopPulse;
    loopSpin.start();
    loopPulse.start();
    Animated.parallel([
      Animated.timing(cardFade, {
        toValue: 1,
        duration: 380,
        useNativeDriver: true,
      }),
      Animated.spring(cardLift, {
        toValue: 0,
        friction: 8,
        tension: 65,
        useNativeDriver: true,
      }),
    ]).start();

    return () => {
      loopSpin.stop();
      loopPulse.stop();
      loopSpinRef.current = null;
      loopPulseRef.current = null;
    };
  }, [spin, pulse, cardFade, cardLift]);

  useEffect(() => {
    if (isDone) {
      loopSpinRef.current?.stop();
      loopPulseRef.current?.stop();
      setStageIdx(FINISHING_STEPS.length);
      Animated.parallel([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(spin, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.spring(badgeScale, {
          toValue: 1,
          friction: 6,
          tension: 95,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }
    const timer = setInterval(() => {
      setStageIdx((prev) =>
        prev < FINISHING_STEPS.length - 1 ? prev + 1 : prev,
      );
    }, 900);
    return () => clearInterval(timer);
  }, [isDone, badgeScale, pulse, spin]);

  const avatarSize = isTablet ? 148 : isCompact ? 116 : 132;
  const ringSize = avatarSize + 18;
  const { isDark } = useAccessibility();
  const spinDeg = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <View style={[s.rootWhite, isDark && { backgroundColor: "#0F0F0F" }]}>
      <StatusBar barStyle={statusBarStyle()} />
      <LinearGradient
        colors={
          isDark
            ? ["#171C24", "#121216", "#0F0F0F", "#0F0F0F"]
            : ["#FEFCE8", "#F0F9FF", "#FFFFFF", "#FFFFFF"]
        }
        locations={[0, 0.3, 0.65, 1]}
        style={StyleSheet.absoluteFill}
      />
      <OnboardingTopMascots width={width} topInset={topInset} compact={isCompact} />

      <View
        style={[
          s.finishWrap,
          {
            paddingHorizontal: horizontalPad,
            paddingTop: Math.max(topInset, 20) + (isCompact ? 34 : 46),
            paddingBottom: bottomPad,
          },
        ]}
      >
        <View style={s.finishCenter}>
          {/* Animated avatar centerpiece with rotating iridescent ring */}
          <Animated.View
            style={{
              width: ringSize,
              height: ringSize,
              alignItems: "center",
              justifyContent: "center",
              transform: [{ scale: pulse }],
            }}
          >
            <Animated.View
              style={{
                position: "absolute",
                width: ringSize,
                height: ringSize,
                borderRadius: ringSize / 2,
                overflow: "hidden",
                transform: [{ rotate: spinDeg }],
              }}
            >
              <LinearGradient
                colors={
                  isDone
                    ? ["#9EC5F8", "#8AB8F7", "#CFEAD8", "#9EC5F8"]
                    : ["#9EC5F8", "#DDD6FE", "#CFEAD8", "#F6C453"]
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>

            <View
              style={[
                s.finishAvatarFrame,
                isDark && { backgroundColor: "#1C1C1E" },
                {
                  width: avatarSize + 8,
                  height: avatarSize + 8,
                  borderRadius: (avatarSize + 8) / 2,
                },
              ]}
            >
              <View
                style={{
                  width: avatarSize,
                  height: avatarSize,
                  borderRadius: avatarSize / 2,
                  overflow: "hidden",
                }}
              >
                {photo ? (
                  <Image
                    source={{ uri: photo }}
                    style={{ width: avatarSize, height: avatarSize }}
                    contentFit="cover"
                  />
                ) : (
                  <HeroBokehOrb size={avatarSize} colors={DEFAULT_ORB_COLORS} />
                )}
              </View>
            </View>

            {/* Sky-blue pop-in completion checkmark badge */}
            <Animated.View
              style={[
                s.finishCheckBadge,
                {
                  transform: [{ scale: badgeScale }],
                },
              ]}
            >
              <Ionicons name="checkmark" size={20} color="#16162A" />
            </Animated.View>
          </Animated.View>

          <Text
            style={[
              s.finishTitle,
              labelFont,
              {
                fontSize: isCompact ? 26 : isTablet ? 34 : 30,
                color: isDark ? "#F1F1F1" : "#111111",
              },
            ]}
          >
            {isDone
              ? firstName
                ? `You’re all set, ${firstName}!`
                : "You’re all set!"
              : "Creating your profile…"}
          </Text>
          <Text
            style={[
              s.finishSubtitle,
              regularFont,
              {
                fontSize: isCompact ? 14.5 : 15.5,
                color: isDark ? "#9AA0A6" : "#6B7280",
              },
            ]}
          >
            {isDone
              ? "Your Luvstor profile is live and ready to spark real connections."
              : "Getting everything ready for your best matches nearby."}
          </Text>

          {/* Reference rounded card with sky-blue checkmark rows */}
          <Animated.View
            style={[
              s.finishCard,
              isDark && {
                backgroundColor: "#1C1C1E",
                borderColor: "rgba(255,255,255,0.10)",
              },
              isDone && [
                s.finishCardDone,
                isDark && { borderColor: "#FFFFFF" },
              ],
              {
                opacity: cardFade,
                transform: [{ translateY: cardLift }],
              },
            ]}
          >
            {FINISHING_STEPS.map((label, idx) => {
              const completed = isDone || idx < stageIdx;
              const active = !isDone && idx === stageIdx;
              return (
                <View
                  key={label}
                  style={[
                    s.finishRow,
                    idx < FINISHING_STEPS.length - 1 && [
                      s.finishRowBorder,
                      isDark && { borderBottomColor: "#303034" },
                    ],
                  ]}
                >
                  <View
                    style={[
                      s.finishRowIcon,
                      completed
                        ? s.finishRowIconDone
                        : active
                          ? [
                              s.finishRowIconActive,
                              isDark && { backgroundColor: "#2C2C2E" },
                            ]
                          : [
                              s.finishRowIconPending,
                              isDark && { backgroundColor: "#2C2C2E" },
                            ],
                    ]}
                  >
                    {completed ? (
                      <Ionicons name="checkmark" size={14} color="#16162A" />
                    ) : active ? (
                      <ActivityIndicator
                        size="small"
                        color={isDark ? "#F1F1F1" : "#111111"}
                      />
                    ) : (
                      <View
                        style={[
                          s.finishDot,
                          isDark && { backgroundColor: "#6B7280" },
                        ]}
                      />
                    )}
                  </View>
                  <Text
                    style={[
                      s.finishRowLabel,
                      completed ? labelFont : mediumFont,
                      {
                        color:
                          completed || active
                            ? isDark
                              ? "#F1F1F1"
                              : "#111111"
                            : isDark
                              ? "#717171"
                              : "#9CA3AF",
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </View>
              );
            })}
          </Animated.View>
        </View>

        {isDone ? (
          <TouchableOpacity
            onPress={onContinue}
            activeOpacity={0.88}
            accessibilityRole="button"
            accessibilityLabel="Start Exploring"
            style={[s.primaryBtn, { backgroundColor: "#9EC5F8" }]}
          >
            <Text style={[s.primaryBtnText, labelFont, { color: "#16162A" }]}>
              Start Exploring
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={s.finishLoadingFooter}>
            <ActivityIndicator
              size="small"
              color={isDark ? "#9AA0A6" : "#6B7280"}
            />
            <Text
              style={[
                s.finishLoadingHint,
                regularFont,
                { color: isDark ? "#9AA0A6" : "#6B7280" },
              ]}
            >
              Almost there…
            </Text>
          </View>
        )}
      </View>
    </View>
  );
});

export default function CreateProfileScreen() {
  const router = useRouter();
  const { isDark } = useAccessibility();
  const insets = useSafeAreaInsets();
  const { width, height, bottomInset, isCompact, isTablet, isLandscape } =
    useResponsive();
  const {
    user: authContextUser,
    refreshSession,
    markSessionProfileComplete,
  } = useAuth();
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });
  const btnFont = fontsLoaded
    ? { fontFamily: "Inter_600SemiBold" }
    : { fontWeight: "600" as const };
  const labelFont = fontsLoaded
    ? { fontFamily: "Inter_600SemiBold" }
    : { fontWeight: "600" as const };
  const mediumFont = fontsLoaded
    ? { fontFamily: "Inter_500Medium" }
    : { fontWeight: "500" as const };
  const regularFont = fontsLoaded
    ? { fontFamily: "Inter_400Regular" }
    : { fontWeight: "400" as const };

  const [step, setStep] = useState(0);
  const [checkingSession, setCheckingSession] = useState(true);
  const [focusedField, setFocusedField] = useState<string | null>(null);

  // Form States
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoSource, setPhotoSource] = useState<"gallery" | "camera" | "recrop">("gallery");
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [gender, setGender] = useState("");
  const [showMe, setShowMe] = useState<ShowMeValue>("All");
  const [heightInput, setHeightInput] = useState("");
  const [religion, setReligion] = useState("");
  const [maritalStatus, setMaritalStatus] = useState("");
  const [languages, setLanguages] = useState<string[]>([]);
  const [education, setEducation] = useState("");
  const [profession, setProfession] = useState("");
  const [tagline, setTagline] = useState("");
  const [bio, setBio] = useState("");
  const [interests, setInterests] = useState<string[]>([]);
  const [relationshipGoal, setRelationshipGoal] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [setupDone, setSetupDone] = useState<{ welcomeTokens: number } | null>(
    null,
  );
  const leavingRef = React.useRef(false);

  const stepId: StepId = STEP_IDS[step] ?? "photo";
  const firstName = name.trim().split(/\s+/)[0] || "";
  const horizontalPad = Math.max(
    insets.left,
    insets.right,
    isTablet ? 36 : isCompact ? 18 : 22,
  );
  const bottomPad =
    Math.max(bottomInset, insets.bottom, 14) +
    (Platform.OS === "android" ? 10 : 4);

  React.useEffect(() => {
    (async () => {
      try {
        const authUser = await getCurrentAuthUser();
        if (!authUser?.email) {
          router.replace("/login");
          return;
        }

        const accountEmail = normalizeEmail(authUser.email);
        // Existing profile → home. Setup is first-time only; edits live in Profile.
        if (authUser.profileComplete) {
          router.replace("/(tabs)");
          return;
        }
        const local = await getLocalProfile(accountEmail);

        const token = await getAuthToken();
        if (token) {
          const user = (await apiRequest("/api/users/me", token)) as Record<
            string,
            unknown
          >;
          const mapped = userToLocalProfile(user);
          if (isServerProfileComplete(user)) {
            await saveLocalProfile(accountEmail, mapped);
            await markAuthUserProfileComplete();
            await refreshSession();
            router.replace("/(tabs)");
            return;
          }
          // Prefill Google / partial account data into the form
          if (mapped.photo) setPhoto(String(mapped.photo));
          if (mapped.name) setName(String(mapped.name));
          if (mapped.age != null && mapped.age !== "")
            setAge(String(mapped.age));
          if (mapped.gender) setGender(String(mapped.gender));
          if (mapped.showMe) setShowMe(mapped.showMe as ShowMeValue);
          if (mapped.height) setHeightInput(String(mapped.height));
          if (mapped.religion) setReligion(String(mapped.religion));
          if (mapped.maritalStatus) setMaritalStatus(String(mapped.maritalStatus));
          if (Array.isArray(mapped.languages) && mapped.languages.length) {
            setLanguages(mapped.languages.map(String));
          }
          if (mapped.education) setEducation(String(mapped.education));
          if (mapped.profession) setProfession(String(mapped.profession));
          if (mapped.tagline) setTagline(String(mapped.tagline));
          if (mapped.bio) setBio(String(mapped.bio));
          if (Array.isArray(mapped.interests) && mapped.interests.length) {
            setInterests(mapped.interests.map(String));
          }
          if (mapped.relationshipGoal) {
            setRelationshipGoal(String(mapped.relationshipGoal));
          }
        } else if (local) {
          if (local.photo) setPhoto(String(local.photo));
          if (local.name) setName(String(local.name));
        }
      } catch {
        // Server unreachable — only skip setup if this account's cache shows it was done
        try {
          const authUser = await getCurrentAuthUser();
          const local = authUser?.email
            ? await getLocalProfile(normalizeEmail(authUser.email))
            : null;
          if (hasFinishedProfileSetup(local)) {
            router.replace("/(tabs)");
            return;
          }
        } catch {
          /* show create profile */
        }
      } finally {
        setCheckingSession(false);
      }
    })();
  }, []);

  const handleNext = () => {
    if (step < LAST_STEP_INDEX) {
      Keyboard.dismiss();
      setFocusedField(null);
      setStep(step + 1);
    }
  };

  const handleBack = () => {
    Keyboard.dismiss();
    setFocusedField(null);
    if (step > 0) {
      setStep(step - 1);
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/welcome");
    }
  };

  const handleSkipOptional = () => {
    switch (stepId) {
      case "height":
        setHeightInput("");
        handleNext();
        return;
      case "religion":
        setReligion("");
        handleNext();
        return;
      case "maritalStatus":
        setMaritalStatus("");
        handleNext();
        return;
      case "languages":
        setLanguages([]);
        handleNext();
        return;
      case "education":
        setEducation("");
        handleNext();
        return;
      case "profession":
        setProfession("");
        handleNext();
        return;
      default:
        return;
    }
  };

  const handleComplete = async () => {
    if (saving) return;
    Keyboard.dismiss();
    setSaveError(null);
    setSaving(true);
    try {
      await completeProfile();
    } finally {
      setSaving(false);
    }
  };

  const leaveSetupDone = React.useCallback(async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    try {
      router.replace("/(tabs)");
    } catch {
      leavingRef.current = false;
    }
  }, [router]);

  React.useEffect(() => {
    if (!setupDone) return;
    const t = setTimeout(() => void leaveSetupDone(), 2200);
    return () => clearTimeout(t);
  }, [setupDone, leaveSetupDone]);

  const completeProfile = async () => {
    const authUser = (await getCurrentAuthUser()) || authContextUser;
    const accountEmail = authUser?.email
      ? normalizeEmail(authUser.email)
      : null;
    if (!accountEmail || !authUser?.id) {
      const msg = "Your session expired. Please sign in again.";
      setSaveError(msg);
      setSaving(false);
      setTimeout(() => Alert.alert("Session expired", msg), 120);
      return;
    }
    const profileData = {
      photo,
      name,
      age,
      gender,
      showMe: showMe || "All",
      height: heightInput,
      religion: religion.trim(),
      maritalStatus: maritalStatus.trim(),
      languages,
      education: education.trim(),
      profession: profession.trim(),
      city: "San Francisco, CA",
      distance: "10",
      tagline,
      bio: maskPhones(bio.trim()),
      interests,
      relationshipGoal,
      userId: authUser.id,
    };
    try {
      const token = await getAuthToken();
      if (!token) {
        const msg = "Your session expired. Please sign in again.";
        setSaveError(msg);
        setSaving(false);
        setTimeout(() => Alert.alert("Session expired", msg), 120);
        return;
      }
      const syncRes: any = await syncProfileToServer(token, profileData);
      const profile = syncRes?.profile || syncRes || {};
      let publicId = String(syncRes?.publicId || profile?.publicId || "");
      if (!/^[A-Z]{4}[0-9]{4}$/.test(publicId)) {
        try {
          const me: any = await apiRequest("/api/users/me", token);
          publicId = String(me?.publicId || publicId || "");
        } catch {
          /* ignore */
        }
      }
      // Cache locally only after the server accepted it — a local "finished"
      // profile lets the app skip Create profile on its own.
      await saveLocalProfile(accountEmail, {
        ...profileData,
        photo: profile?.photo ? String(profile.photo) : profileData.photo,
        publicId: /^[A-Z]{4}[0-9]{4}$/.test(publicId) ? publicId : "",
      });
      const hasCoreIdentity =
        Boolean(name.trim()) &&
        Boolean(gender.trim()) &&
        Number.isFinite(Number(age)) &&
        Number(age) >= 18;
      if (
        syncRes?.profileCompleted === true ||
        syncRes?.profileComplete === true ||
        hasCoreIdentity
      ) {
        await markAuthUserProfileComplete();
        markSessionProfileComplete();
      }
    } catch (e: any) {
      console.warn("Failed to save profile:", e?.message || e);
      // 4xx = the server rejected a value; show why instead of blaming the network.
      const status = Number(e?.status) || 0;
      const msg =
        status >= 400 && status < 500 && e?.message
          ? String(e.message)
          : e?.message ||
            "Check your internet connection and tap Finish again.";
      setSaveError(msg);
      setSaving(false);
      setTimeout(() => {
        Alert.alert("Could not save profile", msg);
      }, 120);
      return;
    }
    void withTimeout(refreshSession(), 4000, undefined).catch(() => {});
    setSetupDone({ welcomeTokens: 0 });
  };

  if (checkingSession) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: isDark ? "#0F0F0F" : "#FFFFFF",
        }}
      >
        <ActivityIndicator size="large" color={C.primary} />
      </View>
    );
  }

  if (saving || setupDone) {
    return (
      <SetupFinishingScreen
        isDone={!!setupDone}
        photo={photo}
        firstName={firstName}
        width={width}
        topInset={insets.top}
        bottomPad={bottomPad}
        horizontalPad={horizontalPad}
        isCompact={isCompact}
        isTablet={isTablet}
        labelFont={labelFont}
        mediumFont={mediumFont}
        regularFont={regularFont}
        onContinue={() => void leaveSetupDone()}
      />
    );
  }

  const pickPhoto = async (source: "gallery" | "recrop" = "gallery") => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (!result.canceled && result.assets?.[0]?.uri) {
      setPhoto(result.assets[0].uri);
      setPhotoSource(source);
    }
  };

  const takeSelfie = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        "Camera permission needed",
        "Please allow camera access to take your profile photo.",
      );
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (!result.canceled && result.assets?.[0]?.uri) {
      setPhoto(result.assets[0].uri);
      setPhotoSource("camera");
    }
  };

  const toggleInterest = (interest: string) => {
    if (saveError) setSaveError(null);
    setInterests((prev) => {
      if (prev.includes(interest)) {
        return prev.filter((i) => i !== interest);
      }
      if (prev.length >= 20) return prev;
      return [...prev, interest];
    });
  };

  const toggleLanguage = (lang: string) => {
    setLanguages((prev) => {
      if (prev.includes(lang)) {
        return prev.filter((l) => l !== lang);
      }
      if (prev.length >= 12) return prev;
      return [...prev, lang];
    });
  };

  // Same limits the server enforces — catch them here, not after Finish.
  const ageNum = Number(age);
  const ageError =
    age.trim() !== "" && !(ageNum >= 18 && ageNum <= 100)
      ? "You must be 18 or older."
      : null;
  const bioCheck = checkBio(bio);
  const bioError = bioCheck.ok ? null : bioCheck.error;
  const heightNum = Number(heightInput);
  const heightError =
    heightInput.trim() !== "" && !(heightNum >= 100 && heightNum <= 250)
      ? "Enter a height between 100 and 250 cm."
      : null;

  const canNext = () => {
    switch (stepId) {
      case "photo":
        return !!photo;
      case "name":
        return name.trim().length > 0;
      case "gender":
        return !!gender;
      case "age":
        return age.trim() !== "" && !ageError;
      case "height":
        return heightInput.trim() !== "" && !heightError;
      case "religion":
        return religion.trim().length > 0;
      case "maritalStatus":
        return maritalStatus.trim().length > 0;
      case "languages":
        return languages.length > 0;
      case "education":
        return education.trim().length > 0;
      case "profession":
        return profession.trim().length > 0;
      case "goal":
        return !!relationshipGoal;
      case "showMe":
        return !!(showMe || oppositeShowMe(gender));
      case "about":
        return bio.trim() !== "" && !bioError;
      case "interests":
        return interests.length > 0;
      default:
        return true;
    }
  };

  const useInlineButton =
    stepId === "name" ||
    stepId === "gender" ||
    stepId === "age" ||
    stepId === "height" ||
    stepId === "maritalStatus" ||
    stepId === "showMe";

  const renderPrimaryButton = (label: string, inline = false) => {
    const enabled = canNext() && !saving;
    return (
      <TouchableOpacity
        onPress={step === LAST_STEP_INDEX ? handleComplete : handleNext}
        disabled={!enabled}
        activeOpacity={0.88}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[
          s.primaryBtn,
          inline && s.primaryBtnInline,
          {
            backgroundColor: enabled
              ? "#9EC5F8"
              : isDark
                ? "#2A2A2D"
                : "#EBECEF",
          },
        ]}
      >
        <Text
          style={[
            s.primaryBtnText,
            btnFont,
            {
              color: enabled
                ? "#16162A"
                : isDark
                  ? "#8E8E93"
                  : "#7C8088",
            },
          ]}
        >
          {label}
        </Text>
      </TouchableOpacity>
    );
  };

  const titleSize = isLandscape ? 24 : isCompact ? 26 : isTablet ? 34 : 30;
  const titleStyle = [
    s.questionTitle,
    labelFont,
    {
      fontSize: titleSize,
      lineHeight: Math.round(titleSize * 1.18),
      color: isDark ? "#F1F1F1" : "#111111",
    },
  ];

  // ── Step Content Renders ───────────────────────────────────
  const renderStepPhoto = () => {
    const maxHero = isLandscape ? Math.round(height * 0.4) : isTablet ? 240 : 208;
    const heroSize = Math.max(140, Math.min(maxHero, Math.round(width * 0.54)));
    const tileOuter = isCompact ? 88 : isTablet ? 112 : 104;
    const tileInner = tileOuter - 14;

    return (
      <View style={s.caddyContent}>
        {/* Hero circular preview */}
        <View style={s.heroWrap}>
          <TouchableOpacity
            onPress={() => void pickPhoto("gallery")}
            activeOpacity={0.9}
            accessibilityRole="button"
            accessibilityLabel={
              photo ? "Change profile photo" : "Choose profile photo"
            }
            style={[
              s.heroCircleClip,
              {
                width: heroSize,
                height: heroSize,
                borderRadius: heroSize / 2,
              },
            ]}
          >
            {photo ? (
              <Image
                source={{ uri: photo }}
                style={{ width: heroSize, height: heroSize }}
                contentFit="cover"
              />
            ) : (
              <HeroBokehOrb size={heroSize} colors={DEFAULT_ORB_COLORS} />
            )}
          </TouchableOpacity>
        </View>

        {/* Iridescent-bordered pill CTA ("Choose photo" / "Change photo") */}
        <View style={s.pillCenterWrap}>
          <TouchableOpacity
            onPress={() => void pickPhoto("gallery")}
            activeOpacity={0.84}
            accessibilityRole="button"
            accessibilityLabel={photo ? "Change photo" : "Choose photo"}
            style={s.iridescentShadow}
          >
            <LinearGradient
              colors={["#C5D6FA", "#DDD6FE", "#D5EEDB", "#F5CFA8"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={s.iridescentBorder}
            >
              <View
                style={[
                  s.iridescentInner,
                  isDark && { backgroundColor: "#1C1C1E" },
                ]}
              >
                <Text style={s.pillEmoji}>📷</Text>
                <Text
                  style={[
                    s.pillLabel,
                    labelFont,
                    { color: isDark ? "#F1F1F1" : "#111111" },
                  ]}
                >
                  {photo ? "Change photo" : "Choose photo"}
                </Text>
              </View>
            </LinearGradient>
          </TouchableOpacity>
        </View>

        {/* Photo source row (mirrors "Texture" row) */}
        <View style={s.caddySection}>
          <Text
            style={[
              s.caddySectionTitle,
              labelFont,
              {
                color: isDark ? "#F1F1F1" : "#111111",
                paddingHorizontal: horizontalPad,
              },
            ]}
          >
            Photo source
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[
              s.caddyRow,
              { paddingHorizontal: horizontalPad },
            ]}
          >
            {PHOTO_SOURCES.map((src) => {
              const selected = photoSource === src.id;
              return (
                <TouchableOpacity
                  key={src.id}
                  onPress={() => {
                    if (src.id === "camera") void takeSelfie();
                    else void pickPhoto(src.id);
                  }}
                  activeOpacity={0.82}
                  style={s.sourceItem}
                  accessibilityRole="button"
                  accessibilityLabel={src.label}
                >
                  <View
                    style={[
                      s.ringSlot,
                      {
                        width: tileOuter,
                        height: tileOuter,
                        borderRadius: tileOuter / 2,
                        borderWidth: selected ? 2.2 : 0,
                        borderColor: selected
                          ? isDark
                            ? "#FFFFFF"
                            : "#111111"
                          : "transparent",
                      },
                    ]}
                  >
                    <View
                      style={[
                        s.grayCircle,
                        isDark && { backgroundColor: "#1C1C1E" },
                        {
                          width: tileInner,
                          height: tileInner,
                          borderRadius: tileInner / 2,
                        },
                      ]}
                    >
                      <GlossySourceIcon
                        kind={src.id}
                        size={Math.round(tileInner * 0.6)}
                      />
                    </View>
                  </View>
                  <Text
                    style={[
                      s.sourceCaption,
                      mediumFont,
                      { color: isDark ? "#9AA0A6" : "#4B5563" },
                    ]}
                  >
                    {src.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </View>
    );
  };

  const renderStepName = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>What’s your name?</Text>
      <ReferenceInputBox
        focused={focusedField === "name"}
        filled={name.trim().length > 0}
      >
        <TextInput
          style={[
            s.qTextInput,
            name.trim().length > 0 ? labelFont : mediumFont,
            { color: isDark ? "#F1F1F1" : "#141416" },
          ]}
          value={name}
          onChangeText={setName}
          placeholder="First name"
          placeholderTextColor={isDark ? "#7E8289" : "#B4B7BD"}
          autoFocus
          autoCapitalize="words"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={() => canNext() && handleNext()}
          onFocus={() => setFocusedField("name")}
          onBlur={() => setFocusedField(null)}
        />
      </ReferenceInputBox>

      {renderPrimaryButton("Continue", true)}

      <Text
        style={[
          s.termsNote,
          regularFont,
          { color: isDark ? "#9AA0A6" : "#6B7280" },
        ]}
      >
        By continuing you agree to our{"\n"}
        <Text
          style={[
            s.termsLink,
            mediumFont,
            { color: isDark ? "#E5E7EB" : "#374151" },
          ]}
          onPress={() => router.push("/settings/terms-conditions" as any)}
        >
          Terms of Service
        </Text>{" "}
        and{" "}
        <Text
          style={[
            s.termsLink,
            mediumFont,
            { color: isDark ? "#E5E7EB" : "#374151" },
          ]}
          onPress={() => router.push("/settings/privacy-policy" as any)}
        >
          Privacy Policy
        </Text>
        .
      </Text>
    </View>
  );

  const renderStepGender = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>What’s your gender?</Text>
      <View style={s.refCardList}>
        {GENDER_OPTIONS.map((g) => {
          const selected = gender === g.label;
          return (
            <TouchableOpacity
              key={g.label}
              activeOpacity={0.84}
              onPress={() => {
                setShowMe((prev) =>
                  followGenderChange(gender, prev, g.label),
                );
                setGender(g.label);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={[
                s.refCard,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.10)",
                },
                selected && [
                  s.refCardSelected,
                  isDark && { borderColor: "#FFFFFF" },
                ],
              ]}
            >
              <View style={s.refCardLeft}>
                <View
                  style={[
                    s.genderAvatar,
                    {
                      backgroundColor: isDark ? `${g.tint}2B` : g.badgeBg,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={g.icon}
                    size={26}
                    color={g.tint}
                  />
                </View>
                <View style={s.refCardTextWrap}>
                  <Text
                    style={[
                      s.refCardTitle,
                      labelFont,
                      { color: isDark ? "#F1F1F1" : "#111111" },
                    ]}
                  >
                    {g.label}
                  </Text>
                  <Text
                    style={[
                      s.refCardSub,
                      regularFont,
                      { color: isDark ? "#9AA0A6" : "#6B7280" },
                    ]}
                  >
                    {g.subtitle}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  s.skyCheckCircle,
                  selected ? s.skyCheckCircleActive : s.skyCheckCircleIdle,
                ]}
              >
                {selected ? (
                  <Ionicons name="checkmark" size={16} color="#16162A" />
                ) : null}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {renderPrimaryButton("Continue", true)}
    </View>
  );

  const renderStepAge = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>How old are you?</Text>
      <ReferenceInputBox
        focused={focusedField === "age"}
        filled={age.trim().length > 0}
        error={!!ageError}
      >
        <TextInput
          style={[
            s.qTextInput,
            age.trim().length > 0 ? labelFont : mediumFont,
            { color: isDark ? "#F1F1F1" : "#141416" },
          ]}
          value={age}
          onChangeText={(t) => setAge(t.replace(/[^0-9]/g, ""))}
          placeholder="Your age"
          placeholderTextColor={isDark ? "#7E8289" : "#B4B7BD"}
          keyboardType="number-pad"
          maxLength={2}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => canNext() && handleNext()}
          onFocus={() => setFocusedField("age")}
          onBlur={() => setFocusedField(null)}
        />
      </ReferenceInputBox>
      {ageError ? (
        <Text style={[s.qError, regularFont]}>{ageError}</Text>
      ) : null}

      {renderPrimaryButton("Continue", true)}
    </View>
  );

  const renderStepHeight = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>How tall are you?</Text>
      <ReferenceInputBox
        focused={focusedField === "height"}
        filled={heightInput.trim().length > 0}
        error={!!heightError}
      >
        <TextInput
          style={[
            s.qTextInput,
            heightInput.trim().length > 0 ? labelFont : mediumFont,
            { color: isDark ? "#F1F1F1" : "#141416" },
          ]}
          value={heightInput}
          onChangeText={(t) => setHeightInput(t.replace(/[^0-9]/g, ""))}
          placeholder="Height in cm (e.g. 172)"
          placeholderTextColor={isDark ? "#7E8289" : "#B4B7BD"}
          keyboardType="number-pad"
          maxLength={3}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => canNext() && handleNext()}
          onFocus={() => setFocusedField("height")}
          onBlur={() => setFocusedField(null)}
        />
      </ReferenceInputBox>
      {heightError ? (
        <Text style={[s.qError, regularFont]}>{heightError}</Text>
      ) : null}

      {renderPrimaryButton("Continue", true)}
    </View>
  );

  const renderStepReligion = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>What’s your religion?</Text>
      <View style={s.monoPillsGrid}>
        {RELIGION_OPTIONS.map(({ label, icon }) => {
          const selected = religion === label;
          return (
            <TouchableOpacity
              key={label}
              activeOpacity={0.82}
              onPress={() => setReligion(label)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={[
                s.monoPill,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.12)",
                },
                selected && [
                  s.monoPillSelected,
                  isDark && {
                    backgroundColor: "#FFFFFF",
                    borderColor: "#FFFFFF",
                  },
                ],
              ]}
            >
              <Ionicons
                name={icon}
                size={18}
                color={selected ? (isDark ? "#0F0F0F" : "#FFFFFF") : isDark ? "#F1F1F1" : "#111111"}
              />
              <Text
                style={[
                  s.monoPillText,
                  mediumFont,
                  {
                    color: selected
                      ? isDark
                        ? "#0F0F0F"
                        : "#FFFFFF"
                      : isDark
                        ? "#F1F1F1"
                        : "#111111",
                  },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const renderStepMaritalStatus = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>What’s your relationship status?</Text>
      <View style={s.monoPillsGrid}>
        {MARITAL_STATUS_OPTIONS.map(({ label, icon }) => {
          const selected = maritalStatus === label;
          return (
            <TouchableOpacity
              key={label}
              activeOpacity={0.82}
              onPress={() => setMaritalStatus(label)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={[
                s.monoPill,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.12)",
                },
                selected && [
                  s.monoPillSelected,
                  isDark && {
                    backgroundColor: "#FFFFFF",
                    borderColor: "#FFFFFF",
                  },
                ],
              ]}
            >
              <Ionicons
                name={icon}
                size={18}
                color={selected ? (isDark ? "#0F0F0F" : "#FFFFFF") : isDark ? "#F1F1F1" : "#111111"}
              />
              <Text
                style={[
                  s.monoPillText,
                  mediumFont,
                  {
                    color: selected
                      ? isDark
                        ? "#0F0F0F"
                        : "#FFFFFF"
                      : isDark
                        ? "#F1F1F1"
                        : "#111111",
                  },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {renderPrimaryButton("Continue", true)}
    </View>
  );

  const renderStepLanguages = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>What languages do you know?</Text>
      <Text style={[s.questionSub, regularFont, { color: isDark ? "#9AA0A6" : "#6B7280" }]}>
        Pick one or more
      </Text>
      <View style={s.monoPillsGrid}>
        {LANGUAGE_OPTIONS.map((lang) => {
          const selected = languages.includes(lang);
          return (
            <TouchableOpacity
              key={lang}
              activeOpacity={0.82}
              onPress={() => toggleLanguage(lang)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              style={[
                s.monoPill,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.12)",
                },
                selected && [
                  s.monoPillSelected,
                  isDark && {
                    backgroundColor: "#FFFFFF",
                    borderColor: "#FFFFFF",
                  },
                ],
              ]}
            >
              <Ionicons
                name={selected ? "checkmark-outline" : "language-outline"}
                size={17}
                color={selected ? (isDark ? "#0F0F0F" : "#FFFFFF") : isDark ? "#F1F1F1" : "#111111"}
              />
              <Text
                style={[
                  s.monoPillText,
                  mediumFont,
                  {
                    color: selected
                      ? isDark
                        ? "#0F0F0F"
                        : "#FFFFFF"
                      : isDark
                        ? "#F1F1F1"
                        : "#111111",
                  },
                ]}
              >
                {lang}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const renderStepEducation = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>What’s your education?</Text>
      <View style={s.monoPillsGrid}>
        {EDUCATION_OPTIONS.map(({ label, icon }) => {
          const selected = education === label;
          return (
            <TouchableOpacity
              key={label}
              activeOpacity={0.82}
              onPress={() => setEducation(label)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={[
                s.monoPill,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.12)",
                },
                selected && [
                  s.monoPillSelected,
                  isDark && {
                    backgroundColor: "#FFFFFF",
                    borderColor: "#FFFFFF",
                  },
                ],
              ]}
            >
              <Ionicons
                name={icon}
                size={18}
                color={selected ? (isDark ? "#0F0F0F" : "#FFFFFF") : isDark ? "#F1F1F1" : "#111111"}
              />
              <Text
                style={[
                  s.monoPillText,
                  mediumFont,
                  {
                    color: selected
                      ? isDark
                        ? "#0F0F0F"
                        : "#FFFFFF"
                      : isDark
                        ? "#F1F1F1"
                        : "#111111",
                  },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const renderStepProfession = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>What’s your profession?</Text>
      <ReferenceInputBox
        focused={focusedField === "profession"}
        filled={profession.trim().length > 0}
      >
        <TextInput
          style={[
            s.qTextInput,
            profession.trim().length > 0 ? labelFont : mediumFont,
            { color: isDark ? "#F1F1F1" : "#141416" },
          ]}
          value={profession}
          onChangeText={setProfession}
          placeholder="e.g. Software Engineer, Designer, Student"
          placeholderTextColor={isDark ? "#7E8289" : "#B4B7BD"}
          maxLength={80}
          autoCapitalize="words"
          returnKeyType="done"
          onSubmitEditing={() => canNext() && handleNext()}
          onFocus={() => setFocusedField("profession")}
          onBlur={() => setFocusedField(null)}
        />
      </ReferenceInputBox>
      <View style={[s.monoPillsGrid, { marginTop: 18 }]}>
        {PROFESSION_SUGGESTIONS.map(({ label, icon }) => {
          const selected =
            profession.trim().toLowerCase() === label.toLowerCase();
          return (
            <TouchableOpacity
              key={label}
              activeOpacity={0.82}
              onPress={() => setProfession(label)}
              accessibilityRole="button"
              style={[
                s.monoPill,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.12)",
                },
                selected && [
                  s.monoPillSelected,
                  isDark && {
                    backgroundColor: "#FFFFFF",
                    borderColor: "#FFFFFF",
                  },
                ],
              ]}
            >
              <Ionicons
                name={icon}
                size={18}
                color={selected ? (isDark ? "#0F0F0F" : "#FFFFFF") : isDark ? "#F1F1F1" : "#111111"}
              />
              <Text
                style={[
                  s.monoPillText,
                  mediumFont,
                  {
                    color: selected
                      ? isDark
                        ? "#0F0F0F"
                        : "#FFFFFF"
                      : isDark
                        ? "#F1F1F1"
                        : "#111111",
                  },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const renderStepGoal = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>
        {firstName
          ? `Hey ${firstName}, what are you looking for?`
          : "What are you looking for?"}
      </Text>
      <Text style={[s.questionSub, regularFont, { color: isDark ? "#9AA0A6" : "#6B7280" }]}>
        Pick one to start
      </Text>
      <View style={s.monoPillsGrid}>
        {RELATIONSHIP_GOALS.map(({ label, icon }) => {
          const selected = relationshipGoal === label;
          return (
            <TouchableOpacity
              key={label}
              activeOpacity={0.82}
              onPress={() => setRelationshipGoal(label)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              style={[
                s.monoPill,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.12)",
                },
                selected && [
                  s.monoPillSelected,
                  isDark && {
                    backgroundColor: "#FFFFFF",
                    borderColor: "#FFFFFF",
                  },
                ],
              ]}
            >
              <Ionicons
                name={icon}
                size={18}
                color={selected ? (isDark ? "#0F0F0F" : "#FFFFFF") : isDark ? "#F1F1F1" : "#111111"}
              />
              <Text
                style={[
                  s.monoPillText,
                  mediumFont,
                  {
                    color: selected
                      ? isDark
                        ? "#0F0F0F"
                        : "#FFFFFF"
                      : isDark
                        ? "#F1F1F1"
                        : "#111111",
                  },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const renderStepShowMe = () => {
    const activeShowMe = showMe || oppositeShowMe(gender);
    return (
      <View style={s.qContainer}>
        <Text style={titleStyle}>Who would you like to see?</Text>
        <Text style={[s.questionSub, regularFont, { color: isDark ? "#9AA0A6" : "#6B7280" }]}>
          Nearby will only show people who match this
        </Text>
        <View style={s.refCardList}>
          {SHOW_ME_OPTIONS.map((option) => {
            const selected = activeShowMe === option.value;
            return (
              <TouchableOpacity
                key={option.value}
                activeOpacity={0.84}
                onPress={() => setShowMe(option.value)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                style={[
                s.refCard,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.10)",
                },
                selected && [
                  s.refCardSelected,
                  isDark && { borderColor: "#FFFFFF" },
                ],
              ]}
              >
                <Text
                  style={[
                    s.refCardTitle,
                    labelFont,
                    { color: isDark ? "#F1F1F1" : "#111111" },
                  ]}
                >
                  {option.label}
                </Text>
                <View
                  style={[
                    s.skyCheckCircle,
                    selected ? s.skyCheckCircleActive : s.skyCheckCircleIdle,
                  ]}
                >
                  {selected ? (
                    <Ionicons name="checkmark" size={16} color="#16162A" />
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>

        {renderPrimaryButton("Continue", true)}
      </View>
    );
  };

  const renderStepAbout = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>Tell us about you</Text>
      <ReferenceInputBox
        focused={focusedField === "bio"}
        filled={bio.trim().length > 0}
        error={!!bioError}
        multiline
      >
        <TextInput
          style={[
            s.qTextInput,
            s.qTextMultiline,
            bio.trim().length > 0 ? labelFont : mediumFont,
            { color: isDark ? "#F1F1F1" : "#141416" },
          ]}
          value={bio}
          onChangeText={setBio}
          placeholder="Write a short bio about yourself..."
          placeholderTextColor={isDark ? "#7E8289" : "#B4B7BD"}
          maxLength={300}
          multiline
          numberOfLines={4}
          autoFocus
          onFocus={() => setFocusedField("bio")}
          onBlur={() => setFocusedField(null)}
        />
      </ReferenceInputBox>
      <View style={s.bioMetaRow}>
        <Text style={[s.qErrorInline, regularFont]}>{bioError || ""}</Text>
        <Text style={[s.qCharCount, regularFont, { color: isDark ? "#9AA0A6" : "#6B7280" }]}>
          {bio.length}/300
        </Text>
      </View>

      <Text style={[s.optionalFieldLabel, mediumFont, { color: isDark ? "#D1D5DB" : "#4B5563" }]}>
        Tagline (optional)
      </Text>
      <ReferenceInputBox
        focused={focusedField === "tagline"}
        filled={tagline.trim().length > 0}
      >
        <TextInput
          style={[
            s.qTextInput,
            tagline.trim().length > 0 ? labelFont : mediumFont,
            { color: isDark ? "#F1F1F1" : "#141416" },
          ]}
          value={tagline}
          onChangeText={setTagline}
          placeholder="Short one-liner"
          placeholderTextColor={isDark ? "#7E8289" : "#B4B7BD"}
          maxLength={60}
          onFocus={() => setFocusedField("tagline")}
          onBlur={() => setFocusedField(null)}
        />
      </ReferenceInputBox>
    </View>
  );

  const renderStepInterests = () => (
    <View style={s.qContainer}>
      <Text style={titleStyle}>
        {firstName
          ? `Hey ${firstName}, what are your interests?`
          : "What are your interests?"}
      </Text>
      <Text style={[s.questionSub, regularFont, { color: isDark ? "#9AA0A6" : "#6B7280" }]}>
        Pick a few to start
      </Text>
      {saveError ? (
        <Text style={[s.qError, regularFont, { marginTop: -8, marginBottom: 12 }]}>
          {saveError}
        </Text>
      ) : null}
      <View style={s.monoPillsGrid}>
        {INTERESTS.map(({ label, icon }) => {
          const selected = interests.includes(label);
          return (
            <TouchableOpacity
              key={label}
              activeOpacity={0.82}
              onPress={() => toggleInterest(label)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              style={[
                s.monoPill,
                isDark && {
                  backgroundColor: "#1C1C1E",
                  borderColor: "rgba(255,255,255,0.12)",
                },
                selected && [
                  s.monoPillSelected,
                  isDark && {
                    backgroundColor: "#FFFFFF",
                    borderColor: "#FFFFFF",
                  },
                ],
              ]}
            >
              <Ionicons
                name={icon}
                size={18}
                color={selected ? (isDark ? "#0F0F0F" : "#FFFFFF") : isDark ? "#F1F1F1" : "#111111"}
              />
              <Text
                style={[
                  s.monoPillText,
                  mediumFont,
                  {
                    color: selected
                      ? isDark
                        ? "#0F0F0F"
                        : "#FFFFFF"
                      : isDark
                        ? "#F1F1F1"
                        : "#111111",
                  },
                ]}
              >
                {label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const renderCurrentStep = () => {
    switch (stepId) {
      case "photo":
        return renderStepPhoto();
      case "name":
        return renderStepName();
      case "gender":
        return renderStepGender();
      case "age":
        return renderStepAge();
      case "height":
        return renderStepHeight();
      case "religion":
        return renderStepReligion();
      case "maritalStatus":
        return renderStepMaritalStatus();
      case "languages":
        return renderStepLanguages();
      case "education":
        return renderStepEducation();
      case "profession":
        return renderStepProfession();
      case "goal":
        return renderStepGoal();
      case "showMe":
        return renderStepShowMe();
      case "about":
        return renderStepAbout();
      case "interests":
        return renderStepInterests();
      default:
        return null;
    }
  };

  const isPhotoStep = stepId === "photo";
  const showSkip = SKIPPABLE_STEPS.has(stepId);
  const bottomLabel = isPhotoStep
    ? "Looks Good"
    : step === LAST_STEP_INDEX
      ? "Finish"
      : "Continue";

  return (
    <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
      <View style={[s.rootWhite, isDark && { backgroundColor: "#0F0F0F" }]}>
        <StatusBar barStyle={statusBarStyle()} />

        {!isPhotoStep ? (
          <OnboardingTopMascots
            width={width}
            topInset={insets.top}
            compact={isCompact || isLandscape}
          />
        ) : null}

        <SafeAreaView edges={["top"]} style={s.caddyHeaderSafe}>
          <View style={[s.caddyHeaderRow, { paddingHorizontal: horizontalPad }]}>
            <TouchableOpacity
              onPress={handleBack}
              style={[
                s.caddyBackCircle,
                isDark && {
                  backgroundColor: "rgba(32,32,36,0.92)",
                  borderColor: "rgba(255,255,255,0.12)",
                },
              ]}
              disabled={saving}
              activeOpacity={0.78}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons
                name="chevron-back"
                size={20}
                color={isDark ? "#F1F1F1" : "#111111"}
              />
            </TouchableOpacity>

            {isPhotoStep ? (
              <Text
                style={[
                  s.caddyHeaderTitle,
                  labelFont,
                  {
                    fontSize: isCompact ? 19 : 21,
                    color: isDark ? "#F1F1F1" : "#111111",
                  },
                ]}
              >
                Add profile picture
              </Text>
            ) : (
              <View style={s.headerCenterSpacer} />
            )}

            {showSkip ? (
              <TouchableOpacity
                onPress={handleSkipOptional}
                style={[
                  s.skipPill,
                  isDark && {
                    backgroundColor: "rgba(32,32,36,0.92)",
                    borderColor: "rgba(255,255,255,0.12)",
                  },
                ]}
                activeOpacity={0.78}
                accessibilityRole="button"
                accessibilityLabel="Skip"
              >
                <Text
                  style={[
                    s.skipPillText,
                    labelFont,
                    { color: isDark ? "#F1F1F1" : "#111111" },
                  ]}
                >
                  Skip
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={s.caddyHeaderSpacer} />
            )}
          </View>
        </SafeAreaView>

        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[
              isPhotoStep
                ? s.caddyScroll
                : [
                    s.qScroll,
                    {
                      paddingHorizontal: horizontalPad,
                      paddingTop: isLandscape ? 12 : isCompact ? 20 : 28,
                    },
                  ],
              {
                paddingBottom: useInlineButton
                  ? bottomPad + 20
                  : bottomPad + 92,
              },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <TouchableWithoutFeedback
              onPress={Keyboard.dismiss}
              accessible={false}
            >
              <View style={[s.scrollInner, !isPhotoStep && s.responsiveCol]}>
                {renderCurrentStep()}
              </View>
            </TouchableWithoutFeedback>
          </ScrollView>
        </KeyboardAvoidingView>

        {!useInlineButton ? (
          <View
            pointerEvents="box-none"
            style={[
              s.bottomBar,
              {
                paddingBottom: bottomPad,
                paddingHorizontal: horizontalPad,
              },
            ]}
          >
            <FooterTransparentFade
              lightRgb="255, 255, 255"
              darkRgb="15, 15, 15"
              topExtend={22}
            />
            <View style={s.responsiveCol}>
              {renderPrimaryButton(bottomLabel, false)}
            </View>
          </View>
        ) : null}
      </View>
    </TouchableWithoutFeedback>
  );
}

const s = themedStyles(() =>
  StyleSheet.create({
    scrollInner: { flexGrow: 1 },
    responsiveCol: {
      width: "100%",
      maxWidth: 480,
      alignSelf: "center",
    },
    caddyHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      width: "100%",
      maxWidth: 520,
      alignSelf: "center",
      paddingTop: 6,
      paddingBottom: 10,
    },
    caddyHeaderTitle: {
      letterSpacing: -0.45,
      textAlign: "center",
      ...Platform.select({
        android: { includeFontPadding: false },
        default: {},
      }),
    },
    headerCenterSpacer: {
      flex: 1,
    },
    caddyHeaderSpacer: {
      width: 44,
      height: 44,
    },
    caddyScroll: {
      flexGrow: 1,
      paddingTop: 10,
    },
    caddyContent: {
      flex: 1,
      paddingBottom: 24,
    },
    heroWrap: {
      alignItems: "center",
      justifyContent: "center",
      marginTop: 6,
    },
    heroCircleClip: {
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
    },
    pillCenterWrap: {
      alignItems: "center",
      marginTop: 22,
    },
    iridescentShadow: {
      borderRadius: 999,
      ...Platform.select({
        ios: {
          shadowColor: "#000000",
          shadowOpacity: 0.07,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
        },
        android: { elevation: 2 },
        default: {},
      }),
    },
    iridescentBorder: {
      borderRadius: 999,
      padding: 1.6,
    },
    iridescentInner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: "#F4F5F7",
      borderRadius: 999,
      paddingVertical: 11,
      paddingHorizontal: 22,
    },
    pillEmoji: {
      fontSize: 16,
    },
    pillLabel: {
      fontSize: 15.5,
      letterSpacing: -0.2,
      ...Platform.select({
        android: { includeFontPadding: false },
        default: {},
      }),
    },
    caddySection: {
      marginTop: 26,
      width: "100%",
      maxWidth: 520,
      alignSelf: "center",
    },
    caddySectionTitle: {
      fontSize: 15,
      letterSpacing: -0.2,
      marginBottom: 12,
    },
    caddyRow: {
      gap: 12,
      alignItems: "flex-start",
    },
    sourceItem: {
      alignItems: "center",
      gap: 6,
    },
    sourceCaption: {
      fontSize: 12,
      letterSpacing: -0.1,
    },
    ringSlot: {
      alignItems: "center",
      justifyContent: "center",
    },
    grayCircle: {
      backgroundColor: "#F3F4F6",
      alignItems: "center",
      justifyContent: "center",
    },

    /* ── One-question-per-page onboarding styles (forced light canvas) ── */
    rootWhite: {
      flex: 1,
      backgroundColor: "#FFFFFF",
    },
    topMascotsWrap: {
      position: "absolute",
      top: 0,
      left: 0,
      overflow: "hidden",
      zIndex: 0,
    },
    caddyHeaderSafe: {
      backgroundColor: "transparent",
      zIndex: 2,
    },
    caddyBackCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: "rgba(255,255,255,0.92)",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(0,0,0,0.08)",
      ...Platform.select({
        ios: {
          shadowColor: "#000000",
          shadowOpacity: 0.08,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
        },
        android: { elevation: 2 },
        default: {},
      }),
    },
    skipPill: {
      minHeight: 40,
      paddingHorizontal: 18,
      borderRadius: 999,
      backgroundColor: "rgba(255,255,255,0.92)",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(0,0,0,0.08)",
      ...Platform.select({
        ios: {
          shadowColor: "#000000",
          shadowOpacity: 0.08,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
        },
        android: { elevation: 2 },
        default: {},
      }),
    },
    skipPillText: {
      fontSize: 15,
      letterSpacing: -0.2,
    },
    qScroll: {
      flexGrow: 1,
    },
    qContainer: {
      flex: 1,
      paddingTop: 4,
    },
    questionTitle: {
      letterSpacing: -0.9,
      marginBottom: 16,
      ...Platform.select({
        android: { includeFontPadding: false },
        default: {},
      }),
    },
    questionSub: {
      fontSize: 15,
      lineHeight: 21,
      letterSpacing: -0.15,
      marginTop: -8,
      marginBottom: 18,
    },

    /* ── Double-rim soft-filled input (Image 2) ── */
    qInputOuter: {
      borderWidth: 1.8,
      borderRadius: 20,
      padding: 2.5,
      backgroundColor: "#FFFFFF",
    },
    qInputInner: {
      borderRadius: 17,
      backgroundColor: "#F7F7F8",
      minHeight: 54,
      paddingHorizontal: 18,
      justifyContent: "center",
    },
    qInputInnerMultiline: {
      minHeight: 132,
      paddingVertical: 14,
      justifyContent: "flex-start",
    },
    qTextInput: {
      fontSize: 18,
      paddingVertical: 12,
      letterSpacing: -0.3,
    },
    qTextMultiline: {
      fontSize: 16.5,
      lineHeight: 23,
      minHeight: 104,
      paddingVertical: 0,
      textAlignVertical: "top",
    },
    qError: {
      marginTop: 8,
      fontSize: 13.5,
      color: "#E53935",
      paddingHorizontal: 4,
    },
    bioMetaRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 6,
      marginBottom: 18,
      paddingHorizontal: 4,
    },
    qErrorInline: {
      flex: 1,
      fontSize: 13,
      color: "#E53935",
    },
    qCharCount: {
      fontSize: 12.5,
    },
    optionalFieldLabel: {
      fontSize: 14,
      marginBottom: 8,
      paddingHorizontal: 2,
    },

    /* ── Gender / Show Me cards with sky-blue checkmark (Image 3) ── */
    refCardList: {
      gap: 12,
    },
    refCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderRadius: 22,
      paddingHorizontal: 18,
      paddingVertical: 16,
      minHeight: 74,
      backgroundColor: "#FFFFFF",
      borderWidth: 1.5,
      borderColor: "rgba(0,0,0,0.06)",
      ...Platform.select({
        ios: {
          shadowColor: "#000000",
          shadowOpacity: 0.05,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 3 },
        },
        android: { elevation: 1.5 },
        default: {},
      }),
    },
    refCardSelected: {
      borderColor: "#111111",
      borderWidth: 2,
    },
    refCardLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      flex: 1,
      paddingRight: 10,
    },
    genderAvatar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    refCardTextWrap: {
      flex: 1,
    },
    refCardTitle: {
      fontSize: 17.5,
      letterSpacing: -0.3,
    },
    refCardSub: {
      fontSize: 13,
      marginTop: 2,
      letterSpacing: -0.1,
    },
    skyCheckCircle: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    skyCheckCircleIdle: {
      borderWidth: 1.6,
      borderColor: "#CAC4D0",
      backgroundColor: "#FFFFFF",
    },
    skyCheckCircleActive: {
      backgroundColor: "#8AB8F7",
    },

    /* ── Floating monochrome pills (Image 1) ── */
    monoPillsGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
    },
    monoPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderRadius: 999,
      paddingHorizontal: 18,
      minHeight: 46,
      backgroundColor: "#FFFFFF",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(0,0,0,0.08)",
      ...Platform.select({
        ios: {
          shadowColor: "#000000",
          shadowOpacity: 0.06,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
        },
        android: { elevation: 1.5 },
        default: {},
      }),
    },
    monoPillSelected: {
      backgroundColor: "#141416",
      borderColor: "#141416",
    },
    monoPillText: {
      fontSize: 15,
      letterSpacing: -0.2,
    },

    termsNote: {
      marginTop: 18,
      fontSize: 13,
      lineHeight: 19,
      textAlign: "center",
      paddingHorizontal: 12,
    },
    termsLink: {
      textDecorationLine: "underline",
    },

    bottomBar: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: "transparent",
      paddingTop: 12,
    },
    primaryBtn: {
      width: "100%",
      borderRadius: 999,
      overflow: "hidden",
      minHeight: 54,
      paddingVertical: 14,
      paddingHorizontal: 24,
      justifyContent: "center",
      alignItems: "center",
    },
    primaryBtnInline: {
      marginTop: 18,
    },
    primaryBtnText: {
      fontSize: 17,
      letterSpacing: -0.2,
      ...Platform.select({
        android: { includeFontPadding: false },
        default: {},
      }),
    },

    /* ── Finishing / Loading & Completion UI ── */
    finishWrap: {
      flex: 1,
      justifyContent: "space-between",
      width: "100%",
      maxWidth: 480,
      alignSelf: "center",
    },
    finishCenter: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    finishAvatarFrame: {
      backgroundColor: "#FFFFFF",
      alignItems: "center",
      justifyContent: "center",
    },
    finishCheckBadge: {
      position: "absolute",
      right: 6,
      bottom: 6,
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: "#8AB8F7",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 3,
      borderColor: "#FFFFFF",
      ...Platform.select({
        ios: {
          shadowColor: "#000000",
          shadowOpacity: 0.12,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
        },
        android: { elevation: 3 },
        default: {},
      }),
    },
    finishTitle: {
      marginTop: 26,
      letterSpacing: -0.9,
      textAlign: "center",
      ...Platform.select({
        android: { includeFontPadding: false },
        default: {},
      }),
    },
    finishSubtitle: {
      marginTop: 10,
      lineHeight: 22,
      textAlign: "center",
      paddingHorizontal: 14,
      letterSpacing: -0.15,
    },
    finishCard: {
      width: "100%",
      marginTop: 28,
      borderRadius: 24,
      backgroundColor: "#FFFFFF",
      borderWidth: 1.5,
      borderColor: "rgba(0,0,0,0.06)",
      paddingHorizontal: 20,
      paddingVertical: 6,
      ...Platform.select({
        ios: {
          shadowColor: "#000000",
          shadowOpacity: 0.06,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 4 },
        },
        android: { elevation: 2 },
        default: {},
      }),
    },
    finishCardDone: {
      borderColor: "#111111",
    },
    finishRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingVertical: 15,
    },
    finishRowBorder: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: "#E5E7EB",
    },
    finishRowIcon: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    finishRowIconDone: {
      backgroundColor: "#8AB8F7",
    },
    finishRowIconActive: {
      backgroundColor: "#F3F4F6",
    },
    finishRowIconPending: {
      backgroundColor: "#F3F4F6",
    },
    finishDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
      backgroundColor: "#D1D5DB",
    },
    finishRowLabel: {
      fontSize: 15.5,
      letterSpacing: -0.2,
    },
    finishLoadingFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      minHeight: 54,
    },
    finishLoadingHint: {
      fontSize: 14.5,
    },
  }),
);
