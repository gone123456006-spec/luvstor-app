import React, { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, {
  Circle,
  Ellipse,
  G,
  Line,
  Path,
  Rect,
  Text as SvgText,
} from "react-native-svg";
import { useAccessibility } from "../contexts/AccessibilityContext";

export type MascotMood =
  | "chat"
  | "caught_up"
  | "friends"
  | "requests"
  | "online"
  | "archive"
  | "notifications"
  | "locked"
  | "profile_views"
  | "search"
  | "offline"
  | "location"
  | "nearby"
  | "blocked"
  | "calls"
  | "error";

type MoodConfig = {
  body: string;
  cheeks?: string;
  eyes:
    | "happy_arc"
    | "wink"
    | "sparkle"
    | "curious"
    | "sleepy"
    | "cool"
    | "dizzy"
    | "puzzled"
    | "wide";
  mouth: "none" | "smile" | "grin" | "wavy" | "o" | "smirk";
  mustache?: boolean;
  prop?:
    | "barbell"
    | "chat"
    | "heart"
    | "mail"
    | "zzz"
    | "bell"
    | "lock"
    | "search"
    | "wifi_off"
    | "pin"
    | "shield"
    | "phone"
    | "sparkle"
    | "alert";
};

const MOOD_CONFIG: Record<MascotMood, MoodConfig> = {
  chat: {
    body: "#9C7AEF",
    cheeks: "#FF8FB1",
    eyes: "sparkle",
    mouth: "smile",
    prop: "chat",
  },
  caught_up: {
    body: "#4CD98C",
    cheeks: "#8CF0BA",
    eyes: "cool",
    mouth: "grin",
    mustache: true,
    prop: "sparkle",
  },
  friends: {
    body: "#FF6B8B",
    cheeks: "#FF9EB5",
    eyes: "wide",
    mouth: "smile",
    prop: "heart",
  },
  requests: {
    body: "#5EB8FF",
    cheeks: "#9AD5FF",
    eyes: "curious",
    mouth: "o",
    prop: "mail",
  },
  online: {
    body: "#7C83FD",
    cheeks: "#A7ACFF",
    eyes: "sleepy",
    mouth: "o",
    prop: "zzz",
  },
  archive: {
    body: "#FF9F68",
    cheeks: "#FFC19B",
    eyes: "happy_arc",
    mouth: "none",
    mustache: true,
    prop: "sparkle",
  },
  notifications: {
    body: "#DFCE3C",
    eyes: "happy_arc",
    mouth: "none",
    mustache: true,
    prop: "bell",
  },
  locked: {
    body: "#8A63D2",
    cheeks: "#B89AF2",
    eyes: "cool",
    mouth: "smirk",
    prop: "lock",
  },
  profile_views: {
    body: "#38D3C3",
    cheeks: "#82EBE0",
    eyes: "curious",
    mouth: "smile",
    prop: "search",
  },
  search: {
    body: "#FF8A3D",
    cheeks: "#FFB888",
    eyes: "puzzled",
    mouth: "wavy",
    prop: "search",
  },
  offline: {
    body: "#8F9BB3",
    eyes: "dizzy",
    mouth: "wavy",
    prop: "wifi_off",
  },
  location: {
    body: "#34C759",
    cheeks: "#7EE69A",
    eyes: "wide",
    mouth: "smile",
    prop: "pin",
  },
  nearby: {
    body: "#DFCE3C",
    eyes: "happy_arc",
    mouth: "none",
    mustache: true,
    prop: "barbell",
  },
  blocked: {
    body: "#66C78A",
    cheeks: "#9AE2B4",
    eyes: "wink",
    mouth: "smile",
    prop: "shield",
  },
  calls: {
    body: "#A46BFF",
    cheeks: "#C8A4FF",
    eyes: "sparkle",
    mouth: "grin",
    prop: "phone",
  },
  error: {
    body: "#FF6B6B",
    eyes: "dizzy",
    mouth: "wavy",
    prop: "alert",
  },
};

type Props = {
  mood: MascotMood;
  size?: number;
};

export default function MoodMascot({ mood, size = 128 }: Props) {
  const cfg = MOOD_CONFIG[mood] ?? MOOD_CONFIG.chat;
  const { isDark, reduceMotion } = useAccessibility();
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
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [floatAnim, reduceMotion]);

  const ink = "#141418";
  const shadowColor = isDark ? "rgba(0, 0, 0, 0.42)" : "rgba(0, 0, 0, 0.09)";

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <Animated.View
        style={{
          width: size,
          height: size,
          transform: [
            {
              translateY: floatAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [0, -4],
              }),
            },
          ],
        }}
      >
        <Svg width={size} height={size} viewBox="0 0 200 200">
          {/* Grounded oval shadow */}
          <Ellipse cx={100} cy={181} rx={58} ry={8} fill={shadowColor} />

          {/* Exact chubby rounded-ear pill mascot silhouette */}
          <G fill={cfg.body}>
            {/* Two rounded top ears */}
            <Rect x={72} y={14} width={28} height={54} rx={14} />
            <Rect x={100} y={14} width={28} height={54} rx={14} />
            {/* Side stubby arms / ear-nubs */}
            <Rect x={38} y={65} width={124} height={24} rx={12} />
            {/* Rounded torso */}
            <Rect x={48} y={42} width={104} height={112} rx={52} />
            {/* Two rounded legs */}
            <Rect x={69} y={120} width={31} height={56} rx={15.5} />
            <Rect x={100} y={120} width={31} height={56} rx={15.5} />
          </G>

          {/* Optional rosy cheeks */}
          {cfg.cheeks ? (
            <G fill={cfg.cheeks} opacity={0.75}>
              <Ellipse cx={68} cy={83} rx={7} ry={4.5} />
              <Ellipse cx={132} cy={83} rx={7} ry={4.5} />
            </G>
          ) : null}

          {/* Eyes */}
          {cfg.eyes === "happy_arc" ? (
            <G
              stroke={ink}
              strokeWidth={3.6}
              strokeLinecap="round"
              fill="none"
            >
              <Path d="M 73 72 Q 82 60 91 72" />
              <Path d="M 109 72 Q 118 60 127 72" />
            </G>
          ) : null}

          {cfg.eyes === "wink" ? (
            <G>
              <Path
                d="M 73 72 Q 82 61 91 72"
                stroke={ink}
                strokeWidth={3.6}
                strokeLinecap="round"
                fill="none"
              />
              <Circle cx={118} cy={69} r={5.5} fill={ink} />
              <Circle cx={120} cy={67} r={1.8} fill="#FFFFFF" />
            </G>
          ) : null}

          {cfg.eyes === "sparkle" ? (
            <G>
              <Circle cx={82} cy={69} r={6} fill={ink} />
              <Circle cx={84.2} cy={66.8} r={2.1} fill="#FFFFFF" />
              <Circle cx={118} cy={69} r={6} fill={ink} />
              <Circle cx={120.2} cy={66.8} r={2.1} fill="#FFFFFF" />
            </G>
          ) : null}

          {cfg.eyes === "wide" ? (
            <G>
              <Circle cx={82} cy={69} r={7} fill="#FFFFFF" />
              <Circle cx={82} cy={69} r={4.2} fill={ink} />
              <Circle cx={83.6} cy={67.4} r={1.5} fill="#FFFFFF" />
              <Circle cx={118} cy={69} r={7} fill="#FFFFFF" />
              <Circle cx={118} cy={69} r={4.2} fill={ink} />
              <Circle cx={119.6} cy={67.4} r={1.5} fill="#FFFFFF" />
            </G>
          ) : null}

          {cfg.eyes === "curious" ? (
            <G>
              <Path
                d="M 74 58 Q 82 54 90 58"
                stroke={ink}
                strokeWidth={2.8}
                strokeLinecap="round"
                fill="none"
              />
              <Path
                d="M 110 56 Q 118 51 126 56"
                stroke={ink}
                strokeWidth={2.8}
                strokeLinecap="round"
                fill="none"
              />
              <Circle cx={82} cy={69} r={5.4} fill={ink} />
              <Circle cx={84} cy={67.2} r={1.8} fill="#FFFFFF" />
              <Circle cx={118} cy={68} r={6.2} fill={ink} />
              <Circle cx={120} cy={66} r={2} fill="#FFFFFF" />
            </G>
          ) : null}

          {cfg.eyes === "sleepy" ? (
            <G
              stroke={ink}
              strokeWidth={3.5}
              strokeLinecap="round"
              fill="none"
            >
              <Path d="M 73 70 Q 82 77 91 70" />
              <Path d="M 109 70 Q 118 77 127 70" />
            </G>
          ) : null}

          {cfg.eyes === "cool" ? (
            <G>
              <Rect x={66} y={60} width={28} height={16} rx={6} fill={ink} />
              <Rect x={106} y={60} width={28} height={16} rx={6} fill={ink} />
              <Line
                x1={94}
                y1={66}
                x2={106}
                y2={66}
                stroke={ink}
                strokeWidth={3.5}
              />
              <Line
                x1={71}
                y1={64}
                x2={79}
                y2={64}
                stroke="rgba(255,255,255,0.45)"
                strokeWidth={2}
                strokeLinecap="round"
              />
              <Line
                x1={111}
                y1={64}
                x2={119}
                y2={64}
                stroke="rgba(255,255,255,0.45)"
                strokeWidth={2}
                strokeLinecap="round"
              />
            </G>
          ) : null}

          {cfg.eyes === "puzzled" ? (
            <G>
              <Path
                d="M 74 58 L 90 61"
                stroke={ink}
                strokeWidth={2.8}
                strokeLinecap="round"
              />
              <Path
                d="M 110 61 L 126 57"
                stroke={ink}
                strokeWidth={2.8}
                strokeLinecap="round"
              />
              <Circle cx={82} cy={70} r={5} fill={ink} />
              <Circle cx={118} cy={70} r={6} fill={ink} />
              <Circle cx={120} cy={68} r={2} fill="#FFFFFF" />
            </G>
          ) : null}

          {cfg.eyes === "dizzy" ? (
            <G
              stroke={ink}
              strokeWidth={3.4}
              strokeLinecap="round"
              fill="none"
            >
              <Path d="M 76 63 L 88 75 M 88 63 L 76 75" />
              <Path d="M 112 63 L 124 75 M 124 63 L 112 75" />
            </G>
          ) : null}

          {/* Classic handlebar mustache (matching reference image) */}
          {cfg.mustache ? (
            <G fill={ink}>
              <Path d="M 100 84 C 95 78 82 79 75 88 C 83 94 94 92 100 86 Z" />
              <Path d="M 100 84 C 105 78 118 79 125 88 C 117 94 106 92 100 86 Z" />
            </G>
          ) : null}

          {/* Mouth */}
          {cfg.mouth === "smile" ? (
            <Path
              d="M 91 86 Q 100 95 109 86"
              stroke={ink}
              strokeWidth={3.4}
              strokeLinecap="round"
              fill="none"
            />
          ) : null}
          {cfg.mouth === "grin" ? (
            <Path d="M 89 86 Q 100 99 111 86 Z" fill={ink} />
          ) : null}
          {cfg.mouth === "wavy" ? (
            <Path
              d="M 88 89 Q 94 84 100 89 T 112 89"
              stroke={ink}
              strokeWidth={3.2}
              strokeLinecap="round"
              fill="none"
            />
          ) : null}
          {cfg.mouth === "o" ? (
            <Ellipse
              cx={100}
              cy={88}
              rx={5}
              ry={6}
              fill={ink}
            />
          ) : null}
          {cfg.mouth === "smirk" ? (
            <Path
              d="M 93 88 Q 102 92 109 84"
              stroke={ink}
              strokeWidth={3.2}
              strokeLinecap="round"
              fill="none"
            />
          ) : null}

          {/* Mood Props */}
          {cfg.prop === "barbell" ? (
            <G>
              <Line
                x1={32}
                y1={64}
                x2={168}
                y2={64}
                stroke={ink}
                strokeWidth={4.2}
                strokeLinecap="round"
              />
              <Rect x={26} y={46} width={7} height={36} rx={3.5} fill="#9AA4EC" />
              <Rect x={16} y={53} width={6} height={22} rx={3} fill="#9AA4EC" />
              <Rect x={167} y={46} width={7} height={36} rx={3.5} fill="#9AA4EC" />
              <Rect x={178} y={53} width={6} height={22} rx={3} fill="#9AA4EC" />
            </G>
          ) : null}

          {cfg.prop === "chat" ? (
            <G transform="translate(136, 20)">
              <Rect x={0} y={0} width={44} height={30} rx={13} fill="#FFFFFF" stroke={ink} strokeWidth={2.5} />
              <Path d="M 10 29 L 6 38 L 19 30 Z" fill="#FFFFFF" stroke={ink} strokeWidth={2.5} />
              <Circle cx={14} cy={15} r={2.5} fill={cfg.body} />
              <Circle cx={22} cy={15} r={2.5} fill={cfg.body} />
              <Circle cx={30} cy={15} r={2.5} fill={cfg.body} />
            </G>
          ) : null}

          {cfg.prop === "heart" ? (
            <G transform="translate(144, 24)">
              <Path
                d="M 18 30 C 18 30 2 20 2 10 C 2 4.5 6.5 1 11.5 1 C 14.8 1 17 2.8 18 4.8 C 19 2.8 21.2 1 24.5 1 C 29.5 1 34 4.5 34 10 C 34 20 18 30 18 30 Z"
                fill="#FF3B6B"
                stroke="#FFFFFF"
                strokeWidth={2.4}
              />
            </G>
          ) : null}

          {cfg.prop === "mail" ? (
            <G transform="translate(140, 26)">
              <Rect x={0} y={0} width={40} height={28} rx={6} fill="#FFFFFF" stroke={ink} strokeWidth={2.4} />
              <Path d="M 2 3 L 20 16 L 38 3" fill="none" stroke={ink} strokeWidth={2.4} strokeLinecap="round" />
            </G>
          ) : null}

          {cfg.prop === "zzz" ? (
            <G>
              <SvgText x={144} y={48} fill="#7C83FD" fontSize={18} fontWeight="800">
                z
              </SvgText>
              <SvgText x={158} y={34} fill="#9AA4EC" fontSize={22} fontWeight="800">
                Z
              </SvgText>
            </G>
          ) : null}

          {cfg.prop === "bell" ? (
            <G transform="translate(144, 20)">
              <Path
                d="M 18 4 C 11 4 7 9 7 16 L 7 24 L 3 28 L 33 28 L 29 24 L 29 16 C 29 9 25 4 18 4 Z"
                fill="#FFFFFF"
                stroke={ink}
                strokeWidth={2.5}
                strokeLinejoin="round"
              />
              <Circle cx={18} cy={31} r={3} fill={ink} />
            </G>
          ) : null}

          {cfg.prop === "lock" ? (
            <G transform="translate(142, 22)">
              <Path
                d="M 10 14 L 10 10 C 10 5 14 2 19 2 C 24 2 28 5 28 10 L 28 14"
                fill="none"
                stroke={ink}
                strokeWidth={3.4}
                strokeLinecap="round"
              />
              <Rect x={5} y={14} width={28} height={22} rx={6} fill="#FFD54F" stroke={ink} strokeWidth={2.5} />
              <Circle cx={19} cy={25} r={3} fill={ink} />
            </G>
          ) : null}

          {cfg.prop === "search" ? (
            <G transform="translate(142, 22)">
              <Circle cx={14} cy={14} r={11} fill="#FFFFFF" stroke={ink} strokeWidth={2.8} />
              <Line x1={22} y1={22} x2={32} y2={32} stroke={ink} strokeWidth={4} strokeLinecap="round" />
            </G>
          ) : null}

          {cfg.prop === "wifi_off" ? (
            <G transform="translate(138, 20)">
              <Circle cx={20} cy={20} r={17} fill="#FFFFFF" stroke={ink} strokeWidth={2.4} />
              <Path d="M 10 18 Q 20 10 30 18" fill="none" stroke={ink} strokeWidth={2.5} strokeLinecap="round" />
              <Path d="M 14 23 Q 20 18 26 23" fill="none" stroke={ink} strokeWidth={2.5} strokeLinecap="round" />
              <Line x1={9} y1={29} x2={31} y2={11} stroke="#FF4B6E" strokeWidth={3} strokeLinecap="round" />
            </G>
          ) : null}

          {cfg.prop === "pin" ? (
            <G transform="translate(144, 18)">
              <Path
                d="M 16 2 C 9 2 4 7 4 14 C 4 23 16 34 16 34 C 16 34 28 23 28 14 C 28 7 23 2 16 2 Z"
                fill="#FFFFFF"
                stroke={ink}
                strokeWidth={2.5}
              />
              <Circle cx={16} cy={14} r={4.5} fill="#34C759" />
            </G>
          ) : null}

          {cfg.prop === "shield" ? (
            <G transform="translate(142, 22)">
              <Path
                d="M 18 2 L 32 7 L 32 17 C 32 25 25 31 18 34 C 11 31 4 25 4 17 L 4 7 Z"
                fill="#FFFFFF"
                stroke={ink}
                strokeWidth={2.5}
              />
              <Path d="M 12 18 L 16 22 L 24 14" fill="none" stroke="#34C759" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
            </G>
          ) : null}

          {cfg.prop === "phone" ? (
            <G transform="translate(142, 22)">
              <Circle cx={18} cy={18} r={16} fill="#FFFFFF" stroke={ink} strokeWidth={2.4} />
              <Path
                d="M 13 11 L 16 14 L 14 17 C 15.5 20 18 22.5 21 24 L 24 22 L 27 25 L 24 28 C 19 28 10 19 10 14 Z"
                fill={cfg.body}
              />
            </G>
          ) : null}

          {cfg.prop === "sparkle" ? (
            <G>
              <Path
                d="M 158 18 L 161 27 L 170 30 L 161 33 L 158 42 L 155 33 L 146 30 L 155 27 Z"
                fill="#FFD54F"
                stroke={ink}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            </G>
          ) : null}

          {cfg.prop === "alert" ? (
            <G transform="translate(142, 20)">
              <Circle cx={18} cy={18} r={16} fill="#FFFFFF" stroke={ink} strokeWidth={2.5} />
              <Line x1={18} y1={10} x2={18} y2={20} stroke="#FF3B30" strokeWidth={3.4} strokeLinecap="round" />
              <Circle cx={18} cy={25.5} r={2} fill="#FF3B30" />
            </G>
          ) : null}
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    justifyContent: "center",
  },
});
